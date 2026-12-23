import { Suspense, lazy, useCallback, useRef, useState } from 'react'
import { Info, Lock } from 'lucide-react'
import { MotionConfig, motion } from 'motion/react'
import { BackgroundRemover } from './features/background-removal/BackgroundRemover'
import { ImageUpscaler, type Handoff } from './features/image-upscaling/ImageUpscaler'
import type { EditHandoff } from './features/edit/types'
import { AboutDialog } from './components/AboutDialog'
import { Cursor } from './components/Cursor'
import { EraserTrail } from './components/EraserTrail'
import { spring } from './components/motion'

const EditTool = lazy(() => import('./features/edit/EditTool').then((m) => ({ default: m.EditTool })))

type Tool = 'remove' | 'edit' | 'upscale'
const TOOLS: { id: Tool; label: string; short: string }[] = [
  { id: 'remove', label: 'Background Remover', short: 'Remove' },
  { id: 'edit', label: 'Edit', short: 'Edit' },
  { id: 'upscale', label: 'Image Upscaler', short: 'Upscale' },
]

export default function App() {
  const [tool, setTool] = useState<Tool>(() => TOOLS.find((t) => t.id === new URLSearchParams(location.search).get('tool'))?.id ?? 'remove')
  const [handoff, setHandoff] = useState<Handoff | null>(null)
  const about = useRef<HTMLDialogElement>(null)

  const sendToUpscaler = useCallback((blob: Blob, name: string, from: string) => {
    setHandoff({ id: Date.now(), blob, name, from })
    setTool('upscale')
  }, [])

  const fromRemover = useCallback((b: Blob, n: string) => sendToUpscaler(b, n, 'background remover'), [sendToUpscaler])
  const fromEditor = useCallback((b: Blob, n: string) => sendToUpscaler(b, n, 'Edit'), [sendToUpscaler])

  const [editHandoff, setEditHandoff] = useState<EditHandoff | null>(null)
  const sendToEditor = useCallback((cutout: Blob, original: Blob, name: string) => {
    setEditHandoff({ id: Date.now(), cutout, original, name })
    setTool('edit')
  }, [])
  // Load the editor on first visit, then keep it mounted like the others.
  const [editOpened, setEditOpened] = useState(tool === 'edit')
  if (tool === 'edit' && !editOpened) setEditOpened(true)

  return (
    <MotionConfig reducedMotion="user" transition={spring}>
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-4 border-b border-ink-700 bg-ink-950 px-3 sm:px-4">
        <a href="/" className="flex items-center gap-2" aria-label="PixelLift home">
          <Mark />
          <span className="font-display text-[17px] tracking-[-0.01em] text-ink-100">PixelLift</span>
        </a>

        <nav role="tablist" aria-label="Tools" className="flex h-full items-stretch">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-label={t.label}
              id={`tab-${t.id}`}
              aria-selected={tool === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTool(t.id)}
              className={`relative px-2.5 text-[12.5px] transition-colors sm:px-3.5 ${
                tool === t.id ? 'text-ink-100' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              <span className="sm:hidden">{t.short}</span>
              <span className="hidden sm:inline">{t.label}</span>
              {tool === t.id && (
                <motion.span layoutId="tab-indicator" transition={spring} className="absolute inset-x-2.5 -bottom-px h-[2px] bg-accent-500 sm:inset-x-3.5" />
              )}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <span className="hidden items-center gap-1.5 font-mono text-[10.5px] tracking-[0.06em] text-ink-400 uppercase md:flex">
            <Lock size={11} /> On-device · no uploads
          </span>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="About PixelLift" onClick={() => about.current?.showModal()}>
            <Info size={15} />
          </button>
        </div>
      </header>

      {/* All tools stay mounted so switching never discards work. */}
      <main className="min-h-0 flex-1">
        <Panel id="remove" active={tool === 'remove'}>
          <BackgroundRemover active={tool === 'remove'} onSendToUpscaler={fromRemover} onSendToEditor={sendToEditor} />
        </Panel>
        <Panel id="edit" active={tool === 'edit'}>
          <Suspense fallback={null}>{editOpened && <EditTool active={tool === 'edit'} handoff={editHandoff} onSendToUpscaler={fromEditor} />}</Suspense>
        </Panel>
        <Panel id="upscale" active={tool === 'upscale'}>
          <ImageUpscaler active={tool === 'upscale'} handoff={handoff} />
        </Panel>
      </main>

      <AboutDialog ref={about} />
      <EraserTrail />
      <Cursor />
    </div>
    </MotionConfig>
  )
}

/** Tool panel: stays mounted (keeps work), springs in when it becomes active. */
function Panel({ id, active, children }: { id: string; active: boolean; children: React.ReactNode }) {
  return (
    <motion.div
      role="tabpanel"
      id={`panel-${id}`}
      aria-labelledby={`tab-${id}`}
      hidden={!active}
      className="h-full"
      initial={false}
      animate={active ? { opacity: 1, x: 0 } : { opacity: 0, x: id === 'remove' ? -12 : 12 }}
      transition={{ type: 'spring', bounce: 0, visualDuration: 0.4 }}
    >
      {children}
    </motion.div>
  )
}

function Mark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <rect x="1" y="1" width="16" height="16" rx="2" fill="none" stroke="#5b5a55" />
      <rect x="5" y="5" width="8" height="8" fill="#5e8fdc" />
      <path d="M13 5v8H5" fill="none" stroke="#e7e4dd" strokeWidth="1.2" />
    </svg>
  )
}
