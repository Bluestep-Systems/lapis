/*
 * A video's thumbnail, made in the browser at save time: one frame from about a second
 * in, scaled to at most 1280x720, with a play button drawn on it so it reads as a video
 * in an email or a link preview (the Loom look). JPEG, because that is what every mail
 * client, Teams and Slack render without question.
 *
 * Also reports the clip's duration in whole seconds, which the browser only knows once
 * it has the file. Browser-recorded WebM carries no duration (Infinity) until the
 * player is pushed to the end, the same trick AttachmentPreview uses.
 */

const MAX_W = 1280
const MAX_H = 720

export interface Thumbnail {
  jpeg: Blob
  /** Whole seconds, 0 when the browser could not tell. */
  duration: number
}

function once(el: HTMLMediaElement, event: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => { el.removeEventListener(event, ok); reject(new Error('timeout ' + event)) }, ms)
    const ok = () => { window.clearTimeout(t); el.removeEventListener(event, ok); resolve() }
    el.addEventListener(event, ok)
  })
}

function drawPlay(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const r = Math.round(Math.min(w, h) * 0.11)
  const cx = w / 2
  const cy = h / 2
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = r * 0.4
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = Math.max(2, r * 0.06)
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.3, cy - r * 0.42)
  ctx.lineTo(cx - r * 0.3, cy + r * 0.42)
  ctx.lineTo(cx + r * 0.45, cy)
  ctx.closePath()
  ctx.fill()
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no jpeg'))), 'image/jpeg', 0.85)
  })
}

/** A plain dark card with the play button: used only if the frame can't be read. */
async function fallback(): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = MAX_W; c.height = MAX_H
  const ctx = c.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, MAX_W, MAX_H)
  g.addColorStop(0, '#0f2747'); g.addColorStop(1, '#1a6bb5')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, MAX_W, MAX_H)
  drawPlay(ctx, MAX_W, MAX_H)
  return toJpeg(c)
}

export async function makeThumbnail(video: Blob): Promise<Thumbnail> {
  const url = URL.createObjectURL(video)
  const el = document.createElement('video')
  el.muted = true
  el.playsInline = true
  el.preload = 'auto'
  el.src = url
  let duration = 0
  try {
    await once(el, 'loadedmetadata', 15000)
    if (el.duration === Infinity || Number.isNaN(el.duration)) {
      const learned = once(el, 'durationchange', 8000).catch(() => undefined)
      el.currentTime = 1e101
      await learned
    }
    duration = Number.isFinite(el.duration) ? Math.round(el.duration) : 0
    const at = duration > 0 ? Math.min(1, duration / 2) : 0
    const seeked = once(el, 'seeked', 8000)
    el.currentTime = at
    await seeked
    const vw = el.videoWidth || MAX_W
    const vh = el.videoHeight || MAX_H
    const scale = Math.min(1, MAX_W / vw, MAX_H / vh)
    const c = document.createElement('canvas')
    c.width = Math.round(vw * scale)
    c.height = Math.round(vh * scale)
    const ctx = c.getContext('2d')!
    ctx.drawImage(el, 0, 0, c.width, c.height)
    drawPlay(ctx, c.width, c.height)
    return { jpeg: await toJpeg(c), duration }
  } catch {
    return { jpeg: await fallback(), duration }
  } finally {
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(url)
  }
}

/**
 * A person's own image as a video thumbnail: cover-fit to 1280x720 (16:9, what the
 * cards, the player poster and link previews expect), play button optional, JPEG.
 * Anything the browser can decode works: PNG, JPEG, WebP, GIF (first frame), HEIC on Safari.
 */
export async function imageToThumbnail(file: Blob, playButton: boolean): Promise<Blob> {
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) }
  catch { throw new Error('That file isn’t an image this browser can open. Try a PNG or JPG.') }
  const c = document.createElement('canvas')
  c.width = MAX_W; c.height = MAX_H
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#0d1117'
  ctx.fillRect(0, 0, MAX_W, MAX_H)
  const scale = Math.max(MAX_W / bitmap.width, MAX_H / bitmap.height)
  const w = bitmap.width * scale
  const h = bitmap.height * scale
  ctx.drawImage(bitmap, (MAX_W - w) / 2, (MAX_H - h) / 2, w, h)
  bitmap.close()
  if (playButton) drawPlay(ctx, MAX_W, MAX_H)
  return toJpeg(c)
}
