import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  MotionConfig,
  animate,
  motion,
  useInView,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import {
  ArrowRight,
  Blend,
  Brush,
  Cpu,
  FileImage,
  Layers,
  LockKeyhole,
  Plus,
  SlidersHorizontal,
  Zap,
} from 'lucide-react'
import HeroVisual from './HeroVisual'
import Story from './Story'
import './landing.css'

const REPO = 'https://github.com/Om280/PixelLift'
const ease = [0.2, 0.9, 0.25, 1] as const

function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden>
      <rect x="1" y="1" width="16" height="16" rx="2" fill="none" stroke="#5b5a55" />
      <rect x="5" y="5" width="8" height="8" fill="#5e8fdc" />
      <path d="M13 5v8H5" fill="none" stroke="#e7e4dd" strokeWidth="1.2" />
    </svg>
  )
}

function Github({ size = 16 }: { size?: number; 'aria-hidden'?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

function Nav() {
  const { scrollY } = useScroll()
  const [scrolled, setScrolled] = useState(false)
  useMotionValueEvent(scrollY, 'change', (y) => setScrolled(y > 12))
  return (
    <header className="lp-nav fixed inset-x-0 top-0 z-50" data-scrolled={scrolled}>
      <nav aria-label="Main" className="lp-wrap flex h-16 items-center gap-2">
        <a href="/" className="mr-auto flex items-center gap-2.5 rounded-full font-display text-[19px] tracking-[-0.01em]">
          <Mark />
          PixelLift
        </a>
        <div className="hidden items-center md:flex">
          <a className="lp-navlink" href="#how">
            How it works
          </a>
          <a className="lp-navlink" href="#features">
            Features
          </a>
          <a className="lp-navlink" href="#faq">
            FAQ
          </a>
          <a className="lp-navlink flex items-center gap-1.5" href={REPO} target="_blank" rel="noreferrer">
            <Github size={15} aria-hidden />
            GitHub
          </a>
        </div>
        <a href="/app" className="lp-btn lp-btn-primary lp-btn-sm ml-2">
          Open the app
        </a>
      </nav>
    </header>
  )
}

/** Hero copy enters once: words rise out of a soft blur, staggered by line. */
function Rise({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 24, filter: 'blur(8px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.9, delay, ease }}
    >
      {children}
    </motion.div>
  )
}

function Hero() {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const y = useTransform(scrollYProgress, [0, 1], [0, 120])
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.92])
  const glow = useTransform(scrollYProgress, [0, 0.8], [1, 0])

  return (
    <section ref={ref} aria-labelledby="hero-h" className="relative isolate pt-28 md:pt-36">
      <motion.div aria-hidden className="absolute inset-0 -z-10" style={{ opacity: reduce ? 1 : glow }}>
        <div className="lp-aurora" />
        <div className="lp-grid" />
      </motion.div>

      <div className="lp-wrap flex flex-col items-center text-center">
        <Rise>
          <span className="lp-chip">
            <span className="lp-dot" aria-hidden />
            Runs on your device. Nothing is uploaded.
          </span>
        </Rise>
        <h1 id="hero-h" className="lp-display mt-7 text-[clamp(42px,7vw,100px)]">
          <Rise delay={0.08}>Remove backgrounds.</Rise>
          <Rise delay={0.18}>
            <span className="lp-shine">Upscale in your browser.</span>
          </Rise>
        </h1>
        <Rise delay={0.3} className="lp-lede mt-7 max-w-[60ch]">
          PixelLift cuts out subjects, blends them into new scenes and enlarges images 2× to 4× with AI, all on your own
          device. No uploads, no account, no API key.
        </Rise>
        <Rise delay={0.4} className="mt-9 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <a href="/app" className="lp-btn lp-btn-primary">
            Remove a background
            <ArrowRight size={17} className="lp-arrow" aria-hidden />
          </a>
          <a href="/app?tool=upscale" className="lp-btn lp-btn-quiet">
            Upscale an image
          </a>
        </Rise>
      </div>

      <div className="lp-wrap mt-16 md:mt-20">
        <motion.div
          className="mx-auto max-w-[920px]"
          style={reduce ? undefined : { y, scale }}
          initial={{ opacity: 0, y: 60, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 1.1, delay: 0.45, ease }}
        >
          <HeroVisual />
        </motion.div>
      </div>
    </section>
  )
}

const shots = [
  {
    id: 'remove',
    label: 'Background remover',
    alt: 'PixelLift background remover: a vase photo split down the middle, original on the left and transparent cutout on the right, with processor, backdrop and export controls in a side panel.',
  },
  {
    id: 'edit',
    label: 'Edit',
    alt: 'PixelLift Edit tool: the vase cutout placed in a sunset scene and lit from the side of the sun, with its shadow on the floor, a draggable light, and relighting controls in a side panel.',
  },
  {
    id: 'upscale',
    label: 'Image upscaler',
    alt: 'PixelLift image upscaler: the vase cutout enlarged 2× from 480 × 360 to 960 × 720 with transparency preserved, and scale and export options in a side panel.',
  },
]

function Studio() {
  const reduce = useReducedMotion()
  const [tab, setTab] = useState('remove')
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] })
  const smooth = useSpring(scrollYProgress, { stiffness: 120, damping: 30, mass: 0.4 })
  const rotateX = useTransform(smooth, [0, 1], [26, 0])
  const scale = useTransform(smooth, [0, 1], [0.86, 1])
  const y = useTransform(smooth, [0, 1], [80, 0])
  const shade = useTransform(smooth, [0, 1], [0.5, 0])

  return (
    <section aria-labelledby="studio-h" className="relative py-24 md:py-32">
      <div className="lp-wrap">
        <div className="mx-auto max-w-3xl text-center">
          <p className="lp-eyebrow">The studio</p>
          <h2 id="studio-h" className="lp-h2 mt-4">
            A full editor in a browser tab.
          </h2>
          <p className="lp-lede mx-auto mt-6 max-w-[56ch]">
            Compare before and after with a split view, place the cutout in a new scene, then send it to the
            upscaler in one click. These are real screenshots of the app.
          </p>
        </div>
        <div className="mt-12 flex justify-center">
          <div className="lp-seg" role="group" aria-label="Screenshot">
            {shots.map((shot) => (
              <button key={shot.id} type="button" aria-pressed={tab === shot.id} onClick={() => setTab(shot.id)}>
                {shot.label}
              </button>
            ))}
          </div>
        </div>
        <div ref={ref} className="mt-10 [perspective:1800px] md:mt-12">
          <motion.div
            className="lp-window mx-auto max-w-[1100px] origin-top"
            style={reduce ? undefined : { rotateX, scale, y }}
          >
            {shots.map((shot) => (
              <img
                key={shot.id}
                src={`/landing/${shot.id}-1440.webp`}
                srcSet={`/landing/${shot.id}-800.webp 800w, /landing/${shot.id}-1440.webp 1440w`}
                sizes="(min-width: 1200px) 1100px, 92vw"
                width={1440}
                height={900}
                loading="lazy"
                decoding="async"
                alt={shot.alt}
                aria-hidden={shot.id !== tab}
                className={`block h-auto w-full transition-opacity duration-500 ${shot.id === 'remove' ? '' : 'absolute inset-0'} ${shot.id === tab ? 'opacity-100' : 'opacity-0'}`}
              />
            ))}
            {!reduce && <motion.div aria-hidden className="absolute inset-0 bg-black" style={{ opacity: shade }} />}
          </motion.div>
        </div>
      </div>
    </section>
  )
}

function Count({ to, decimals = 0 }: { to: number; decimals?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '-15% 0px' })
  const reduce = useReducedMotion()
  const final = to.toFixed(decimals)
  useEffect(() => {
    const el = ref.current
    if (!el || !inView || reduce) return
    const c = animate(0, to, {
      duration: 1.4,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => (el.textContent = v.toFixed(decimals)),
    })
    return () => c.stop()
  }, [inView, reduce, to, decimals])
  return (
    <>
      <span ref={ref} aria-hidden>
        {reduce ? final : (0).toFixed(decimals)}
      </span>
      <span className="sr-only">{final}</span>
    </>
  )
}

const stats: { value: ReactNode; unit: string; label: string }[] = [
  { value: <Count to={11.4} decimals={1} />, unit: 's', label: 'to upscale a 480 × 360 cutout 2× on the laptop GPU, over WebGL' },
  { value: <Count to={10.7} decimals={1} />, unit: 's', label: 'to remove a background with the Best model on four CPU threads, down from 24 s on one' },
  { value: '~190', unit: 'MB', label: 'one-time download for the Best AI model. Fast needs under 10 MB, and plain backdrops need nothing.' },
  { value: '0', unit: 'uploads', label: 'Your images never leave the tab. There is no server to send them to.' },
]

function Proof() {
  return (
    <section aria-labelledby="proof-h" className="py-24 md:py-32">
      <div className="lp-wrap">
        <div className="max-w-3xl">
          <p className="lp-eyebrow">Measured, not promised</p>
          <h2 id="proof-h" className="lp-h2 mt-4">
            Real numbers from an everyday laptop.
          </h2>
          <p className="lp-lede mt-6 max-w-[56ch]">
            Best times on an Intel Iris Xe laptop with integrated graphics, not a workstation. Expect a few seconds more when other apps are busy.
          </p>
        </div>
        <dl className="mt-16 grid gap-px overflow-hidden rounded-[20px] bg-white/[0.07] sm:grid-cols-2 lg:grid-cols-4">
          {stats.map((s, i) => (
            <div key={i} className="flex flex-col-reverse justify-end gap-4 bg-ink-950 p-7 md:p-9">
              <dt className="text-[15px] text-ink-300">{s.label}</dt>
              <dd className="flex items-baseline gap-2">
                <span className="lp-stat text-ink-100">{s.value}</span>
                <span className="text-[18px] text-accent-400">{s.unit}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

const features = [
  {
    icon: LockKeyhole,
    title: 'Private by design',
    body: 'Images are read, processed and saved inside the tab. Nothing is uploaded, and you never sign up.',
    wide: true,
  },
  {
    icon: Cpu,
    title: 'Your GPU, or every CPU core',
    body: 'WebGPU when your graphics card supports it, multithreaded WebAssembly when it does not. With the Best model you can pick either.',
    wide: true,
  },
  {
    icon: SlidersHorizontal,
    title: 'A real editor, not just a cutout',
    body: 'Move, scale and rotate the subject on a colour or photo. Blur the background, crop, adjust light and colour, add an outline or shadow.',
    wide: true,
  },
  {
    icon: Blend,
    title: 'Relight',
    body: 'It finds the light in the new scene, shades your subject from that side and casts its shadow on the floor. Drag the sun to move the light.',
    wide: true,
  },
  {
    icon: Zap,
    title: 'Instant mode',
    body: 'Plain, even backdrop? A colour-based remover cuts it out in a moment with no model download.',
  },
  {
    icon: Brush,
    title: 'Touch-up brush',
    body: 'Erase and restore by hand, select regions with a magic wand, and undo any stroke.',
  },
  {
    icon: Layers,
    title: 'Transparency kept',
    body: 'The upscaler preserves the alpha channel, so a cutout stays a cutout at 4× the size.',
  },
  {
    icon: FileImage,
    title: 'PNG, JPEG or WebP',
    body: 'Export a transparent PNG, or flatten onto a backdrop colour or image of your choice.',
  },
]

function Features() {
  return (
    <section id="features" aria-labelledby="features-h" className="scroll-mt-16 py-24 md:py-32">
      <div className="lp-wrap">
        <div className="max-w-3xl">
          <p className="lp-eyebrow">Features</p>
          <h2 id="features-h" className="lp-h2 mt-4">
            Everything a cutout needs, nothing it does not.
          </h2>
        </div>
        <ul className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((f) => (
            <li
              key={f.title}
              className={`lp-card p-7 md:p-8 ${f.wide ? 'lg:col-span-2' : ''}`}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`)
                e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`)
              }}
            >
              <div className="lp-card-glow" aria-hidden />
              <span className="lp-icon">
                <f.icon size={21} aria-hidden />
              </span>
              <h3 className="mt-6 text-[19px] font-medium tracking-[-0.01em]">{f.title}</h3>
              <p className="mt-2 text-[15px] text-ink-300">{f.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const faqs: { q: string; a: ReactNode }[] = [
  {
    q: 'Are my images uploaded anywhere?',
    a: 'No. PixelLift is a static site. Your image is decoded, processed and exported inside your browser tab, and closing the tab discards it.',
  },
  {
    q: 'Why is there a download the first time?',
    a: 'The AI remover needs a model, which your browser downloads once and then caches. Fast is under 10 MB and starts loading when you drop a photo that needs it. Best gives cleaner edges, is up to about 190 MB, and only downloads if you choose it. A plain, even backdrop needs no model at all.',
  },
  {
    q: 'How does Relight work?',
    a: 'A 27 MB AI model, downloaded once, estimates the depth of your subject and scene on your device. PixelLift uses that to shade the subject and place its shadow. It shades your own pixels and does not generate new ones. It is an estimate, so strong shadows already in the photo will still show. Match colours is the quick option, with no AI and no download.',
  },
  {
    q: 'Does upscaling add real detail?',
    a: 'AI upscaling estimates plausible detail from the pixels it has. It produces a sharper, larger image, but it cannot recover information the original never captured.',
  },
  {
    q: 'Which browsers work?',
    a: 'Recent Chrome, Edge, Firefox and Safari 17+ on desktop. Background removal uses WebGPU where the browser and driver support it and the CPU otherwise, multithreaded in Chrome, Edge and Firefox and single-threaded in Safari. Phones work too, slowly, and only for smaller images.',
  },
  {
    q: 'Is it free?',
    a: (
      <>
        Yes.{' '}
        <a className="lp-link text-ink-100" href={REPO} target="_blank" rel="noreferrer">
          Read the code on GitHub
        </a>
        . The models keep their own licences, listed in the repository&rsquo;s third-party notices.
      </>
    ),
  },
]

function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-h" className="scroll-mt-16 py-24 md:py-32">
      <div className="lp-wrap grid gap-12 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20">
        <div>
          <p className="lp-eyebrow">FAQ</p>
          <h2 id="faq-h" className="lp-h2 mt-4">
            Questions, answered plainly.
          </h2>
        </div>
        <div className="lp-faq border-t border-white/[0.08]">
          {faqs.map((f) => (
            <details key={f.q}>
              <summary>
                {f.q}
                <Plus size={20} aria-hidden />
              </summary>
              <div>{f.a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

function FinalCta() {
  return (
    <section aria-labelledby="cta-h" className="relative isolate overflow-hidden py-32 md:py-44">
      <div aria-hidden className="absolute inset-0 -z-10">
        <div className="lp-aurora" style={{ top: '10%' }} />
      </div>
      <div className="lp-wrap flex flex-col items-center text-center">
        <Mark size={44} />
        <h2 id="cta-h" className="lp-display mt-8 text-[clamp(40px,6.4vw,88px)]">
          Your images stay <span className="lp-shine">yours.</span>
        </h2>
        <p className="lp-lede mt-6 max-w-[46ch]">Open the studio and drop in a photo. There is nothing to install.</p>
        <div className="mt-10 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <a href="/app" className="lp-btn lp-btn-primary">
            Open PixelLift
            <ArrowRight size={17} className="lp-arrow" aria-hidden />
          </a>
          <a href={REPO} target="_blank" rel="noreferrer" className="lp-btn lp-btn-quiet">
            <Github size={17} aria-hidden />
            View the source
          </a>
        </div>
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer className="border-t border-white/[0.07] py-10">
      <div className="lp-wrap flex flex-col gap-4 text-[14px] text-ink-400 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5 text-ink-300">
          <Mark size={18} />
          <span className="font-display text-[16px]">PixelLift</span>
          <span className="text-ink-400">· Open source, runs locally</span>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <a className="lp-link inline-flex min-h-11 items-center" href="/app">
            Open the app
          </a>
          <a className="lp-link inline-flex min-h-11 items-center" href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a
            className="lp-link inline-flex min-h-11 items-center"
            href={`${REPO}/blob/main/THIRD_PARTY_NOTICES.md`}
            target="_blank"
            rel="noreferrer"
          >
            Third-party notices
          </a>
        </div>
      </div>
    </footer>
  )
}

export default function Landing() {
  useEffect(() => {
    document.title = 'PixelLift: Background Remover & AI Upscaler, in your browser'
  }, [])
  return (
    <MotionConfig reducedMotion="user">
      <div className="lp min-h-full">
        <a
          href="#main"
          className="lp-btn lp-btn-primary lp-btn-sm fixed left-4 top-3 z-[60] -translate-y-20 focus:translate-y-0"
        >
          Skip to content
        </a>
        <Nav />
        <main id="main">
          <Hero />
          <Studio />
          <Story />
          <Proof />
          <Features />
          <Faq />
          <FinalCta />
        </main>
        <Footer />
      </div>
    </MotionConfig>
  )
}
