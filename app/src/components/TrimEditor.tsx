import { useEffect, useRef, useState } from 'react'

/*
 * Pick a start and an end on a video. Drag the two handles, or play to a spot and press
 * "Start here" / "End here". Preview plays just the kept part. The cut itself happens
 * in the caller (lib/trim.ts), which gets the two times in seconds.
 */

function clock(sec: number): string {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`
}

export default function TrimEditor({ src, busy, progress, onApply, onCancel, applyLabel = 'Trim' }: {
  src: string
  busy: boolean
  /** 0..1 while the cut runs, else null. */
  progress: number | null
  onApply: (start: number, end: number) => void
  onCancel: () => void
  applyLabel?: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [duration, setDuration] = useState(0)
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(0)
  const [now, setNow] = useState(0)
  const previewing = useRef(false)

  // Browser-recorded WebM reports Infinity until the player reads to the end.
  function onMeta() {
    const el = ref.current
    if (!el) return
    const settle = () => {
      if (!Number.isFinite(el.duration)) return
      setDuration(el.duration); setStart(0); setEnd(el.duration); el.currentTime = 0
    }
    if (Number.isFinite(el.duration)) { settle(); return }
    const once = () => { el.removeEventListener('durationchange', once); settle() }
    el.addEventListener('durationchange', once)
    el.currentTime = 1e101
  }

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const tick = () => {
      setNow(el.currentTime)
      if (previewing.current && el.currentTime >= end) { el.pause(); previewing.current = false }
    }
    el.addEventListener('timeupdate', tick)
    return () => el.removeEventListener('timeupdate', tick)
  }, [end])

  const seek = (t: number) => { if (ref.current) ref.current.currentTime = t }
  const setS = (t: number) => { const v = Math.max(0, Math.min(t, end - 0.5)); setStart(v); seek(v) }
  const setE = (t: number) => { const v = Math.min(duration, Math.max(t, start + 0.5)); setEnd(v); seek(Math.max(start, v - 2)) }
  const preview = () => {
    const el = ref.current
    if (!el) return
    el.currentTime = start
    previewing.current = true
    void el.play()
  }

  const ready = duration > 0
  const changed = ready && (start > 0.05 || end < duration - 0.05)
  const pct = (t: number) => (duration ? (t / duration) * 100 : 0)

  return (
    <div className="trim">
      <video ref={ref} src={src} controls playsInline preload="auto" onLoadedMetadata={onMeta} />
      {!ready ? <p className="muted vid-hint">Loading the video…</p> : (
        <>
          <div className="trim__track" aria-hidden="true">
            <span className="trim__keep" style={{ left: `${pct(start)}%`, width: `${pct(end - start)}%` }} />
            <span className="trim__now" style={{ left: `${pct(now)}%` }} />
          </div>
          <div className="trim__rows">
            <label className="trim__row">
              <span>Start</span>
              <input type="range" min={0} max={duration} step={0.1} value={start} disabled={busy}
                onChange={e => setS(Number(e.target.value))} aria-label="Trim start" />
              <b>{clock(start)}</b>
              <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setS(now)}>Start here</button>
            </label>
            <label className="trim__row">
              <span>End</span>
              <input type="range" min={0} max={duration} step={0.1} value={end} disabled={busy}
                onChange={e => setE(Number(e.target.value))} aria-label="Trim end" />
              <b>{clock(end)}</b>
              <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setE(now)}>End here</button>
            </label>
          </div>
          <p className="muted vid-hint">
            Keeping {clock(end - start)} of {clock(duration)}.
            {progress !== null && <> Trimming… {Math.round(progress * 100)}%</>}
          </p>
          <div className="vid-actions">
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={preview}>Preview</button>
            <button type="button" className="btn btn--sm" disabled={busy || !changed} onClick={() => onApply(start, end)}>{applyLabel}</button>
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={onCancel}>Cancel</button>
          </div>
        </>
      )}
    </div>
  )
}
