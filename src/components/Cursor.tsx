import { useEffect, useState } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { MoveHorizontal, Move } from 'lucide-react'

type Mode = 'idle' | 'hover' | 'compare' | 'pan' | 'hidden'

const INTERACTIVE = 'button:not(:disabled), a, [role="slider"], [role="tab"], label, input:not([type="range"]), summary'
const SIZE: Record<Mode, number> = { idle: 22, hover: 38, compare: 46, pan: 46, hidden: 22 }

/**
 * Soft ring that springs after the (still visible) native cursor. It grows over interactive
 * targets and shows the drag affordance over the image canvas (set via data-cursor).
 * Mouse/trackpad only; skipped for touch and reduced-motion users.
 */
export function Cursor() {
  const reduce = useReducedMotion()
  const [enabled, setEnabled] = useState(false)
  const [mode, setMode] = useState<Mode>('hidden')
  const [down, setDown] = useState(false)
  const rawX = useMotionValue(-100)
  const rawY = useMotionValue(-100)
  const x = useSpring(rawX, { bounce: 0, visualDuration: 0.16 })
  const y = useSpring(rawY, { bounce: 0, visualDuration: 0.16 })

  useEffect(() => {
    const mq = matchMedia('(hover: hover) and (pointer: fine)')
    const update = () => setEnabled(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!enabled || reduce) return
    let first = true
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      rawX.set(e.clientX)
      rawY.set(e.clientY)
      if (first) {
        // Appear in place instead of flying in from the corner.
        x.jump(e.clientX)
        y.jump(e.clientY)
        first = false
      }
      const t = e.target as Element | null
      const zone = t?.closest<HTMLElement>('[data-cursor]')?.dataset.cursor as Mode | undefined
      setMode(t?.closest(INTERACTIVE) ? 'hover' : (zone ?? 'idle'))
    }
    const leave = () => {
      setMode('hidden')
      first = true
    }
    // Zooming changes the canvas mode (compare ↔ pan) without a pointer move; re-check after render.
    const wheel = (e: WheelEvent) =>
      setTimeout(() => {
        const t = document.elementFromPoint(e.clientX, e.clientY)
        const zone = t?.closest<HTMLElement>('[data-cursor]')?.dataset.cursor as Mode | undefined
        if (zone) setMode(zone)
      }, 60)
    const press = () => setDown(true)
    const release = () => setDown(false)
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerdown', press)
    window.addEventListener('wheel', wheel, { passive: true })
    window.addEventListener('pointerup', release)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', press)
      window.removeEventListener('wheel', wheel)
      window.removeEventListener('pointerup', release)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [enabled, reduce, rawX, rawY, x, y])

  if (!enabled || reduce) return null
  const size = SIZE[mode]
  const tool = mode === 'compare' || mode === 'pan'

  return (
    <motion.div
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-[100] flex items-center justify-center rounded-full"
      style={{ x, y, translateX: '-50%', translateY: '-50%' }}
      animate={{
        width: size,
        height: size,
        opacity: mode === 'hidden' ? 0 : 1,
        scale: down ? 0.86 : 1,
        backgroundColor: mode === 'hover' ? 'rgba(94,143,220,0.12)' : tool ? 'rgba(18,18,18,0.72)' : 'rgba(231,228,221,0)',
        borderColor: mode === 'hover' ? 'rgba(141,178,238,0.85)' : tool ? 'rgba(231,228,221,0.55)' : 'rgba(231,228,221,0.35)',
      }}
      transition={{ type: 'spring', bounce: 0, visualDuration: 0.22 }}
      initial={false}
    >
      <span className="absolute inset-0 rounded-full border" style={{ borderColor: 'inherit' }} />
      {tool && (
        <motion.span initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', bounce: 0, visualDuration: 0.2 }} className="text-ink-100">
          {mode === 'compare' ? <MoveHorizontal size={16} strokeWidth={1.75} /> : <Move size={15} strokeWidth={1.75} />}
        </motion.span>
      )}
    </motion.div>
  )
}
