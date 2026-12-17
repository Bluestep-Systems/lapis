import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, createVideo, formatBytes, MAX_RECORDING_BYTES } from '../api'
import {
  base64MatchesBlob, blobToBase64, formatClock, recordingLooksValid, recordingSupported,
  REC_MAX_MS, startRecording, type Recording, type RecResult,
} from '../lib/recorder'
import { makeThumbnail } from '../lib/thumbnail'
import { trimSupported, trimVideo } from '../lib/trim'
import TrimEditor from '../components/TrimEditor'

/*
 * New video: record the screen (the ticket recorder, on its smoother `public` profile)
 * or upload a file, play it back, name it, confirm it shows no client data, save. The
 * video is public from the moment it saves; the tick is the gate.
 */

type Clip = { blob: Blob; mime: string; source: 'recording' | 'upload'; name: string; noSound: boolean }

const UPLOAD_TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }

function uploadMime(file: File): string {
  const t = (file.type || '').toLowerCase()
  if (t === 'video/mp4' || t === 'video/webm' || t === 'video/quicktime') return t
  const ext = file.name.toLowerCase().split('.').pop() || ''
  return UPLOAD_TYPES[ext] || ''
}

export default function VideoNew() {
  const navigate = useNavigate()
  const [clip, setClip] = useState<Clip | null>(null)
  const [clipUrl, setClipUrl] = useState('')
  const [recording, setRecording] = useState<Recording | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [bytes, setBytes] = useState(0)
  const [warn, setWarn] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [noClientData, setNoClientData] = useState(false)
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  const recordingRef = useRef<Recording | null>(null)
  const [trimming, setTrimming] = useState(false)
  const [trimProgress, setTrimProgress] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Leaving mid-recording must not leave the screen shared.
  useEffect(() => () => { recordingRef.current?.stop() }, [])
  useEffect(() => {
    if (!clip) { setClipUrl(''); return }
    const u = URL.createObjectURL(clip.blob)
    setClipUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [clip])

  async function beginRecording() {
    setWarn(''); setFailure('')
    if (!recordingSupported()) {
      setWarn('Screen recording isn’t available in this browser. Use desktop Chrome or Edge, or upload a file.')
      return
    }
    try {
      const handle = await startRecording(
        r => { void onRecordingDone(r) },
        p => { setElapsed(p.elapsedMs); setBytes(p.bytes) },
        MAX_RECORDING_BYTES,
        'public',
      )
      recordingRef.current = handle
      setRecording(handle)
    } catch {
      setWarn('No screen was shared, so nothing was recorded.')
    }
  }

  async function onRecordingDone(r: RecResult) {
    recordingRef.current = null
    setRecording(null)
    setElapsed(0); setBytes(0)
    if (!r.videoBlob.size) { setWarn('That recording came out empty. Try again.'); return }
    if (!(await recordingLooksValid(r.videoBlob, r.videoMime))) {
      setWarn('That recording came out damaged. Please record it again.')
      return
    }
    if (r.stoppedForSize) {
      setWarn(`Recording stopped at the ${formatBytes(MAX_RECORDING_BYTES)} limit. Everything up to that point is kept.`)
    }
    setClip({ blob: r.videoBlob, mime: r.videoMime, source: 'recording', name: '', noSound: !r.hasMic })
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    setWarn(''); setFailure('')
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const mime = uploadMime(file)
    if (!mime) { setWarn(`${file.name} isn’t an MP4, WebM or MOV video.`); return }
    if (file.size > MAX_RECORDING_BYTES) {
      setWarn(`${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_RECORDING_BYTES)}.`)
      return
    }
    setClip({ blob: file, mime, source: 'upload', name: file.name, noSound: false })
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim())
  }

  function discard() {
    setClip(null); setWarn(''); setFailure(''); setNoClientData(false); setTrimming(false)
  }

  async function applyTrim(start: number, end: number) {
    if (!clip) return
    setFailure(''); setBusy('Trimming…'); setTrimProgress(0)
    try {
      const out = await trimVideo(clip.blob, clip.mime, start, end, setTrimProgress)
      setClip({ ...clip, blob: out.blob, mime: out.mime })
      setTrimming(false)
    } catch (err) {
      setFailure((err as Error)?.message || String(err))
    } finally { setBusy(''); setTrimProgress(null) }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!clip || busy || !title.trim() || !noClientData) return
    setFailure('')
    try {
      setBusy('Making the thumbnail…')
      const thumb = await makeThumbnail(clip.blob)
      setBusy('Preparing the upload…')
      const videoBase64 = await blobToBase64(clip.blob)
      if (!(await base64MatchesBlob(videoBase64, clip.blob))) {
        throw new Error('The video could not be prepared for upload. Please try again.')
      }
      const thumbBase64 = await blobToBase64(thumb.jpeg)
      setBusy(`Uploading ${formatBytes(clip.blob.size)}…`)
      const { video } = await createVideo({
        title: title.trim(), description: description.trim(), noClientData: true,
        videoBase64, videoMime: clip.mime.split(';')[0], thumbBase64, duration: thumb.duration,
      })
      navigate(`/resources/videos/${encodeURIComponent(video.id)}`, { state: { fresh: true } })
    } catch (err) {
      setBusy('')
      setFailure(err instanceof ApiError ? err.message : (err as Error)?.message || String(err))
    }
  }

  const isWebm = !!clip && clip.mime.toLowerCase().startsWith('video/webm')

  return (
    <div className="page">
      <header className="page__head">
        <p className="eyebrow"><Link to="/resources">Resources</Link> / <Link to="/resources/videos">Videos</Link></p>
        <h1>New video</h1>
      </header>

      {!clip && !recording && (
        <div className="vid-choice">
          <button type="button" className="vid-choice__btn" onClick={beginRecording}>
            <span className="attach-rec__dot" aria-hidden="true" />
            <span className="vid-choice__name">Record screen</span>
            <span className="vid-choice__hint">Pick a screen, window or tab, talk as you go, then press Stop.</span>
          </button>
          <button type="button" className="vid-choice__btn" onClick={() => fileRef.current?.click()}>
            <span className="vid-choice__icon" aria-hidden="true">⇪</span>
            <span className="vid-choice__name">Upload a file</span>
            <span className="vid-choice__hint">MP4, WebM or MOV, up to {formatBytes(MAX_RECORDING_BYTES)}.</span>
          </button>
          <input ref={fileRef} type="file" hidden accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov" onChange={onPick} />
        </div>
      )}

      {recording && (
        <div className="wes-recording" role="status">
          <span className="wes-rec-dot" aria-hidden="true" />
          <span className="wes-rec-label">Recording</span>
          <span className="wes-rec-time">{formatClock(elapsed)}</span>
          <span className="muted">· {formatBytes(bytes)} of {formatBytes(MAX_RECORDING_BYTES)} · up to {formatClock(REC_MAX_MS)}</span>
          <span className="wes-rec-bar" aria-hidden="true">
            <span className="wes-rec-bar__fill" style={{ width: `${Math.min(100, Math.round((bytes / MAX_RECORDING_BYTES) * 100))}%` }} />
          </span>
          <button type="button" className="btn btn--sm" onClick={() => recording.stop()}>Stop</button>
          <p className="wes-rec-coach">Talk through what you’re showing. You’ll watch it back before anything is saved.</p>
        </div>
      )}

      {warn && <p className="wes-rec-warn" role="status">{warn}</p>}

      {clip && (
        <form className="editcard vid-review" onSubmit={save}>
          <div className="vid-review__player">
            {clipUrl && (trimming
              ? <TrimEditor src={clipUrl} busy={!!busy} progress={trimProgress}
                  onApply={applyTrim} onCancel={() => setTrimming(false)} />
              : <video src={clipUrl} controls playsInline preload="metadata" />)}
          </div>
          {!trimming && trimSupported() && (
            <button type="button" className="linkbtn vid-trim-link" disabled={!!busy} onClick={() => setTrimming(true)}>
              Trim the beginning or end
            </button>
          )}
          <p className="muted vid-review__facts">
            {clip.source === 'upload' ? clip.name : 'Screen recording'} · {formatBytes(clip.blob.size)}
            {clip.noSound && <> · <span className="vid-note">no microphone was picked up, so it has no sound</span></>}
          </p>
          {isWebm && (
            <p className="vid-note">This one is WebM, which some iPhones won’t play. Recording in Chrome or Edge usually saves MP4.</p>
          )}
          {failure && <p className="editcard__err" role="alert">{failure}</p>}
          <div className="ef">
            <label htmlFor="vn-title">Title</label>
            <input id="vn-title" value={title} maxLength={150} required autoFocus
              onChange={e => setTitle(e.target.value)} placeholder="What does this show?" />
          </div>
          <div className="ef">
            <label htmlFor="vn-desc">Description (optional)</label>
            <textarea id="vn-desc" rows={3} maxLength={2000} value={description}
              onChange={e => setDescription(e.target.value)} placeholder="Shown under the video on the public page." />
          </div>
          <label className="vid-attest">
            <input type="checkbox" checked={noClientData} onChange={e => setNoClientData(e.target.checked)} />
            <span><b>This video shows no client data.</b> Anyone with the link can watch it, so record in the demo org, not a client’s.</span>
          </label>
          <div className="editcard__foot">
            <span className="editcard__status">{busy || (!noClientData ? 'Tick the box above to save.' : 'It gets a public link as soon as it saves.')}</span>
            <button type="button" className="btn btn--ghost" disabled={!!busy} onClick={discard}>Discard</button>
            <button type="submit" className="btn" disabled={!!busy || trimming || !title.trim() || !noClientData}>Save video</button>
          </div>
        </form>
      )}
    </div>
  )
}
