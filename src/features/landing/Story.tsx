import { useRef } from 'react'
import { motion, useMotionTemplate, useMotionValue, useReducedMotion, useScroll, useTransform } from 'motion/react'
import type { MotionValue } from 'motion/react'
import { Brush, Eraser, Undo2, WandSparkles } from 'lucide-react'
import { CompareStage } from './HeroVisual'

const steps = [
  {
    n: '01',
    title: 'Remove the background',
    body: 'Drop in a photo and BiRefNet separates the subject from everything behind it, down to soft edges. For plain studio backdrops, instant mode does it by colour with no model at all.',
  },
  {
    n: '02',
    title: 'Touch up the edges',
    body: 'Brush back what the model missed or erase what it kept. A magic wand grabs whole regions by colour, and every stroke can be undone.',
  },
  {
    n: '03',
    title: 'Upscale it 2×, 3× or 4×',
    body: 'Send the cutout straight to the ESRGAN upscaler. It runs on WebGL and keeps the transparency, so the result drops onto any design.',
  },
]

// The brush path over the vase's floor shadow, in the 480×360 image space.
const BRUSH = 'M168 322 C 205 309, 228 334, 258 320 S 310 309, 336 323'

function Media({ p, still }: { p: MotionValue<number>; still?: boolean }) {
  // Step 1: scroll drives the wipe from photo to cutout.
  const split = useTransform(p, [0.04, 0.26], [0, 100], { clamp: true })
  // Step 2: the brush travels along its path and the shadow it paints over disappears.
  const brush = useTransform(p, [0.4, 0.58], [0, 1], { clamp: true })
  const path = useRef<SVGPathElement>(null)
  const point = (v: number) => {
    const el = path.current
    return el ? el.getPointAtLength(v * el.getTotalLength()) : { x: 150, y: 320 }
  }
  const cx = useTransform(brush, (v) => point(v).x)
  const cy = useTransform(brush, (v) => point(v).y)
  const shadow = useTransform(brush, [0.15, 1], [1, 0])
  // a round cap draws a dot even at length 0, so the stroke only appears once it starts
  const started = useTransform(brush, [0, 0.01], [0, 1])
  // Step 3: pixelated source sharpens from the top down while the scale readout steps up.
  const sharpen = useTransform(p, [0.72, 0.94], [100, 0], { clamp: true })
  const sharpClip = useMotionTemplate`inset(0 0 ${sharpen}% 0)`
  const scan = useMotionTemplate`${useTransform(sharpen, (v) => 100 - v)}%`

  const show1 = useTransform(p, [0.3, 0.36], [1, 0])
  const show2 = useTransform(p, [0.3, 0.36, 0.64, 0.7], [0, 1, 1, 0])
  const show3 = useTransform(p, [0.64, 0.7], [0, 1])
  const tools = useTransform(p, [0.3, 0.36, 0.64, 0.7], [0, 1, 1, 0])
  const tools3 = useTransform(sharpen, [0, 4, 96, 100], [0, 1, 1, 0])
  const scales = useTransform(p, [0.7, 0.76, 0.82, 0.88, 0.94], [0, 1, 2, 3, 3])

  return (
    <div className="lp-window">
      <div className="lp-window-bar" aria-hidden>
        <i />
        <i />
        <i />
        <motion.div className="ml-auto flex items-center gap-1 text-ink-300" style={{ opacity: still ? 0 : tools }}>
          {[Eraser, Brush, WandSparkles, Undo2].map((Icon, i) => (
            <span
              key={i}
              className={`grid h-6 w-7 place-items-center rounded-md ${i === 0 ? 'bg-accent-500/20 text-accent-400' : ''}`}
            >
              <Icon size={14} />
            </span>
          ))}
        </motion.div>
      </div>
      <div className="relative">
        <motion.div style={{ opacity: show1 }}>
          <CompareStage split={split} />
        </motion.div>

        <motion.div className="absolute inset-0" style={{ opacity: show2 }}>
          <div className="lp-checker absolute inset-0" />
          <img src="/landing/vase-clean.webp" alt="" width={480} height={360} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full" />
          <motion.img
            src="/landing/vase-cutout.webp"
            alt=""
            width={480}
            height={360}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full"
            style={{ opacity: shadow }}
          />
          <svg viewBox="0 0 480 360" className="absolute inset-0 h-full w-full" aria-hidden>
            <motion.path
              ref={path}
              d={BRUSH}
              fill="none"
              stroke="#5e8fdc"
              strokeOpacity={0.4}
              strokeWidth={20}
              strokeLinecap="round"
              style={{ pathLength: brush, opacity: started }}
            />
            <motion.circle r={17} cx={cx} cy={cy} fill="none" stroke="#fff" strokeWidth={2.5} style={{ opacity: tools }} />
          </svg>
        </motion.div>

        <motion.div className="absolute inset-0" style={{ opacity: show3 }}>
          <div className="lp-checker absolute inset-0" />
          <img
            src="/landing/vase-cutout-tiny.webp"
            alt=""
            width={480}
            height={360}
            loading="lazy"
            decoding="async"
            className="lp-pixelated absolute inset-0 h-full w-full"
          />
          <motion.img
            src="/landing/vase-cutout.webp"
            alt=""
            width={480}
            height={360}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full"
            style={{ clipPath: sharpClip }}
          />
          <motion.div
            aria-hidden
            className="absolute inset-x-0 h-0.5 -mt-px bg-accent-400 shadow-[0_0_18px_2px_rgba(141,178,238,0.8)]"
            style={{ top: scan, opacity: tools3 }}
          />
          <ScaleReadout index={scales} />
        </motion.div>
      </div>
    </div>
  )
}

function ScaleReadout({ index }: { index: MotionValue<number> }) {
  const x = useTransform(index, (v) => `${Math.round(v) * 100}%`)
  return (
    <div className="absolute bottom-4 right-4 flex rounded-full bg-black/55 p-1 font-mono text-[12px] backdrop-blur-md" aria-hidden>
      <motion.span className="absolute inset-y-1 left-1 w-11 rounded-full bg-accent-500" style={{ x }} />
      {['1×', '2×', '3×', '4×'].map((s) => (
        <span key={s} className="relative z-10 grid h-7 w-11 place-items-center text-ink-100 mix-blend-difference">
          {s}
        </span>
      ))}
    </div>
  )
}

// Scroll-linked transforms may run on the compositor (ScrollTimeline), which needs offsets in [0, 1].
const edges = (a: number, b: number, before: number, after: number) =>
  [Math.max(0, a - before), Math.max(0.001, a + after), Math.min(0.998, b - before), Math.min(1, b + after)]

function Step({ i, p, active }: { i: number; p: MotionValue<number>; active?: boolean }) {
  const a = i / 3
  const b = (i + 1) / 3
  const opacity = useTransform(p, edges(a, b, 0.04, 0.02), [i === 0 ? 1 : 0.32, 1, 1, i === 2 ? 1 : 0.32])
  const fill = useTransform(p, [a, b], [0, 1], { clamp: true })
  const s = steps[i]
  return (
    <motion.li className="relative pl-7" style={{ opacity: active ? 1 : opacity }}>
      <span className="lp-rail" aria-hidden>
        <motion.span style={{ scaleY: active ? 1 : fill }} />
      </span>
      <span className="font-mono text-[12px] tracking-[0.12em] text-accent-400">{s.n}</span>
      <h3 className="mt-2 font-display text-[clamp(24px,2.4vw,32px)] leading-tight tracking-[-0.015em]">{s.title}</h3>
      <p className="mt-3 max-w-[44ch] text-ink-300">{s.body}</p>
    </motion.li>
  )
}

/** Mobile: only the active step's text, cross-faded in place under the media. */
function MobileStep({ i, p }: { i: number; p: MotionValue<number> }) {
  const a = i / 3
  const b = (i + 1) / 3
  const opacity = useTransform(p, edges(a, b, 0.03, 0.02), [i === 0 ? 1 : 0, 1, 1, i === 2 ? 1 : 0])
  const s = steps[i]
  return (
    <motion.div className="absolute inset-x-0 top-0" style={{ opacity }}>
      <span className="font-mono text-[12px] tracking-[0.12em] text-accent-400">
        {s.n} / 03
      </span>
      <h3 className="mt-2 font-display text-[26px] leading-tight tracking-[-0.015em]">{s.title}</h3>
      <p className="mt-2 text-[15px] text-ink-300">{s.body}</p>
    </motion.div>
  )
}

export default function Story() {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  const done = useMotionValue(1)

  if (reduce) {
    // Static: every step with its finished state, no scroll-linked motion.
    return (
      <section id="how" aria-labelledby="how-h" className="py-24 md:py-32">
        <div className="lp-wrap">
          <Heading />
          <div className="mt-14 grid items-center gap-10 md:grid-cols-2 md:gap-16">
            <Media p={done} still />
            <ol className="space-y-10">
              {steps.map((_, i) => (
                <Step key={i} i={i} p={done} active />
              ))}
            </ol>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section id="how" aria-labelledby="how-h" className="scroll-mt-16 pt-24 md:pt-32">
      <div className="lp-wrap">
        <Heading />
      </div>
      <div ref={ref} className="relative h-[300vh]">
      <div className="sticky top-0 flex h-svh flex-col justify-center overflow-hidden pt-16">
        <div className="lp-wrap">
          <div className="grid items-center gap-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-16">
            <ol className="hidden space-y-10 md:block">
              {steps.map((_, i) => (
                <Step key={i} i={i} p={scrollYProgress} />
              ))}
            </ol>
            <div className="md:order-last">
              <Media p={scrollYProgress} />
            </div>
            <div className="relative h-[168px] md:hidden">
              {steps.map((_, i) => (
                <MobileStep key={i} i={i} p={scrollYProgress} />
              ))}
            </div>
          </div>
        </div>
      </div>
      </div>
    </section>
  )
}

function Heading() {
  return (
    <div className="max-w-3xl">
      <p className="lp-eyebrow">How it works</p>
      <h2 id="how-h" className="lp-h2 mt-4">
        Three steps from photo to a clean, sharp cutout.
      </h2>
    </div>
  )
}
