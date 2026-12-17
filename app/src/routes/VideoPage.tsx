import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError, deleteVideo, formatBytes, getVideo, replaceVideoFile, updateVideo, updateVideoThumb, type VideoCard } from '../api'
import { blobToBase64, formatClock } from '../lib/recorder'
import { imageToThumbnail } from '../lib/thumbnail'
import { trimSupported, trimVideo } from '../lib/trim'
import TrimEditor from '../components/TrimEditor'
import { videoDate } from './Videos'

/*
 * One video: the player, the public link with Copy link / Copy email snippet, and for
 * the maker or Leadership the Public/Off switch, title and description edit, Delete.
 */

type State =
  | { phase: 'loading' }
  | { phase: 'ready'; video: VideoCard }
  | { phase: 'error'; error: ApiError }

/** Browser-recorded WebM has no duration until the player reads to the end. */
function fixUnknownDuration(e: SyntheticEvent<HTMLVideoElement>) {
  const el = e.currentTarget
  if (el.duration !== Infinity && !Number.isNaN(el.duration)) return
  const rewind = () => { el.removeEventListener('durationchange', rewind); el.currentTime = 0 }
  el.addEventListener('durationchange', rewind)
  el.currentTime = 1e101
}

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The same clickable-thumbnail shape the bluestep-update skill uses for Loom (memo fields strip iframes). */
export function emailSnippet(v: VideoCard): { html: string; text: string } {
  const t = escHtml(v.title)
  const html =
    `<a href="${escHtml(v.watchUrl)}" target="_blank" rel="noopener">` +
    `<img src="${escHtml(v.thumbPublicUrl)}" alt="&#9654; ${t}" width="560" ` +
    `style="max-width:100%;height:auto;border-radius:8px;border:0;display:block"></a>` +
    `<p style="margin:6px 0 0"><a href="${escHtml(v.watchUrl)}" target="_blank" rel="noopener">&#9654; Watch: ${t}</a></p>`
  return { html, text: `Watch: ${v.title}\n${v.watchUrl}` }
}

async function copyRich(html: string, text: string): Promise<void> {
  const CI = (window as any).ClipboardItem
  if (CI && navigator.clipboard?.write) {
    await navigator.clipboard.write([new CI({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })])
    return
  }
  await navigator.clipboard.writeText(text)
}

export default function VideoPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const fresh = !!(location.state as any)?.fresh
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [copied, setCopied] = useState('')
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  // A replacement thumbnail: the picked image, rendered the way it will be saved.
  const [thumbFile, setThumbFile] = useState<File | null>(null)
  const [thumbPlay, setThumbPlay] = useState(true)
  const [thumbPreview, setThumbPreview] = useState<{ blob: Blob; url: string } | null>(null)
  const thumbInput = useRef<HTMLInputElement>(null)
  const [trimming, setTrimming] = useState(false)
  const [trimProgress, setTrimProgress] = useState<number | null>(null)

  useEffect(() => {
    if (!thumbFile) { setThumbPreview(null); return }
    let url = ''
    let live = true
    imageToThumbnail(thumbFile, thumbPlay)
      .then(blob => { if (!live) return; url = URL.createObjectURL(blob); setThumbPreview({ blob, url }) })
      .catch(err => { if (live) { setThumbFile(null); setFailure((err as Error).message) } })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [thumbFile, thumbPlay])

  async function saveThumb(v: VideoCard) {
    if (!thumbPreview) return
    if (await act(async () => updateVideoThumb(v.id, await blobToBase64(thumbPreview.blob)))) setThumbFile(null)
  }

  const load = useCallback(() => {
    getVideo(id)
      .then(d => setState({ phase: 'ready', video: d.video }))
      .catch(err => setState({ phase: 'error', error: err instanceof ApiError ? err : new ApiError(String(err)) }))
  }, [id])
  useEffect(load, [load])

  function flash(what: string) { setCopied(what); window.setTimeout(() => setCopied(''), 2000) }

  async function act(fn: () => Promise<{ video: VideoCard }>): Promise<boolean> {
    setBusy(true); setFailure('')
    try {
      const { video } = await fn()
      setState({ phase: 'ready', video })
      setEditing(false)
      return true
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : (err as Error)?.message || String(err))
      return false
    } finally { setBusy(false) }
  }

  /** Cut the saved video and upload the result in its place; the public link stays the same. */
  async function applyTrim(v: VideoCard, start: number, end: number) {
    setTrimProgress(0)
    const ok = await act(async () => {
      const res = await fetch(v.fileUrl, { credentials: 'include' })
      if (!res.ok) throw new Error(`Could not read the video (HTTP ${res.status}).`)
      const out = await trimVideo(await res.blob(), v.mime, start, end, setTrimProgress)
      return replaceVideoFile({ id: v.id, videoBase64: await blobToBase64(out.blob), videoMime: out.mime, duration: out.duration })
    })
    setTrimProgress(null)
    if (ok) setTrimming(false)
  }

  async function remove(v: VideoCard) {
    setBusy(true); setFailure('')
    try {
      await deleteVideo(v.id)
      navigate('/resources/videos')
    } catch (err) {
      setBusy(false)
      setFailure(err instanceof ApiError ? err.message : String(err))
    }
  }

  if (state.phase === 'loading') return <div className="page"><p className="empty">Loading the video…</p></div>
  if (state.phase === 'error') {
    return (
      <div className="page">
        <p className="eyebrow"><Link to="/resources/videos">Videos</Link></p>
        <div className="callout">
          <p className="callout__title">Could not load this video</p>
          <p>{state.error.message}</p>
        </div>
      </div>
    )
  }

  const v = state.video
  const isPublic = v.status === 'public'

  return (
    <div className="page">
      <header className="page__head">
        <p className="eyebrow"><Link to="/resources">Resources</Link> / <Link to="/resources/videos">Videos</Link></p>
        {!editing ? <h1>{v.title}</h1> : null}
      </header>

      {fresh && isPublic && (
        <div className="callout callout--demo" role="status">
          <p className="callout__title">Saved. It’s live at its public link.</p>
          <p>Copy the link or the email snippet below and send it.</p>
        </div>
      )}

      <div className="vid-layout">
        <div className="vid-player">
          {!v.fileUrl ? <p className="muted">The video file is missing.</p>
            : trimming
              ? <>
                  <TrimEditor src={v.fileUrl} busy={busy} progress={trimProgress} applyLabel="Trim and save"
                    onApply={(s, e) => applyTrim(v, s, e)} onCancel={() => setTrimming(false)} />
                  <p className="muted vid-hint">This replaces the video. The cut parts are gone for good, and the public link stays the same.</p>
                </>
              : <video key={v.fileUrl} src={v.fileUrl} poster={v.thumbUrl || undefined} controls playsInline preload="metadata" onLoadedMetadata={fixUnknownDuration} />}
          {v.canManage && v.fileUrl && !trimming && trimSupported() && (
            <button type="button" className="linkbtn vid-trim-link" disabled={busy} onClick={() => setTrimming(true)}>
              Trim the beginning or end
            </button>
          )}
        </div>

        <aside className="vid-side">
          {failure && <p className="editcard__err" role="alert">{failure}</p>}

          <section className="vid-panel">
            <h2>Public link</h2>
            {isPublic ? (
              <>
                <input className="vid-link" readOnly value={v.watchUrl} onFocus={e => e.currentTarget.select()} aria-label="Public link" />
                <div className="vid-actions">
                  <button type="button" className="btn btn--sm"
                    onClick={() => navigator.clipboard.writeText(v.watchUrl).then(() => flash('link'))}>
                    {copied === 'link' ? 'Copied' : 'Copy link'}
                  </button>
                  <button type="button" className="btn btn--sm btn--ghost"
                    onClick={() => { const s = emailSnippet(v); copyRich(s.html, s.text).then(() => flash('snippet')) }}>
                    {copied === 'snippet' ? 'Copied' : 'Copy email snippet'}
                  </button>
                  <a className="btn btn--sm btn--ghost" href={v.watchUrl} target="_blank" rel="noopener noreferrer">Open public page</a>
                </div>
                <p className="muted vid-hint">Anyone with the link can watch. No BlueStep login needed.</p>
              </>
            ) : (
              <p className="muted">The public link is off. Nobody outside Cobalt can watch this video.</p>
            )}
            {v.canManage && (
              <button type="button" className={'btn btn--sm ' + (isPublic ? 'btn--ghost' : '')} disabled={busy}
                onClick={() => act(() => updateVideo({ id: v.id, status: isPublic ? 'off' : 'public' }))}>
                {isPublic ? 'Turn the public link off' : 'Turn the public link back on'}
              </button>
            )}
          </section>

          {v.canManage && (
            <section className="vid-panel">
              <h2>Thumbnail</h2>
              <img className="vid-thumb" src={thumbPreview ? thumbPreview.url : v.thumbUrl} alt="" />
              {!thumbFile ? (
                <>
                  <button type="button" className="btn btn--sm btn--ghost" disabled={busy}
                    onClick={() => thumbInput.current?.click()}>Use my own image</button>
                  <p className="muted vid-hint">Shown in emails, link previews and before the video plays. It’s cropped to fit 16:9.</p>
                </>
              ) : (
                <>
                  <label className="vid-attest">
                    <input type="checkbox" checked={thumbPlay} onChange={e => setThumbPlay(e.target.checked)} />
                    <span>Add a play button</span>
                  </label>
                  <div className="vid-actions">
                    <button type="button" className="btn btn--sm" disabled={busy || !thumbPreview} onClick={() => saveThumb(v)}>Save thumbnail</button>
                    <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setThumbFile(null)}>Cancel</button>
                  </div>
                </>
              )}
              <input ref={thumbInput} type="file" hidden accept="image/*"
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setFailure(''); setThumbFile(f) } }} />
            </section>
          )}

          <section className="vid-panel">
            <h2>Details</h2>
            {!editing ? (
              <>
                {v.description ? <p className="vid-desc">{v.description}</p> : <p className="muted">No description.</p>}
                <p className="muted vid-hint">
                  {v.ownerName} · {videoDate(v.createdAt)}
                  {v.duration > 0 && <> · {formatClock(v.duration * 1000)}</>} · {formatBytes(v.size)}
                </p>
                {v.canManage && (
                  <button type="button" className="linkbtn"
                    onClick={() => { setTitle(v.title); setDescription(v.description); setEditing(true) }}>Edit title and description</button>
                )}
              </>
            ) : (
              <form className="vid-edit" onSubmit={e => { e.preventDefault(); act(() => updateVideo({ id: v.id, title: title.trim(), description: description.trim() })) }}>
                <div className="ef">
                  <label htmlFor="ve-title">Title</label>
                  <input id="ve-title" value={title} maxLength={150} required onChange={e => setTitle(e.target.value)} />
                </div>
                <div className="ef">
                  <label htmlFor="ve-desc">Description</label>
                  <textarea id="ve-desc" rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} />
                </div>
                <div className="vid-actions">
                  <button type="submit" className="btn btn--sm" disabled={busy || !title.trim()}>Save</button>
                  <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
                </div>
              </form>
            )}
          </section>

          {v.canManage && (
            <section className="vid-panel">
              {!confirmDelete ? (
                <button type="button" className="linkbtn linkbtn--danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete this video</button>
              ) : (
                <div className="vid-confirm" role="alert">
                  <p>Delete “{v.title}”? The public link stops working and the file is removed.</p>
                  <div className="vid-actions">
                    <button type="button" className="btn btn--sm vid-danger" disabled={busy} onClick={() => remove(v)}>Delete</button>
                    <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep it</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
