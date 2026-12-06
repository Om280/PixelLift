import type { ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle } from 'lucide-react'
import { rise, spring, springFast } from './motion'

/** Inspector section; rises in, staggered by its parent (see `stagger`). */
export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <motion.section variants={rise} transition={spring} className="border-b border-ink-700 px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="label">{title}</h2>
        {aside}
      </div>
      {children}
    </motion.section>
  )
}

export function Meta({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-400">{k}</dt>
          <dd className="truncate text-right font-mono text-[11.5px] text-ink-100 tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** `value` in 0..1 renders a real progress bar; undefined renders an indeterminate one. */
export function Progress({ label, value, detail }: { label: string; value?: number; detail?: ReactNode }) {
  const pct = value === undefined ? undefined : Math.round(value * 100)
  return (
    <div role="status" aria-live="polite" data-testid="progress">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px]">
        <span className="text-ink-100">{label}</span>
        {pct !== undefined && <span className="font-mono text-[11px] text-ink-300 tabular-nums">{pct}%</span>}
      </div>
      <div
        className="h-[3px] overflow-hidden rounded-full bg-ink-700"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        {pct === undefined ? (
          <div className="indeterminate h-full w-full" />
        ) : (
          <motion.div className="h-full origin-left bg-accent-500" initial={{ scaleX: 0 }} animate={{ scaleX: pct / 100 }} transition={springFast} />
        )}
      </div>
      {detail && <p className="mt-2 text-[11.5px] text-ink-400">{detail}</p>}
    </div>
  )
}

/** Cross-fades between states keyed by `k` (e.g. button ↔ progress). */
export function Swap({ k, children }: { k: string; children: ReactNode }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={k}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={springFast}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <motion.p
      role="alert"
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={spring}
      className="flex gap-2 border-l-2 border-danger py-0.5 pl-3 text-[12px] text-danger"
    >
      {children}
    </motion.p>
  )
}

export function Note({ children, warn }: { children: ReactNode; warn?: boolean }) {
  return (
    <p className={`flex gap-2 text-[11.5px] leading-relaxed ${warn ? 'text-accent-400' : 'text-ink-400'}`}>
      {warn && <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
      <span>{children}</span>
    </p>
  )
}
