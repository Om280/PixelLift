import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { motion } from 'motion/react'
import { rise, spring } from '../../components/motion'
import type { EditStore } from './store'
import type { Doc } from './scene'

/** Collapsible inspector section, styled like `Section`. Follows `defaultOpen` until the user toggles it. */
export function Fold({ title, defaultOpen, children, id }: { title: string; defaultOpen: boolean; children: ReactNode; id: string }) {
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? defaultOpen
  const body = useId()
  return (
    <motion.section variants={rise} transition={spring} className="border-b border-ink-700">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={() => setChoice(!open)}
          data-testid={`section-${id}`}
          className="group flex h-11 w-full items-center justify-between px-4 text-left focus-visible:-outline-offset-2"
        >
          <span className="label transition-colors group-hover:text-ink-100">{title}</span>
          <ChevronDown size={13} className={`text-ink-400 transition-transform duration-200 group-hover:text-ink-100 ${open ? '' : '-rotate-90'}`} />
        </button>
      </h2>
      <div id={body} inert={!open} className={`grid transition-[grid-template-rows,opacity] duration-250 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="min-h-0 overflow-hidden">
          <div className="px-4 pt-1 pb-4">{children}</div>
        </div>
      </div>
    </motion.section>
  )
}

interface SliderProps {
  store: EditStore
  label: string
  name: string
  value: number
  min?: number
  max?: number
  step?: number
  /** Value restored by double-clicking the label or the number. */
  reset?: number
  disabled?: boolean
  mixed?: boolean
  format?: (v: number) => string
  apply: (d: Doc, v: number) => Doc
}

/** Slider that previews live (only itself re-renders) and records one undo step per drag. */
export function Slider({ store, label, name, value, min = 0, max = 100, step = 1, reset = 0, disabled, mixed, format = String, apply }: SliderProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const id = useId()
  const v = draft ?? value
  const commit = () => {
    if (draft === null) return
    store.commit()
    setDraft(null)
  }
  const resetProps = {
    title: 'Double-click to reset',
    onDoubleClick: () => !disabled && store.edit((d) => apply(d, reset)),
  }
  return (
    <div className={`flex items-center gap-3 text-[12px] text-ink-300 ${disabled ? 'opacity-40' : ''}`}>
      <label htmlFor={id} className="w-[88px] shrink-0 select-none" {...resetProps}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        disabled={disabled}
        aria-valuetext={mixed && draft === null ? 'Mixed' : format(v)}
        onChange={(e) => {
          const n = Number(e.target.value)
          setDraft(n)
          store.preview((d) => apply(d, n))
        }}
        onPointerUp={commit}
        onTouchEnd={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="h-6 min-w-0 flex-1 accent-accent-500"
        data-testid={`slider-${name}`}
      />
      <span className="w-9 text-right font-mono text-[11px] text-ink-100 tabular-nums select-none" {...resetProps}>
        {mixed && draft === null ? '–' : format(v)}
      </span>
    </div>
  )
}

/** Colour well over the native picker; a burst of picker changes is one undo step. */
export function ColorInput({ store, value, label, testId, className = '', style, apply }: { store: EditStore; value: string; label: string; testId: string; className?: string; style?: React.CSSProperties; apply: (d: Doc, color: string) => Doc }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    // The draft stands until the committed value changes.
    setSeen(value)
    setDraft(null)
  }
  const shown = draft ?? value
  return (
    <label title={label} className={`relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-[3px] border focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-400 ${className}`} style={style ?? { background: shown }}>
      <span className="sr-only">{label}</span>
      <input
        type="color"
        className="absolute inset-0 cursor-pointer opacity-0"
        value={shown}
        data-testid={testId}
        onChange={(e) => {
          const color = e.target.value
          setDraft(color)
          store.preview((d) => apply(d, color))
          store.commitSoon()
        }}
      />
    </label>
  )
}

export function Switch({ label, checked, onChange, disabled, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} data-testid={testId} className="group flex h-7 w-full items-center justify-between text-[12.5px] text-ink-100 disabled:opacity-40">
      {label}
      <span className={`relative h-4 w-7 rounded-full transition-colors duration-200 ${checked ? 'bg-accent-500' : 'bg-ink-600'}`}>
        <span className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-ink-100 transition-transform duration-200 ease-out ${checked ? 'translate-x-3' : ''}`} />
      </span>
    </button>
  )
}
