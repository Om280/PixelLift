import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { animate, motion, useMotionValue, useMotionValueEvent, useSpring, useTransform, type AnimationPlaybackControls } from 'motion/react'
import { Maximize, Minus, Plus } from 'lucide-react'
import { spring } from './motion'

interface Props {
  /** Image shown on the left of the divider (or alone when `after` is absent). */
  before: string
  after?: string
  /** Layout size in image pixels (the larger image's pixel size). */
  width: number
  height: number
  beforeLabel?: string
  afterLabel?: string
  /** Backdrop behind the "after" layer, e.g. a replacement colour. Defaults to a checkerboard. */
  afterBackdrop?: CSSProperties
  footer?: ReactNode
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
// Progressive resistance past an edge, as in iOS scroll views.
const rubber = (over: number, dim: number, c = 0.55) => (over * dim * c) / (dim + c * Math.abs(over))
const PAD = 48

/**
 * Before/after viewer. Zoom and pan are critically damped springs (interruptible, anchored at the
 * cursor); dragging tracks 1:1 and rubber-bands at the edges; a new result wipes in.
 */
export function CompareView({ before, after, width, height, beforeLabel = 'Before', afterLabel = 'After', afterBackdrop, footer }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<HTMLButtonElement>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [zoomTarget, setZoomTarget] = useState(1) // 1 = fit to stage
  const pan = useRef({ x: 0, y: 0 })
  const reveal = useRef<AnimationPlaybackControls | null>(null)
  const drag = useRef<{ mode: 'pan' | 'slide'; x: number; y: number; px: number; py: number } | null>(null)

  const zoom = useSpring(1, spring)
  const panX = useSpring(0, spring)
  const panY = useSpring(0, spring)
  const pos = useMotionValue(50) // divider, % of image width
  const baseW = useMotionValue(0) // image width at zoom 1, CSS px
  const stageW = useMotionValue(0)

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(stageRef.current!)
    return () => ro.disconnect()
  }, [])

  const fit = stage.w && stage.h ? Math.min((stage.w - PAD) / width, (stage.h - PAD) / height) : 0
  const bw = width * fit
  const bh = height * fit
  const actualZoom = fit ? 1 / fit : 1 // shows 1 image px per CSS px
  const minZoom = Math.min(1, actualZoom)
  const maxZoom = Math.max(8, actualZoom * 4)

  useLayoutEffect(() => {
    baseW.set(bw)
    stageW.set(stage.w)
  }, [bw, stage.w, baseW, stageW])

  const bounds = (z: number) => ({ x: Math.max(0, (bw * z - stage.w) / 2 + PAD), y: Math.max(0, (bh * z - stage.h) / 2 + PAD) })

  const setView = (z: number, px: number, py: number, instant = false) => {
    const nz = clamp(z, minZoom, maxZoom)
    const b = bounds(nz)
    pan.current = { x: clamp(px, -b.x, b.x), y: clamp(py, -b.y, b.y) }
    setZoomTarget(nz)
    if (instant) {
      zoom.jump(nz)
      panX.jump(pan.current.x)
      panY.jump(pan.current.y)
    } else {
      zoom.set(nz)
      panX.set(pan.current.x)
      panY.set(pan.current.y)
    }
  }

  /** Zoom keeping the image point under (cx, cy) — stage-centre coordinates — fixed. */
  const zoomAt = (z: number, cx = 0, cy = 0) => {
    const nz = clamp(z, minZoom, maxZoom)
    const k = nz / zoomTarget
    setView(nz, cx - (cx - pan.current.x) * k, cy - (cy - pan.current.y) * k)
  }

  // New image: reset the view instantly. New result: wipe it in from the right.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- resets spring motion values, not derivable in render
    setView(1, 0, 0, true)
    pos.jump(50)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [before, width, height])

  useEffect(() => {
    if (!after) return
    pos.jump(100)
    reveal.current = animate(pos, 50, { type: 'spring', bounce: 0, visualDuration: 0.9, delay: 0.08 })
    return () => reveal.current?.stop()
  }, [after, pos])

  useMotionValueEvent(pos, 'change', (v) => handleRef.current?.setAttribute('aria-valuenow', String(Math.round(v))))

  useEffect(() => {
    const el = stageRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(zoomTarget * Math.exp(-e.deltaY * 0.0018), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const slideTo = (clientX: number) => {
    const r = stageRef.current!.getBoundingClientRect()
    const left = r.width / 2 + panX.get() - (bw * zoom.get()) / 2
    pos.set(clamp(((clientX - r.left - left) / (bw * zoom.get())) * 100, 0, 100))
  }

  const zoomed = zoomTarget > 1.001
  const onPointerDown = (e: React.PointerEvent, mode?: 'slide') => {
    if (e.button !== 0) return
    const m = mode ?? (zoomed ? 'pan' : after ? 'slide' : null)
    if (!m) return
    reveal.current?.stop()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode: m, x: e.clientX, y: e.clientY, px: pan.current.x, py: pan.current.y }
    if (m === 'slide') slideTo(e.clientX)
    e.stopPropagation()
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    if (d.mode === 'slide') return slideTo(e.clientX)
    const b = bounds(zoomTarget)
    const soft = (v: number, lim: number, dim: number) => (Math.abs(v) <= lim ? v : Math.sign(v) * (lim + rubber(Math.abs(v) - lim, dim)))
    const nx = soft(d.px + e.clientX - d.x, b.x, stage.w)
    const ny = soft(d.py + e.clientY - d.y, b.y, stage.h)
    pan.current = { x: nx, y: ny }
    panX.jump(nx) // 1:1 with the pointer
    panY.jump(ny)
  }
  const endDrag = () => {
    if (drag.current?.mode === 'pan') setView(zoomTarget, pan.current.x, pan.current.y) // spring back inside bounds
    drag.current = null
  }

  const dividerX = useTransform(() => stageW.get() / 2 + panX.get() + (pos.get() / 100 - 0.5) * baseW.get() * zoom.get())
  const clipBefore = useTransform(() => `inset(0 ${100 - pos.get()}% 0 0)`)

  const layer = 'absolute inset-0 h-full w-full object-contain select-none pointer-events-none'
  const zoomPct = Math.round((zoomTarget / actualZoom) * 100)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={stageRef}
        className={`stage relative min-h-0 flex-1 overflow-hidden touch-none ${zoomed ? 'cursor-grab active:cursor-grabbing' : after ? 'cursor-ew-resize' : ''}`}
        data-cursor={zoomed ? 'pan' : after ? 'compare' : undefined}
        onPointerDown={(e) => onPointerDown(e)}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(e) => {
          const r = stageRef.current!.getBoundingClientRect()
          if (zoomed) setView(1, 0, 0)
          else zoomAt(Math.max(2, actualZoom), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
        }}
        data-testid="compare-stage"
      >
        {fit > 0 && (
          <motion.div
            className="absolute top-1/2 left-1/2 shadow-[0_30px_80px_-30px_#000]"
            style={{ width: bw, height: bh, marginLeft: -bw / 2, marginTop: -bh / 2, x: panX, y: panY, scale: zoom, transformOrigin: '50% 50%' }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={spring}
          >
            {after && (
              <div className="checker absolute inset-0 transition-[background] duration-300" style={afterBackdrop}>
                <img src={after} alt={afterLabel} className={layer} draggable={false} data-testid="after-image" />
              </div>
            )}
            <motion.div className="checker absolute inset-0" style={after ? { clipPath: clipBefore } : undefined}>
              <img src={before} alt={beforeLabel} className={layer} draggable={false} data-testid="before-image" />
            </motion.div>
          </motion.div>
        )}

        {after && fit > 0 && (
          <motion.div
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-px bg-ink-100/80"
            style={{ x: dividerX }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <motion.button
              ref={handleRef}
              type="button"
              role="slider"
              aria-label="Comparison divider"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={50}
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.94 }}
              transition={spring}
              className="pointer-events-auto absolute top-1/2 left-1/2 -mt-[18px] -ml-[10px] flex h-9 w-5 cursor-ew-resize items-center justify-center gap-[3px] rounded-[3px] border border-ink-100/70 bg-ink-900/90 shadow-[0_4px_16px_-4px_#000]"
              onPointerDown={(e) => onPointerDown(e, 'slide')}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 10 : 2
                const to =
                  e.key === 'ArrowLeft' ? pos.get() - step : e.key === 'ArrowRight' ? pos.get() + step : e.key === 'Home' ? 0 : e.key === 'End' ? 100 : null
                if (to === null) return
                e.preventDefault()
                reveal.current?.stop()
                reveal.current = animate(pos, clamp(to, 0, 100), spring)
              }}
            >
              <span className="h-3.5 w-px bg-ink-100" />
              <span className="h-3.5 w-px bg-ink-100" />
            </motion.button>
          </motion.div>
        )}

        {after && (
          <>
            <motion.span
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring}
              className="label pointer-events-none absolute top-3 left-3 z-10 rounded-[3px] bg-ink-950/80 px-1.5 py-0.5 text-ink-300 backdrop-blur-sm"
            >
              {beforeLabel}
            </motion.span>
            <motion.span
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...spring, delay: 0.05 }}
              className="label pointer-events-none absolute top-3 right-3 z-10 rounded-[3px] bg-ink-950/80 px-1.5 py-0.5 text-ink-100 backdrop-blur-sm"
            >
              {afterLabel}
            </motion.span>
          </>
        )}
      </div>

      <div className="flex h-10 shrink-0 items-center gap-1 border-t border-ink-700 bg-ink-900 px-2">
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Zoom out" onClick={() => zoomAt(zoomTarget / 1.5)} disabled={zoomTarget <= minZoom + 1e-3}>
          <Minus size={14} />
        </button>
        <span className="w-12 text-center font-mono text-[11px] text-ink-300 tabular-nums" aria-live="polite" data-testid="zoom-level">
          {zoomPct}%
        </span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Zoom in" onClick={() => zoomAt(zoomTarget * 1.5)} disabled={zoomTarget >= maxZoom - 1e-3}>
          <Plus size={14} />
        </button>
        <span className="mx-1 h-4 w-px bg-ink-700" />
        <button type="button" className="btn btn-ghost h-7 px-2 text-[11.5px]" onClick={() => setView(1, 0, 0)} aria-label="Fit to view">
          <Maximize size={13} /> Fit
        </button>
        <button type="button" className="btn btn-ghost h-7 px-2 font-mono text-[11px]" onClick={() => zoomAt(actualZoom)} aria-label="Actual pixels">
          1:1
        </button>
        <div className="ml-auto truncate pr-1 font-mono text-[11px] text-ink-400">{footer}</div>
      </div>
    </div>
  )
}
