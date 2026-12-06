import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'

const LIFE = 550 // ms a spot stays "erased" before the app heals back
const RADIUS = 34
const MIN_STEP = 6 // px between recorded points
const PEAK = 0.6 // max opacity: a hint of transparency, not a hole

/**
 * The cursor "removes the background" of the app itself: a soft brush trail reveals the
 * transparency checkerboard under the pointer, then heals. Purely decorative, drawn on one
 * full-screen canvas that ignores pointer events. `mix-blend-mode: lighten` means it only
 * shows over the dark surfaces: text, icons and buttons are lighter than the checkerboard
 * and stay fully legible. Skipped over the image canvas
 * ([data-cursor]), on touch devices and for reduced-motion users.
 */
export function EraserTrail() {
  const reduce = useReducedMotion()
  const [enabled, setEnabled] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const mq = matchMedia('(hover: hover) and (pointer: fine)')
    const update = () => setEnabled(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!enabled || reduce) return
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const dpr = Math.min(2, devicePixelRatio || 1)

    // Same checkerboard the app uses to show transparency.
    const tile = document.createElement('canvas')
    tile.width = tile.height = 16 * dpr
    const t = tile.getContext('2d')!
    t.fillStyle = '#2a2a28'
    t.fillRect(0, 0, tile.width, tile.height)
    t.fillStyle = '#353532'
    t.fillRect(0, 0, 8 * dpr, 8 * dpr)
    t.fillRect(8 * dpr, 8 * dpr, 8 * dpr, 8 * dpr)
    const pattern = ctx.createPattern(tile, 'repeat')!

    const resize = () => {
      canvas.width = innerWidth * dpr
      canvas.height = innerHeight * dpr
    }
    resize()
    addEventListener('resize', resize)

    const points: { x: number; y: number; t: number }[] = []
    let raf = 0

    const frame = () => {
      const now = performance.now()
      while (points.length && now - points[0].t > LIFE) points.shift()
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (!points.length) {
        raf = 0
        return
      }
      // 1) Build a soft alpha mask from the trail…
      for (const p of points) {
        const k = (now - p.t) / LIFE
        const r = RADIUS * dpr * (1 - k * 0.45)
        const a = PEAK * (1 - k) ** 1.5
        const g = ctx.createRadialGradient(p.x * dpr, p.y * dpr, r * 0.45, p.x * dpr, p.y * dpr, r)
        g.addColorStop(0, `rgba(0,0,0,${a})`)
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(p.x * dpr, p.y * dpr, r, 0, Math.PI * 2)
        ctx.fill()
      }
      // 2) …then fill it with the checkerboard, so the UI looks cut out to transparency.
      ctx.globalCompositeOperation = 'source-in'
      ctx.fillStyle = pattern
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      raf = requestAnimationFrame(frame)
    }

    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      if ((e.target as Element | null)?.closest('[data-cursor], dialog')) return
      const last = points[points.length - 1]
      if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) < MIN_STEP) return
      points.push({ x: e.clientX, y: e.clientY, t: performance.now() })
      if (points.length > 80) points.shift()
      if (!raf) raf = requestAnimationFrame(frame)
    }
    addEventListener('pointermove', move, { passive: true })
    return () => {
      removeEventListener('pointermove', move)
      removeEventListener('resize', resize)
      cancelAnimationFrame(raf)
    }
  }, [enabled, reduce])

  if (!enabled || reduce) return null
  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none fixed inset-0 z-[90] h-full w-full mix-blend-lighten" />
}
