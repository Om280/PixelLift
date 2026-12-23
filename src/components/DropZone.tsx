import { useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ImageUp, Lock } from 'lucide-react'
import { ACCEPT_ATTR } from '../utils/files'
import { rise, spring, stagger } from './motion'

interface Props {
  title: string
  description: ReactNode
  onFile: (file: File) => void
  busy?: boolean
  error?: string | null
  testId?: string
  /** Reassurance line under the drop area. */
  footnote?: string
}

/** Empty-state upload target: click, drag-and-drop or paste (paste is handled by the tool). */
export function DropZone({ title, description, onFile, busy, error, testId, footnote = 'Your image is processed on this device and never uploaded.' }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const zone = useRef<HTMLButtonElement>(null)
  const [over, setOver] = useState(false)

  // Spotlight follows the pointer via CSS variables — no React re-render per move.
  const track = (e: React.PointerEvent) => {
    const r = zone.current!.getBoundingClientRect()
    zone.current!.style.setProperty('--mx', `${e.clientX - r.left}px`)
    zone.current!.style.setProperty('--my', `${e.clientY - r.top}px`)
  }

  return (
    <div
      className="stage flex h-full min-h-[420px] items-center justify-center p-6"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const f = e.dataTransfer.files[0]
        if (f) onFile(f)
      }}
    >
      <motion.div className="w-full max-w-[520px]" variants={stagger} initial="hidden" animate="show">
        <motion.h1 variants={rise} className="font-display text-[30px] leading-[1.08] tracking-[-0.015em] text-ink-100 sm:text-[40px]">
          {title}
        </motion.h1>
        <motion.p variants={rise} className="mt-3 max-w-[44ch] text-[13.5px] text-ink-300">
          {description}
        </motion.p>

        <motion.div variants={rise}>
          <motion.button
            ref={zone}
            type="button"
            onClick={() => input.current?.click()}
            onPointerMove={track}
            disabled={busy}
            animate={{ scale: over ? 1.015 : 1 }}
            whileTap={{ scale: 0.99 }}
            transition={spring}
            className={`spotlight group relative mt-7 flex w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-(--radius) border border-dashed px-6 py-12 transition-colors duration-200 ${
              over ? 'border-accent-400 bg-accent-900/30' : 'border-ink-600 bg-ink-900/60 hover:border-ink-500'
            }`}
            data-testid={testId}
          >
            <motion.span animate={{ y: over ? -3 : 0 }} transition={spring} className="relative">
              <ImageUp size={22} strokeWidth={1.5} className={`transition-colors ${over ? 'text-accent-400' : 'text-ink-400 group-hover:text-ink-200'}`} />
            </motion.span>
            <span className="relative text-[13.5px] text-ink-100">
              {busy ? (
                'Opening…'
              ) : over ? (
                'Release to open'
              ) : (
                <>
                  Drop an image, <span className="text-accent-400 underline-offset-2 group-hover:underline">browse</span>, or paste
                </>
              )}
            </span>
            <span className="relative font-mono text-[11px] text-ink-400">PNG · JPEG · WebP — up to 40 MB</span>
          </motion.button>
        </motion.div>
        <input
          ref={input}
          type="file"
          accept={ACCEPT_ATTR}
          className="sr-only"
          aria-label="Choose image file"
          data-testid="file-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onFile(f)
            e.target.value = ''
          }}
        />

        <AnimatePresence>
          {error && (
            <motion.p
              key="error"
              role="alert"
              initial={{ opacity: 0, height: 0, marginTop: 0 }}
              animate={{ opacity: 1, height: 'auto', marginTop: 16 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={spring}
              className="overflow-hidden border-l-2 border-danger pl-3 text-[12.5px] text-danger"
            >
              {error}
            </motion.p>
          )}
        </AnimatePresence>

        <motion.p variants={rise} className="mt-6 flex items-start gap-2 text-[12px] text-ink-400">
          <Lock size={13} className="mt-0.5 shrink-0" />
          <span>{footnote}</span>
        </motion.p>
      </motion.div>
    </div>
  )
}
