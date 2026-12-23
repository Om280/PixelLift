import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { animate, motion, useMotionValue, useMotionValueEvent, useTransform } from 'motion/react'
import { Redo2, RotateCw, Sun, Undo2 } from 'lucide-react'
import { spring } from '../../components/motion'
import { createCompositor } from '../../services/compositing'
import type { Compositor } from '../../services/compositing/types'
import { formatDims } from '../../utils/files'
import { angleDeg, boxCorners, cornerFactor, hitBox, rotateAbout, scaleAbout, snapDeg, snapToCentre, subjectBox, type Box, type Pt } from './gestures'
import { backgroundFit, patchBackground, patchRelight, patchSubject, toAssets, toPan, type Doc } from './scene'
import type { EditStore, Snapshot } from './store'

const MAX_PREVIEW = 1400
const SLOW_MS = 28 // two frames in a row above this switch to half size until the drag ends
const SNAP_PX = 6
const DRAG_START_PX = 3
const HANDLE_GAP = 26
const MAX_BG_ZOOM = 5
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

type Gesture = { id: number; start: Doc; from: Pt; client: Pt; moved: boolean } & (
  | { kind: 'move' | 'rotate'; box: Box }
  | { kind: 'scale'; box: Box; corner: Pt; anchor: Pt }
  | { kind: 'pan' }
  | { kind: 'light' }
)

/** Zooms the background, keeping the photo point under `at` (canvas px) in place. */
function zoomBackground(d: Doc, k: number, at?: Pt): Doc {
  if (d.scene.background.kind !== 'image' || !d.background) return d
  const bg = d.scene.background
  const zoom = clamp(bg.zoom * k, 1, MAX_BG_ZOOM)
  const r = zoom / bg.zoom
  const a = backgroundFit(d.scene, d.background)
  const next = patchBackground(d, { zoom })
  const b = backgroundFit(next.scene, d.background)
  const cx = at ? at.x - d.scene.width / 2 : 0
  const cy = at ? at.y - d.scene.height / 2 : 0
  return patchBackground(next, {
    panX: toPan(cx - (cx - bg.panX * a.travelX) * r, b.travelX),
    panY: toPan(cy - (cy - bg.panY * a.travelY) * r, b.travelY),
  })
}

function panBackground(d: Doc, dx: number, dy: number): Doc {
  if (d.scene.background.kind !== 'image' || !d.background) return d
  const bg = d.scene.background
  const t = backgroundFit(d.scene, d.background)
  return patchBackground(d, { panX: toPan(bg.panX * t.travelX + dx, t.travelX), panY: toPan(bg.panY * t.travelY + dy, t.travelY) })
}

/** `dx` and `dy` in canvas px. The light may leave the picture, but not get lost. */
function moveLight(d: Doc, dx: number, dy: number): Doc {
  const l = d.scene.relight
  return l ? patchRelight(d, { x: clamp(l.x + dx / d.scene.width, -0.5, 1.5), y: clamp(l.y + dy / d.scene.height, -0.5, 1.5) }) : d
}

interface Props {
  store: EditStore
  snap: Snapshot
  compare: boolean
  onDropFile: (f: File) => void
}

/**
 * Live canvas. Gestures write to the store and redraw at most once per frame; the frame, handles and
 * guides are moved directly, so React does not render while dragging.
 */
export function Stage({ store, snap, compare, onDropFile }: Props) {
  const doc = snap.doc!
  const { width: W, height: H } = doc.scene
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const beforeRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<SVGPolygonElement>(null)
  const stemRef = useRef<SVGLineElement>(null)
  const handles = useRef<(HTMLDivElement | null)[]>([])
  const lightRef = useRef<HTMLButtonElement>(null)
  const guideX = useRef<HTMLDivElement>(null)
  const guideY = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLButtonElement>(null)
  const compositor = useRef<Compositor | null>(null)
  const gesture = useRef<Gesture | null>(null)
  const frame = useRef(0)
  const slowFrames = useRef(0)
  const [pane, setPane] = useState({ w: 0, h: 0 })
  const [deselected, setDeselected] = useState<Doc['subject']>(null)
  const [renderError, setRenderError] = useState(false)
  const [over, setOver] = useState(false)
  const selected = !!doc.subject && deselected !== doc.subject

  const padX = pane.w < 520 ? 48 : 96
  const fit = pane.w && pane.h ? Math.max(0, Math.min((pane.w - padX) / W, (pane.h - 72) / H)) : 0
  const cssW = W * fit
  const cssH = H * fit

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setPane({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(stageRef.current!)
    return () => ro.disconnect()
  }, [])

  // ---------- drawing ----------
  const placeOverlay = useCallback(() => {
    const d = store.live()
    const light = d?.scene.relight
    if (light && fit && lightRef.current) {
      // A light outside the picture keeps its handle at the edge of the pane.
      const x = clamp((pane.w - d.scene.width * fit) / 2 + light.x * d.scene.width * fit, 20, pane.w - 20)
      const y = clamp((pane.h - d.scene.height * fit) / 2 + light.y * d.scene.height * fit, 20, pane.h - 20)
      lightRef.current.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
      lightRef.current.dataset.behind = String(light.depth < 0)
    }
    if (!d?.subject || !fit || !frameRef.current) return
    const ox = (pane.w - d.scene.width * fit) / 2
    const oy = (pane.h - d.scene.height * fit) / 2
    const box = subjectBox(d.scene, d.subject)
    const pts = boxCorners(box).map((p) => ({ x: ox + p.x * fit, y: oy + p.y * fit }))
    frameRef.current.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '))
    const place = (i: number, p: Pt) => {
      const h = handles.current[i]
      if (h) h.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`
    }
    pts.forEach((p, i) => {
      place(i, p)
      const a = (Math.atan2(p.y - pts[(i + 2) % 4].y, p.x - pts[(i + 2) % 4].x) * 180) / Math.PI
      const h = handles.current[i]
      if (h) h.style.cursor = RESIZE_CURSORS[((Math.round(a / 45) % 4) + 4) % 4]
    })
    // Rotation handle: above the frame, below it when that is off the pane, else just inside the top edge.
    const edge = (side: 1 | -1, gap: number) => {
      const mid = side < 0 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : { x: (pts[2].x + pts[3].x) / 2, y: (pts[2].y + pts[3].y) / 2 }
      return { mid, at: { x: mid.x - Math.sin(box.rot) * side * gap, y: mid.y + Math.cos(box.rot) * side * gap } }
    }
    const inside = ({ at }: { at: Pt }) => at.x > 14 && at.y > 14 && at.x < pane.w - 14 && at.y < pane.h - 14
    const spot = [edge(-1, HANDLE_GAP), edge(1, HANDLE_GAP)].find(inside) ?? edge(-1, -HANDLE_GAP)
    place(4, spot.at)
    const s = stemRef.current
    s?.setAttribute('x1', String(spot.mid.x))
    s?.setAttribute('y1', String(spot.mid.y))
    s?.setAttribute('x2', String(spot.at.x))
    s?.setAttribute('y2', String(spot.at.y))
  }, [store, fit, pane])

  const draw = useCallback(() => {
    frame.current = 0
    const d = store.live()
    if (!d || !fit || !canvasRef.current || !compositor.current) return
    const long = Math.max(d.scene.width, d.scene.height)
    const full = Math.max(1, Math.min(MAX_PREVIEW, long, Math.ceil(long * fit * devicePixelRatio)))
    if (!store.previewing()) slowFrames.current = 0
    const maxSide = slowFrames.current >= 2 ? Math.ceil(full / 2) : full
    const t0 = performance.now()
    try {
      compositor.current.render(canvasRef.current, d.scene, toAssets(d), { maxSide, draft: store.previewing() })
      if (beforeRef.current) compositor.current.render(beforeRef.current, d.scene, toAssets(d), { maxSide, withoutHarmonize: true })
      setRenderError(false)
      if (performance.now() - t0 > SLOW_MS) slowFrames.current++
      else if (slowFrames.current < 2) slowFrames.current = 0
    } catch (e) {
      console.error(e)
      setRenderError(true)
    }
    placeOverlay()
  }, [store, fit, placeOverlay])

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw)
  }, [draw])

  useEffect(() => {
    compositor.current = createCompositor()
    return () => {
      compositor.current?.dispose()
      compositor.current = null
    }
  }, [])

  useEffect(() => {
    schedule()
    const off = store.onLive(schedule)
    return () => {
      off()
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [store, schedule, compare])

  useLayoutEffect(placeOverlay, [placeOverlay, selected, snap])

  // ---------- pointer ----------
  const toCanvas = (clientX: number, clientY: number): Pt => {
    const r = stageRef.current!.getBoundingClientRect()
    return { x: (clientX - r.left - (r.width - cssW) / 2) / fit, y: (clientY - r.top - (r.height - cssH) / 2) / fit }
  }
  const boxOf = (d: Doc) => (d.subject ? subjectBox(d.scene, d.subject) : null)
  const showGuides = (x: boolean, y: boolean) => {
    if (guideX.current) guideX.current.style.opacity = x ? '1' : '0'
    if (guideY.current) guideY.current.style.opacity = y ? '1' : '0'
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || gesture.current || !fit) return
    store.commit()
    const start = store.live()!
    const from = toCanvas(e.clientX, e.clientY)
    const box = boxOf(start)
    const common = { id: e.pointerId, start, from, client: { x: e.clientX, y: e.clientY }, moved: false }
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle
    if (handle === 'light') gesture.current = { ...common, kind: 'light' }
    else if (box && handle === 'rotate') gesture.current = { ...common, kind: 'rotate', box }
    else if (box && handle) {
      const pts = boxCorners(box)
      gesture.current = { ...common, kind: 'scale', box, corner: pts[+handle], anchor: pts[(+handle + 2) % 4] }
    } else if (box && hitBox(box, from, 4 / fit)) {
      setDeselected(null)
      gesture.current = { ...common, kind: 'move', box }
    } else {
      setDeselected(start.subject)
      gesture.current = { ...common, kind: 'pan' }
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    store.setDragging(true)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g) {
      const d = store.live()
      const box = d && boxOf(d)
      e.currentTarget.style.cursor = box && hitBox(box, toCanvas(e.clientX, e.clientY), 4 / fit) ? 'move' : d?.scene.background.kind === 'image' ? 'grab' : ''
      return
    }
    if (e.pointerId !== g.id) return
    const now = store.live()
    if (now?.subject !== g.start.subject || now?.background !== g.start.background) return endGesture(e) // an image finished loading mid-drag
    if (!g.moved && Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) < DRAG_START_PX) return
    g.moved = true
    const p = toCanvas(e.clientX, e.clientY)
    const { start } = g
    const s = start.scene
    let dx = p.x - g.from.x
    let dy = p.y - g.from.y
    if (g.kind === 'pan') {
      e.currentTarget.style.cursor = 'grabbing'
      return store.preview(() => panBackground(start, dx, dy))
    }
    if (g.kind === 'light') return store.preview(() => moveLight(start, dx, dy))
    if (g.kind === 'move') {
      const fix = snapToCentre(s, { ...g.box, cx: g.box.cx + dx, cy: g.box.cy + dy }, SNAP_PX / fit)
      showGuides(fix.x, fix.y)
      dx += fix.dx
      dy += fix.dy
      return store.preview(() => patchSubject(start, { x: s.subject.x + dx / s.width, y: s.subject.y + dy / s.height }))
    }
    if (g.kind === 'scale') {
      const k = cornerFactor(g.anchor, g.corner, { x: g.corner.x + dx, y: g.corner.y + dy })
      return store.preview(() => patchSubject(start, scaleAbout(s, g.anchor, k)))
    }
    const c = { x: g.box.cx, y: g.box.cy }
    const deg = s.subject.rotation + angleDeg(c, p) - angleDeg(c, g.from)
    store.preview(() => patchSubject(start, rotateAbout(s, c, e.shiftKey ? snapDeg(deg) : deg)))
  }

  const endGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.id !== e.pointerId) return
    gesture.current = null
    store.setDragging(false)
    e.currentTarget.style.cursor = ''
    showGuides(false, false)
    store.commit()
  }
  useEffect(() => () => store.setDragging(false), [store])

  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    if (gesture.current || !fit) return
    const k = Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -120, 120) * 0.0012)
    const p = toCanvas(e.clientX, e.clientY)
    store.preview((d) => {
      const box = boxOf(d)
      return box && hitBox(box, p, 4 / fit) ? patchSubject(d, scaleAbout(d.scene, { x: box.cx, y: box.cy }, k)) : zoomBackground(d, k, p)
    })
    store.commitSoon()
  })
  useEffect(() => {
    const el = stageRef.current!
    const f = (e: WheelEvent) => onWheel(e)
    el.addEventListener('wheel', f, { passive: false })
    return () => el.removeEventListener('wheel', f)
  }, [])

  // ---------- keyboard ----------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target !== e.currentTarget || gesture.current) return
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    const zoom = { '+': 1.03, '=': 1.03, '-': 1 / 1.03, _: 1 / 1.03 }[e.key]
    const rotate = { '[': -1, ']': 1, '{': -15, '}': 15 }[e.key]
    const hasSubject = !!store.live()?.subject
    if (arrow) {
      const step = Math.min(W, H) * (e.shiftKey ? 0.03 : 0.004)
      const [dx, dy] = [arrow[0] * step, arrow[1] * step]
      store.preview((d) => (d.subject ? patchSubject(d, { x: d.scene.subject.x + dx / W, y: d.scene.subject.y + dy / H }) : panBackground(d, dx, dy)))
    } else if (zoom) {
      store.preview((d) => {
        const b = boxOf(d)
        return b ? patchSubject(d, scaleAbout(d.scene, { x: b.cx, y: b.cy }, zoom)) : zoomBackground(d, zoom)
      })
    } else if (rotate && hasSubject) {
      store.preview((d) => {
        const b = boxOf(d)!
        return patchSubject(d, rotateAbout(d.scene, { x: b.cx, y: b.cy }, d.scene.subject.rotation + rotate))
      })
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && hasSubject) {
      e.preventDefault()
      return store.edit((d) => ({ ...d, subject: null, backgroundIsSubjectSource: false }))
    } else if (e.key === 'Escape' && selected) return setDeselected(doc.subject)
    else return
    e.preventDefault()
    setDeselected(null)
    store.commitSoon()
  }

  // ---------- before / after ----------
  const pos = useMotionValue(50)
  const clip = useTransform(pos, (v) => `inset(0 ${100 - v}% 0 0)`)
  const left = useTransform(pos, (v) => `${v}%`)
  const sliding = useRef(false)
  useMotionValueEvent(pos, 'change', (v) => sliderRef.current?.setAttribute('aria-valuenow', String(Math.round(v))))
  // Start on the subject: that is where the difference is.
  useEffect(() => {
    const d = store.live()
    if (compare && d?.subject) pos.jump(clamp((subjectBox(d.scene, d.subject).cx / d.scene.width) * 100, 5, 95))
  }, [compare, store, pos])
  const slideTo = (clientX: number) => pos.jump(clamp((toCanvas(clientX, 0).x / W) * 100, 0, 100))

  const s = doc.scene.subject
  const chip = 'label pointer-events-none absolute top-3 z-10 rounded-[3px] bg-ink-950/80 px-1.5 py-0.5 backdrop-blur-sm'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={stageRef}
        role="application"
        tabIndex={0}
        aria-label="Canvas"
        aria-describedby="edit-stage-help"
        className="stage relative min-h-0 flex-1 touch-none overflow-hidden select-none focus-visible:-outline-offset-2"
        data-testid="edit-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={endGesture}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          const f = e.dataTransfer.files[0]
          if (f) onDropFile(f)
        }}
      >
        {fit > 0 && (
          <motion.div
            className="checker absolute top-1/2 left-1/2 shadow-[0_30px_80px_-30px_#000]"
            style={{ width: cssW, height: cssH, marginLeft: -cssW / 2, marginTop: -cssH / 2 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={spring}
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" data-testid="edit-canvas" />
            {compare && <motion.div className="checker absolute inset-0" style={{ clipPath: clip }}><canvas ref={beforeRef} className="absolute inset-0 h-full w-full" /></motion.div>}
            <div ref={guideX} className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-accent-400 opacity-0" />
            <div ref={guideY} className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-accent-400 opacity-0" />
          </motion.div>
        )}

        {selected && fit > 0 && (
          <div aria-hidden className="absolute inset-0" style={{ pointerEvents: 'none' }} data-testid="edit-frame">
            <svg className="absolute inset-0 h-full w-full">
              <polygon ref={frameRef} fill="none" stroke="var(--color-accent-400)" strokeWidth="1.25" style={{ filter: 'drop-shadow(0 0 1px rgb(0 0 0 / 0.7))' }} />
              <line ref={stemRef} stroke="var(--color-accent-400)" strokeWidth="1.25" />
            </svg>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                ref={(el) => void (handles.current[i] = el)}
                data-handle={i}
                className="pointer-events-auto absolute top-0 left-0 flex h-7 w-7 items-center justify-center pointer-coarse:h-11 pointer-coarse:w-11"
              >
                <span className="h-[9px] w-[9px] rounded-[2px] border border-accent-500 bg-white shadow-[0_1px_3px_#000a]" />
              </div>
            ))}
            <div
              ref={(el) => void (handles.current[4] = el)}
              data-handle="rotate"
              className="pointer-events-auto absolute top-0 left-0 flex h-7 w-7 cursor-grab items-center justify-center active:cursor-grabbing pointer-coarse:h-11 pointer-coarse:w-11"
            >
              <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full border border-accent-500 bg-white text-[#15233a] shadow-[0_1px_3px_#000a]">
                <RotateCw size={10} strokeWidth={2.5} />
              </span>
            </div>
          </div>
        )}

        {doc.scene.relight && doc.subject && fit > 0 && (
          <button
            ref={lightRef}
            type="button"
            data-handle="light"
            data-testid="light-handle"
            aria-label="Light. Arrow keys move it"
            title="Drag to move the light"
            className="group absolute top-0 left-0 z-10 flex h-11 w-11 cursor-grab touch-none items-center justify-center rounded-full active:cursor-grabbing"
            onKeyDown={(e) => {
              const step = Math.min(W, H) * (e.shiftKey ? 0.1 : 0.02)
              const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
              if (!by || gesture.current) return
              e.preventDefault()
              store.preview((d) => moveLight(d, by[0], by[1]))
              store.commitSoon()
            }}
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#fff6] bg-[#ffd76a] text-[#4a3300] shadow-[0_0_0_4px_rgb(255_215_106/0.25),0_2px_10px_#0009] transition-[scale,background-color] duration-150 group-hover:scale-110 group-active:scale-95 group-data-[behind=true]:border-dashed group-data-[behind=true]:border-[#ffd76a] group-data-[behind=true]:bg-ink-950/80 group-data-[behind=true]:text-[#ffd76a]">
              <Sun size={16} strokeWidth={2.25} />
            </span>
          </button>
        )}

        {compare && fit > 0 && (
          <>
            <div className="pointer-events-none absolute top-1/2 left-1/2 z-10" style={{ width: cssW, height: cssH, marginLeft: -cssW / 2, marginTop: -cssH / 2 }}>
              <motion.div className="absolute inset-y-0 w-px bg-ink-100/80" style={{ left }}>
                <motion.button
                  ref={sliderRef}
                  type="button"
                  role="slider"
                  aria-label="Before and after divider"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={50}
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.94 }}
                  transition={spring}
                  data-testid="edit-compare-divider"
                  className="pointer-events-auto absolute top-1/2 left-1/2 -mt-[18px] -ml-[10px] flex h-9 w-5 cursor-ew-resize items-center justify-center gap-[3px] rounded-[3px] border border-ink-100/70 bg-ink-900/90 shadow-[0_4px_16px_-4px_#000]"
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    e.currentTarget.setPointerCapture(e.pointerId)
                    sliding.current = true
                  }}
                  onPointerMove={(e) => {
                    if (!sliding.current) return
                    e.stopPropagation()
                    slideTo(e.clientX)
                  }}
                  onPointerUp={() => (sliding.current = false)}
                  onPointerCancel={() => (sliding.current = false)}
                  onKeyDown={(e) => {
                    const step = e.shiftKey ? 10 : 2
                    const to = { ArrowLeft: pos.get() - step, ArrowRight: pos.get() + step, Home: 0, End: 100 }[e.key]
                    if (to === undefined) return
                    e.preventDefault()
                    animate(pos, clamp(to, 0, 100), spring)
                  }}
                >
                  <span className="h-3.5 w-px bg-ink-100" />
                  <span className="h-3.5 w-px bg-ink-100" />
                </motion.button>
              </motion.div>
            </div>
            <span className={`${chip} left-3 text-ink-300`}>Before</span>
            <span className={`${chip} right-3 text-ink-100`}>{doc.scene.relight ? 'Relit' : 'Harmonized'}</span>
          </>
        )}

        {!doc.subject && doc.scene.background.kind === 'none' && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[12.5px] text-ink-300">Nothing here yet. Add a subject or a background.</p>
        )}
        {renderError && (
          <p role="alert" className="absolute inset-x-0 bottom-3 mx-auto w-fit rounded-[3px] bg-ink-950/90 px-3 py-1.5 text-[12px] text-danger">
            The preview could not be drawn. Try a smaller image.
          </p>
        )}
        {over && (
          <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-(--radius) border border-dashed border-accent-400 bg-ink-950/70 text-[13px] text-ink-100">
            Release to add: cutouts become the subject, photos the background
          </div>
        )}
      </div>

      <p id="edit-stage-help" className="sr-only">
        Arrow keys move the subject, plus and minus resize it, square brackets rotate it, Delete removes it. Hold Shift for bigger steps. Without a subject, arrows and plus or minus move and zoom the background.
      </p>
      <p className="sr-only" aria-live="polite">
        {doc.subject ? `Subject at ${Math.round(s.x * 100)}% across, ${Math.round(s.y * 100)}% down, rotated ${Math.round(s.rotation)} degrees` : ''}
      </p>

      <div className="flex h-10 shrink-0 items-center gap-1 border-t border-ink-700 bg-ink-900 px-2">
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={store.undo} disabled={!snap.canUndo} data-testid="edit-undo">
          <Undo2 size={14} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={store.redo} disabled={!snap.canRedo} data-testid="edit-redo">
          <Redo2 size={14} />
        </button>
        <span className="mx-1 h-4 w-px bg-ink-700" />
        <span className="truncate text-[11.5px] text-ink-400 pointer-coarse:hidden">{doc.subject ? 'Drag to move, scroll to resize' : doc.scene.background.kind === 'image' ? 'Scroll to zoom, drag to pan' : ''}</span>
        <div className="ml-auto truncate pr-1 font-mono text-[11px] text-ink-400">{formatDims(W, H)}</div>
      </div>
    </div>
  )
}
