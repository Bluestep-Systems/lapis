import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, getVideos, type VideoCard } from '../api'
import { formatClock } from '../lib/recorder'

/*
 * Resources → Videos. Every video anyone has made, newest first, each with a public
 * link that plays without a BlueStep login (/b/watch, the Cobalt Video Watch endpoint).
 */

type State =
  | { phase: 'loading' }
  | { phase: 'ready'; videos: VideoCard[] }
  | { phase: 'error'; error: ApiError }

const LOGIN_URL = '/shared/login/login.jsp?desturl=' +
  encodeURIComponent(window.location.pathname + window.location.search)

export function videoDate(iso: string): string {
  const d = new Date((iso || '').replace(/\[.*\]$/, ''))
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function Videos() {
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [search, setSearch] = useState('')

  const load = useCallback(() => {
    setState({ phase: 'loading' })
    getVideos()
      .then(d => setState({ phase: 'ready', videos: d.videos }))
      .catch(err => setState({ phase: 'error', error: err instanceof ApiError ? err : new ApiError(String(err)) }))
  }, [])
  useEffect(load, [load])

  const videos = state.phase === 'ready' ? state.videos : []
  const q = search.trim().toLowerCase()
  const shown = useMemo(() => videos.filter(v => !q ||
    [v.title, v.description, v.ownerName].some(x => String(x || '').toLowerCase().includes(q))), [videos, q])

  return (
    <div className="page">
      <header className="page__head">
        <div className="page__head-row">
          <div>
            <p className="eyebrow"><Link to="/resources">Resources</Link></p>
            <h1>Videos</h1>
          </div>
          <div className="page__head-tools">
            <Link className="btn" to="/resources/videos/new"><span aria-hidden="true">+</span> New video</Link>
            {videos.length > 0 && (
              <div className="ef ef--narrow">
                <label htmlFor="vid-search">Search</label>
                <input id="vid-search" type="search" value={search} autoComplete="off"
                  placeholder="Search videos…" onChange={e => setSearch(e.target.value)} />
              </div>
            )}
          </div>
        </div>
        <p className="page__sub-text">
          Record your screen or upload a video, and get a link anyone can watch without a
          BlueStep login. Good for client updates and how-it-works walkthroughs.
        </p>
      </header>

      {state.phase === 'loading' && <p className="empty">Loading videos…</p>}

      {state.phase === 'error' && (
        <div className="callout">
          <p className="callout__title">{state.error.needsLogin ? 'Sign in required' : 'Could not load videos'}</p>
          <p>{state.error.message}</p>
          <p className="callout__actions">
            {state.error.needsLogin
              ? <a className="btn" href={LOGIN_URL}>Sign in to BlueStep</a>
              : <button type="button" className="btn" onClick={load}>Try again</button>}
          </p>
        </div>
      )}

      {state.phase === 'ready' && videos.length === 0 && (
        <div className="callout callout--plain">
          <p className="callout__title">No videos yet</p>
          <p>Press <b>New video</b> to record your screen or upload a file.</p>
        </div>
      )}

      {state.phase === 'ready' && videos.length > 0 && (
        <>
          <p className="page__count">{shown.length} video{shown.length === 1 ? '' : 's'}</p>
          {shown.length === 0 && (
            <div className="callout callout--plain">
              <p className="callout__title">No match</p>
              <p>Nothing matches “{search.trim()}”.{' '}
                <button type="button" className="linkbtn" onClick={() => setSearch('')}>Clear search</button>.</p>
            </div>
          )}
          <div className="vid-grid">
            {shown.map(v => (
              <Link key={v.id} className="vid-card" to={`/resources/videos/${encodeURIComponent(v.id)}`}>
                <span className="vid-card__thumb">
                  {v.thumbUrl ? <img src={v.thumbUrl} alt="" loading="lazy" /> : null}
                  {v.duration > 0 && <span className="vid-card__dur">{formatClock(v.duration * 1000)}</span>}
                  {v.status === 'off' && <span className="vid-card__off">Link off</span>}
                </span>
                <span className="vid-card__body">
                  <b className="vid-card__title">{v.title}</b>
                  <span className="vid-card__meta">{v.ownerName}{videoDate(v.createdAt) && <> · {videoDate(v.createdAt)}</>}</span>
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
