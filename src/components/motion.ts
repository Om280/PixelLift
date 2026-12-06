import type { Transition, Variants } from 'motion/react'

// Critically damped (no overshoot) springs — interruptible and velocity-aware.
export const spring: Transition = { type: 'spring', bounce: 0, visualDuration: 0.35 }
export const springFast: Transition = { type: 'spring', bounce: 0, visualDuration: 0.2 }
export const springSoft: Transition = { type: 'spring', bounce: 0, visualDuration: 0.6 }

/** Parent/child pair for staggered entrances (inspector sections, empty states). */
export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045, delayChildren: 0.02 } },
}
export const rise: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: spring },
}
