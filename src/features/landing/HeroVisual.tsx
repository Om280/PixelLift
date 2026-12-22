import { useEffect, useRef } from 'react'
import { animate, motion, useMotionTemplate, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react'
import type { MotionValue } from 'motion/react'
import { ChevronsLeftRight } from 'lucide-react'
import { spring } from '../../components/motion'

/**
 * Before/after stage: the cutout sits on a checkerboard, the original photo is clipped away
 * from the left. A beam sweeps in once on load, then the edge is draggable (and keyboard-operable).
 * Illustration of the result, not a live model run.
 */
export function CompareStage({ split, eager = false }: { split: MotionValue<number>; eager?: boolean }) {
  const clip = useMotionTemplate`inset(0 0 0 ${split}%)`
  const left = useMotionTemplate`${split}%`
  return (
    <div className="relative aspect-[4/3] w-full select-none">
      <div className="lp-checker absolute inset-0" />
      <img
        src="/landing/vase-cutout.webp"
        alt=""
        width={480}
        height={360}
        className="absolute inset-0 h-full w-full"
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
      <motion.img
        src="/landing/vase.webp"
        alt=""
        width={480}
        height={360}
        className="absolute inset-0 h-full w-full"
        style={{ clipPath: clip }}
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding="async"
      />
      <motion.div className="lp-beam" style={{ left }} />
    </div>
  )
}

export default function HeroVisual() {
  const reduce = useReducedMotion()
  const split = useMotionValue(reduce ? 52 : 0)
  const stage = useRef<HTMLDivElement>(null)
  const touched = useRef(false)
  const handleLeft = useMotionTemplate`${split}%`
  const handle = useRef<HTMLDivElement>(null)
  useMotionValueEvent(split, 'change', (v) => handle.current?.setAttribute('aria-valuenow', String(Math.round(v))))

  useEffect(() => {
    if (reduce) return
    // One sweep on load: reveal the whole cutout, then settle on a split view.
    const run = async () => {
      await animate(split, 100, { duration: 1.7, delay: 0.7, ease: [0.65, 0, 0.35, 1] })
      if (!touched.current) await animate(split, 52, { ...spring, visualDuration: 0.9 })
    }
    void run()
  }, [reduce, split])

  const setFrom = (clientX: number) => {
    const r = stage.current!.getBoundingClientRect()
    split.set(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)))
  }

  return (
    <div className="lp-window">
      <div className="lp-window-bar" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <div
        ref={stage}
        className="relative cursor-ew-resize"
        style={{ touchAction: 'pan-y' }}
        onPointerDown={(e) => {
          touched.current = true
          split.stop()
          e.currentTarget.setPointerCapture(e.pointerId)
          setFrom(e.clientX)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setFrom(e.clientX)
        }}
      >
        <CompareStage split={split} eager />
        <motion.div
          ref={handle}
          className="lp-handle"
          style={{ left: handleLeft }}
          role="slider"
          tabIndex={0}
          aria-label="Compare original and cutout"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={reduce ? 52 : 0}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 4
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              touched.current = true
              const to = Math.min(100, Math.max(0, split.get() + (e.key === 'ArrowLeft' ? -step : step)))
              animate(split, to, spring)
            }
          }}
        >
          <ChevronsLeftRight size={18} strokeWidth={2.2} aria-hidden />
        </motion.div>
      </div>
    </div>
  )
}
