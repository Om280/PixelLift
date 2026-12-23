import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from 'motion/react'
import { Brush, Check, Eraser, Eye, EyeOff, Maximize, Minus, Plus, Redo2, Undo2, Wand, WandSparkles } from 'lucide-react'
import { DEFAULT_TOLERANCE, magicWand } from '../../services/instant-removal'
import { spring, springFast } from '../../components/motion'
import { Stroke } from './brush'
import { MaskHistory } from './mask-history'
import { fillSelection, paintDisplay, readRect, selectionRect, unionRect, writeRect, type Rect } from './mask-ops'
import { clamp, fitScale, rubber, screenToImage, zoomPanAt } from './view'
import type { TouchUpEditorProps, TouchUpTool } from './types'

const PAD = 48
const MAX_BRUSH = 500

const TOOLS: { id: TouchUpTool; label: string; key: string; icon: ReactNode }[] = [
  { id: 'erase', label: 'Erase', key: 'E', icon: <Eraser size={14} /> },
  { id: 'restore', label: 'Restore', key: 'R', icon: <Brush size={14} /> },
  { id: 'wand-erase', label: 'Wand erase', key: 'W', icon: <Wand size={14} /> },
  { id: 'wand-restore', label: 'Wand restore', key: 'Shift+W', icon: <WandSparkles size={14} /> },
]
const SWAP: Record<TouchUpTool, TouchUpTool> = { erase: 'restore', restore: 'erase', 'wand-erase': 'wand-restore', 'wand-restore': 'wand-erase' }

const STAGE_LABEL =
  'Cutout touch-up canvas. Drag to paint with the selected tool. E erase, R restore, W wand erase, Shift+W wand restore, B last brush, X swap erase and restore. ' +
  'Left and right square brackets change brush size, with Shift they change hardness. Wheel or plus and minus zoom, 0 fits, 1 shows actual pixels, Space or middle-drag pans. ' +
  'Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo, Escape cancels.'

interface Buffers {
  w: number
  h: number
  src: Uint8ClampedArray
  alpha: Uint8ClampedArray<ArrayBuffer> // live, edited mask
  committed: Uint8ClampedArray<ArrayBuffer> // mask as of the last finished stroke (brush base)
  stroke: Stroke
  history: MaskHistory
  ctx: CanvasRenderingContext2D | null
  display: ImageData | null
}

type Gesture =
  | { kind: 'stroke'; id: number; x: number; y: number }
  | { kind: 'pan'; id: number; x: number; y: number; px: number; py: number }
  | { kind: 'pinch'; d0: number; cx: number; cy: number; z0: number; px: number; py: number }
  | null

const isTextField = (t: EventTarget | null) =>
  t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable) || (t instanceof HTMLInputElement && !['range', 'checkbox', 'button'].includes(t.type))

/**
 * Mask touch-up editor: erase/restore brushes and magic wand over the cutout, with zoom/pan,
 * per-stroke undo and a "removed areas" tint. Edits stay local until Apply.
 */
export function TouchUpEditor({ source, alpha, onApply, onCancel }: TouchUpEditorProps) {
  const W = source.width
  const H = source.height
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bufs = useRef<Buffers | null>(null)
  const dirty = useRef<Rect | null>(null)
  const raf = useRef(0)
  const gesture = useRef<Gesture>(null)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const view = useRef({ z: 1, x: 0, y: 0 })
  const hoverRef = useRef(false)

  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [tool, setTool] = useState<TouchUpTool>('erase')
  const [lastBrush, setLastBrush] = useState<TouchUpTool>('erase')
  const [size, setSize] = useState(() => clamp(Math.round(Math.max(W, H) / 40), 4, 200))
  const [hardness, setHardness] = useState(60)
  const [tolerance, setTolerance] = useState(DEFAULT_TOLERANCE)
  const [contiguous, setContiguous] = useState(true)
  const [showRemoved, setShowRemoved] = useState(false)
  const [zoomTarget, setZoomTarget] = useState(1) // 1 = fit
  const [hist, setHist] = useState({ undo: false, redo: false })
  const [hovering, setHovering] = useState(false)
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const [escArmed, setEscArmed] = useState(false)
  const showRemovedRef = useRef(showRemoved)

  const zoom = useSpring(1, spring)
  const panX = useSpring(0, spring)
  const panY = useSpring(0, spring)
  const fitMV = useMotionValue(0)
  const sizeMV = useMotionValue(size)
  const ox = useMotionValue(-1000) // pointer, stage px
  const oy = useMotionValue(-1000)
  const diameter = useTransform(() => Math.max(3, sizeMV.get() * fitMV.get() * zoom.get()))
  const outlineX = useTransform(() => ox.get() - diameter.get() / 2)
  const outlineY = useTransform(() => oy.get() - diameter.get() / 2)

  const isBrush = tool === 'erase' || tool === 'restore'
  const panMode = space || panning

  // ---------- buffers & painting ----------

  const flush = () => {
    raf.current = 0
    const b = bufs.current
    const r = dirty.current
    dirty.current = null
    if (!b?.ctx || !b.display || !r) return
    paintDisplay(b.display.data, b.src, b.alpha, b.w, r, showRemovedRef.current)
    b.ctx.putImageData(b.display, 0, 0, r.x, r.y, r.w, r.h)
  }
  const markDirty = (r: Rect | null) => {
    if (!r) return
    dirty.current = unionRect(dirty.current, r)
    if (!raf.current) raf.current = requestAnimationFrame(flush)
  }

  useLayoutEffect(() => {
    const ctx = canvasRef.current?.getContext('2d') ?? null
    bufs.current = {
      w: W,
      h: H,
      src: source.data,
      alpha: new Uint8ClampedArray(alpha), // never mutate the prop
      committed: new Uint8ClampedArray(alpha),
      stroke: new Stroke(W, H),
      history: new MaskHistory(W),
      ctx,
      display: ctx ? ctx.createImageData(W, H) : null,
    }
    gesture.current = null
    // oxlint-disable-next-line react/set-state-in-effect -- new image: history starts empty
    setHist({ undo: false, redo: false })
    dirty.current = { x: 0, y: 0, w: W, h: H }
    flush()
    return () => {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, alpha])

  useEffect(() => {
    showRemovedRef.current = showRemoved
    markDirty({ x: 0, y: 0, w: W, h: H })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRemoved])
  useEffect(() => sizeMV.set(size), [size, sizeMV])

  // ---------- view ----------

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(stageRef.current!)
    return () => ro.disconnect()
  }, [])

  const fit = fitScale(stage.w, stage.h, W, H, PAD)
  const bw = W * fit
  const bh = H * fit
  const actualZoom = fit ? 1 / fit : 1
  const minZoom = Math.min(1, actualZoom)
  const maxZoom = Math.max(8, actualZoom * 16)
  useLayoutEffect(() => fitMV.set(fit), [fit, fitMV])

  const bounds = (z: number) => ({ x: Math.max(0, (bw * z - stage.w) / 2 + PAD), y: Math.max(0, (bh * z - stage.h) / 2 + PAD) })
  const setView = (z: number, px: number, py: number, instant = false) => {
    const nz = clamp(z, minZoom, maxZoom)
    const b = bounds(nz)
    view.current = { z: nz, x: clamp(px, -b.x, b.x), y: clamp(py, -b.y, b.y) }
    setZoomTarget(nz)
    for (const [mv, v] of [[zoom, nz], [panX, view.current.x], [panY, view.current.y]] as const) {
      if (instant) mv.jump(v)
      else mv.set(v)
    }
  }
  /** Zoom keeping the point at (cx, cy), relative to the stage centre, fixed. */
  const zoomAt = (z: number, cx = 0, cy = 0) => {
    const nz = clamp(z, minZoom, maxZoom)
    const [px, py] = zoomPanAt(view.current.z, nz, view.current.x, view.current.y, cx, cy)
    setView(nz, px, py)
  }
  const fromCentre = (clientX: number, clientY: number): [number, number] => {
    const r = stageRef.current!.getBoundingClientRect()
    return [clientX - r.left - r.width / 2, clientY - r.top - r.height / 2]
  }

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- resets spring motion values for a new image
    setView(1, 0, 0, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  useEffect(() => {
    const el = stageRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // Trackpad pinch arrives as ctrl+wheel with small deltas.
      zoomAt(view.current.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), ...fromCentre(e.clientX, e.clientY))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  // ---------- editing ----------

  const toImage = (clientX: number, clientY: number) => screenToImage(clientX, clientY, canvasRef.current!.getBoundingClientRect(), W, H)

  const syncHistory = () => {
    const h = bufs.current!.history
    setHist({ undo: h.canUndo, redo: h.canRedo })
  }

  const commitStroke = () => {
    const b = bufs.current!
    const r = b.stroke.end()
    gesture.current = null
    if (!r) return
    b.history.push(r, readRect(b.committed, W, r))
    writeRect(b.committed, W, r, readRect(b.alpha, W, r))
    syncHistory()
    setEscArmed(false)
  }
  const cancelStroke = () => {
    const b = bufs.current!
    markDirty(b.stroke.cancel(b.alpha, b.committed))
    gesture.current = null
  }

  const paintTo = (x: number, y: number, pressure: number, force = false) => {
    const g = gesture.current
    if (g?.kind !== 'stroke') return
    // Capsules are continuous, so skipping tiny moves loses nothing and bounds big-brush cost per event.
    if (!force && Math.hypot(x - g.x, y - g.y) < Math.max(1, size * 0.075)) return
    const b = bufs.current!
    markDirty(b.stroke.segment(b.alpha, b.committed, g.x, g.y, x, y, size / 2, hardness / 100, tool === 'restore' ? 'restore' : 'erase', pressure))
    g.x = x
    g.y = y
  }

  const runWand = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const b = bufs.current!
    const value = tool === 'wand-erase' ? 0 : 255
    const sel = magicWand(source, x, y, { tolerance, contiguous })
    const r = selectionRect(sel, b.alpha, W, H, value)
    if (!r) return
    b.history.push(r, readRect(b.alpha, W, r))
    fillSelection(b.alpha, sel, W, r, value)
    fillSelection(b.committed, sel, W, r, value)
    markDirty(r)
    syncHistory()
    setEscArmed(false)
  }

  const undo = () => {
    const b = bufs.current
    if (!b || gesture.current?.kind === 'stroke') return
    markDirty(b.history.undo(b.alpha, b.committed))
    syncHistory()
  }
  const redo = () => {
    const b = bufs.current
    if (!b || gesture.current?.kind === 'stroke') return
    markDirty(b.history.redo(b.alpha, b.committed))
    syncHistory()
  }

  const chooseTool = (t: TouchUpTool) => {
    setTool(t)
    if (t === 'erase' || t === 'restore') setLastBrush(t)
  }

  // ---------- pointer ----------

  const pinchState = () => {
    const [a, b] = [...touches.current.values()]
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, c: fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2) }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    stageRef.current!.focus({ preventScroll: true })
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.current.size === 2) {
        if (gesture.current?.kind === 'stroke') cancelStroke() // first finger was the start of a pinch
        const { d, c } = pinchState()
        gesture.current = { kind: 'pinch', d0: d, cx: c[0], cy: c[1], z0: view.current.z, px: view.current.x, py: view.current.y }
        return
      }
      if (touches.current.size > 2 || gesture.current) return
    }
    if (gesture.current) return
    if (e.button === 1 || (e.button === 0 && space)) {
      e.preventDefault() // no middle-click autoscroll
      e.currentTarget.setPointerCapture(e.pointerId)
      gesture.current = { kind: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY, px: view.current.x, py: view.current.y }
      setPanning(true)
      return
    }
    if (e.button !== 0) return
    const [x, y] = toImage(e.clientX, e.clientY)
    if (!isBrush) return runWand(x, y)
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = { kind: 'stroke', id: e.pointerId, x, y }
    paintTo(x, y, e.pointerType === 'pen' ? e.pressure || 1 : 1, true)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sr = stageRef.current!.getBoundingClientRect()
    ox.set(e.clientX - sr.left)
    oy.set(e.clientY - sr.top)
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pinch') {
      if (!touches.current.has(e.pointerId)) return
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const { d, c } = pinchState()
      const z = clamp((g.z0 * d) / g.d0, minZoom, maxZoom)
      const k = z / g.z0
      view.current = { z, x: c[0] - (g.cx - g.px) * k, y: c[1] - (g.cy - g.py) * k }
      zoom.jump(z)
      panX.jump(view.current.x)
      panY.jump(view.current.y)
      return
    }
    if (g.id !== e.pointerId) return
    if (g.kind === 'pan') {
      const b = bounds(view.current.z)
      const soft = (v: number, lim: number, dim: number) => (Math.abs(v) <= lim ? v : Math.sign(v) * (lim + rubber(Math.abs(v) - lim, dim)))
      view.current.x = soft(g.px + e.clientX - g.x, b.x, stage.w)
      view.current.y = soft(g.py + e.clientY - g.y, b.y, stage.h)
      panX.jump(view.current.x) // 1:1 with the pointer
      panY.jump(view.current.y)
      return
    }
    // Coalesced events keep fast pen/mouse strokes smooth between frames.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const [x, y] = toImage(ev.clientX, ev.clientY)
      paintTo(x, y, ev.pointerType === 'pen' ? ev.pressure || 1 : 1)
    }
  }

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pinch') {
      if (touches.current.size < 2) {
        gesture.current = null
        setView(view.current.z, view.current.x, view.current.y)
      }
      return
    }
    if (g.id !== e.pointerId) return
    if (g.kind === 'pan') {
      gesture.current = null
      setPanning(false)
      setView(view.current.z, view.current.x, view.current.y) // spring back inside bounds
    } else if (e.type === 'pointercancel') cancelStroke()
    else {
      paintTo(...toImage(e.clientX, e.clientY), e.pointerType === 'pen' ? e.pressure || 1 : 1, true)
      commitStroke()
    }
  }

  // ---------- keyboard ----------

  useEffect(() => {
    if (!escArmed) return
    const t = setTimeout(() => setEscArmed(false), 2500)
    return () => clearTimeout(t)
  }, [escArmed])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (stageRef.current?.closest('[hidden]')) return // another tool's tab is in front
      // Leave keys to text fields and to modal dialogs (e.g. Esc closing About) open above the editor.
      if (isTextField(e.target) || (e.target instanceof Element && e.target.closest('dialog'))) return
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && (k === 'z' || k === 'y')) {
        e.preventDefault()
        if (k === 'y' || e.shiftKey) redo()
        else undo()
        return
      }
      if (mod || e.altKey) return
      if (e.key === ' ') {
        // Only steal Space when the stage is in play, so focused buttons still activate.
        if (!hoverRef.current && document.activeElement !== stageRef.current) return
        e.preventDefault()
        if (!e.repeat) setSpace(true)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        if (gesture.current?.kind === 'stroke') cancelStroke()
        else if (bufs.current?.history.canUndo && !escArmed) setEscArmed(true)
        else onCancel()
        return
      }
      const step = (v: number, up: boolean) => (up ? Math.max(v + 1, Math.round(v * 1.15)) : Math.min(v - 1, Math.round(v / 1.15)))
      const actions: Record<string, () => void> = {
        e: () => chooseTool('erase'),
        r: () => chooseTool('restore'),
        w: () => chooseTool(e.shiftKey ? 'wand-restore' : 'wand-erase'),
        b: () => chooseTool(lastBrush),
        x: () => chooseTool(SWAP[tool]),
        '[': () => setSize((s) => clamp(step(s, false), 1, MAX_BRUSH)),
        ']': () => setSize((s) => clamp(step(s, true), 1, MAX_BRUSH)),
        '{': () => setHardness((h) => clamp(h - 10, 0, 100)),
        '}': () => setHardness((h) => clamp(h + 10, 0, 100)),
        '+': () => zoomAt(view.current.z * 1.5),
        '=': () => zoomAt(view.current.z * 1.5),
        '-': () => zoomAt(view.current.z / 1.5),
        '0': () => setView(1, 0, 0),
        '1': () => zoomAt(actualZoom),
      }
      const act = actions[e.key] ?? actions[k]
      if (!act || (e.repeat && !'[]{}+=-'.includes(e.key))) return
      e.preventDefault()
      act()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') setSpace(false)
    }
    const blur = () => setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  })

  // ---------- render ----------

  const zoomPct = Math.round(zoomTarget * fit * 100)
  const pixelated = zoomTarget * fit > 1

  return (
    <div className="@container flex h-full w-full min-h-0 flex-col bg-ink-900" data-testid="touch-up-editor">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-ink-700 px-2 py-1.5">
        <div className="seg shrink-0" role="group" aria-label="Touch-up tool">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              aria-pressed={tool === t.id}
              aria-label={t.label}
              aria-keyshortcuts={t.key}
              title={`${t.label} (${t.key})`}
              onClick={() => chooseTool(t.id)}
              data-testid={`touch-up-tool-${t.id}`}
            >
              {t.icon}
              <span className="hidden @4xl:inline">{t.label}</span>
            </button>
          ))}
        </div>
        <span className="h-4 w-px shrink-0 bg-ink-700" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={isBrush ? 'brush' : 'wand'}
            className="flex shrink-0 items-center gap-4"
            initial={{ opacity: 0, y: -3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 3 }}
            transition={springFast}
          >
            {isBrush ? (
              <>
                <Slider label="Size" title="Brush size ([ and ])" value={size} min={1} max={MAX_BRUSH} onChange={setSize} unit="px" />
                <Slider label="Hardness" title="Brush hardness (Shift+[ and Shift+])" value={hardness} min={0} max={100} onChange={setHardness} unit="%" />
              </>
            ) : (
              <>
                <Slider label="Tolerance" title="How different a colour may be and still be selected" value={tolerance} min={0} max={100} onChange={setTolerance} />
                <label className="flex items-center gap-1.5 text-[12px] text-ink-300" title="Only select pixels connected to the clicked one">
                  <input type="checkbox" className="accent-accent-500" checked={contiguous} onChange={(e) => setContiguous(e.target.checked)} />
                  Contiguous
                </label>
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <button
          type="button"
          className={`btn btn-ghost ml-auto h-7 shrink-0 px-2 text-[11.5px] ${showRemoved ? 'text-accent-400' : ''}`}
          aria-pressed={showRemoved}
          title="Tint removed pixels red so leftovers stand out"
          onClick={() => setShowRemoved((v) => !v)}
          data-testid="touch-up-show-removed"
        >
          {showRemoved ? <Eye size={13} /> : <EyeOff size={13} />}
          <span className="hidden @xl:inline">Show removed areas</span>
        </button>
      </div>

      <div
        ref={stageRef}
        role="application"
        aria-label={STAGE_LABEL}
        tabIndex={0}
        className="stage relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2"
        style={{ cursor: panMode ? (panning ? 'grabbing' : 'grab') : 'none' }}
        data-cursor={panMode ? 'pan' : 'hidden'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onPointerEnter={() => {
          hoverRef.current = true
          setHovering(true)
        }}
        onPointerLeave={() => {
          hoverRef.current = false
          setHovering(false)
        }}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="touch-up-stage"
      >
        <motion.div
          className="checker absolute top-1/2 left-1/2 shadow-[0_30px_80px_-30px_#000]"
          style={{ width: bw, height: bh, marginLeft: -bw / 2, marginTop: -bh / 2, x: panX, y: panY, scale: zoom, transformOrigin: '50% 50%', opacity: fit ? 1 : 0 }}
        >
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="pointer-events-none absolute inset-0 h-full w-full"
            style={{ imageRendering: pixelated ? 'pixelated' : 'auto' }}
            aria-hidden
          />
        </motion.div>

        {hovering && !panMode && isBrush && (
          <motion.div
            aria-hidden
            className="pointer-events-none absolute top-0 left-0 z-10 rounded-full border border-white/90 shadow-[0_0_0_1px_rgb(0_0_0/0.55),inset_0_0_0_1px_rgb(0_0_0/0.35)]"
            style={{ x: outlineX, y: outlineY, width: diameter, height: diameter }}
          />
        )}
        {hovering && !panMode && !isBrush && (
          <motion.div aria-hidden className="pointer-events-none absolute top-0 left-0 z-10 -mt-2 -ml-2 h-4 w-4" style={{ x: ox, y: oy }}>
            <span className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
            <span className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
          </motion.div>
        )}

        <AnimatePresence>
          {escArmed && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={springFast}
              className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-(--radius) border border-ink-600 bg-ink-850/95 px-2.5 py-1 text-[12px] text-ink-100 shadow-[0_8px_24px_-8px_#000] backdrop-blur-sm"
            >
              Press Esc again to discard your edits
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-t border-ink-700 bg-ink-900 px-2">
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Undo" title="Undo (Ctrl+Z)" aria-keyshortcuts="Control+Z" onClick={undo} disabled={!hist.undo}>
          <Undo2 size={14} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z Control+Y" onClick={redo} disabled={!hist.redo}>
          <Redo2 size={14} />
        </button>
        <span className="mx-1 h-4 w-px bg-ink-700" />
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAt(view.current.z / 1.5)} disabled={zoomTarget <= minZoom + 1e-3}>
          <Minus size={14} />
        </button>
        <span className="w-12 text-center font-mono text-[11px] text-ink-300 tabular-nums" aria-live="polite" data-testid="touch-up-zoom">
          {zoomPct}%
        </span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAt(view.current.z * 1.5)} disabled={zoomTarget >= maxZoom - 1e-3}>
          <Plus size={14} />
        </button>
        <button type="button" className="btn btn-ghost h-7 px-2 text-[11.5px]" onClick={() => setView(1, 0, 0)} aria-label="Fit to view" title="Fit (0)">
          <Maximize size={13} /> Fit
        </button>
        <button type="button" className="btn btn-ghost h-7 px-2 font-mono text-[11px]" onClick={() => zoomAt(actualZoom)} aria-label="Actual pixels" title="Actual pixels (1)">
          1:1
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          <button type="button" className="btn btn-ghost h-7 px-2.5" onClick={onCancel} title="Cancel (Esc)" data-testid="touch-up-cancel">
            Cancel
          </button>
          <button type="button" className="btn btn-primary h-7 px-3" onClick={() => bufs.current && onApply(bufs.current.alpha.slice())} data-testid="touch-up-apply">
            <Check size={14} /> Apply
          </button>
        </div>
      </div>
    </div>
  )
}

function Slider({ label, title, value, min, max, onChange, unit = '' }: { label: string; title: string; value: number; min: number; max: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <label className="flex items-center gap-2" title={title}>
      <span className="label">{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-20 accent-accent-500 @3xl:w-28" aria-valuetext={`${value}${unit}`} />
      <span className="w-10 font-mono text-[11px] text-ink-100 tabular-nums">
        {value}
        {unit}
      </span>
    </label>
  )
}
