/*
 * Trim a video's beginning and end, in the browser.
 *
 * Mediabunny (MPL-2.0) does the cut with the browser's own WebCodecs: media between
 * key frames is copied as-is, and only the edges are re-encoded so the cut lands where
 * the person asked, not on the nearest key frame. MP4 and MOV in give MP4 out; WebM in
 * gives WebM out. The library is loaded on demand, so it costs nothing until someone
 * actually trims.
 */

export interface TrimResult {
  blob: Blob
  mime: string
  /** Whole seconds. */
  duration: number
}

/** True where the browser has the encoders a trim needs (Chrome, Edge, Safari 17+, Firefox 130+). */
export function trimSupported(): boolean {
  return typeof (window as any).VideoEncoder === 'function' && typeof (window as any).VideoDecoder === 'function'
}

export async function trimVideo(
  source: Blob,
  mime: string,
  start: number,
  end: number,
  onProgress?: (fraction: number) => void,
): Promise<TrimResult> {
  const mb = await import('mediabunny')
  const webm = (mime || '').toLowerCase().startsWith('video/webm')
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(source) })
  const target = new mb.BufferTarget()
  const output = new mb.Output({
    format: webm ? new mb.WebMOutputFormat() : new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  })
  const conversion = await mb.Conversion.init({ input, output, trim: { start, end }, showWarnings: false })
  if (!conversion.isValid) {
    const why = conversion.discardedTracks.map(t => t.reason).join(', ')
    throw new Error('This browser can’t trim this video' + (why ? ` (${why})` : '') + '. Try Chrome or Edge.')
  }
  if (onProgress) conversion.onProgress = p => onProgress(Math.max(0, Math.min(1, p)))
  await conversion.execute()
  if (!target.buffer) throw new Error('The trim produced no file. Please try again.')
  const outMime = webm ? 'video/webm' : 'video/mp4'
  return { blob: new Blob([target.buffer], { type: outMime }), mime: outMime, duration: Math.round(end - start) }
}
