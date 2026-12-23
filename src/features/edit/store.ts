import type { Asset, Doc } from './scene'

const MAX_STEPS = 60
const MAX_IMAGES = 6 // decoded photos kept alive for undo; each can be over 100 MB

const same = (a: Doc | null, b: Doc | null) =>
  a === b || (!!a && !!b && a.subject === b.subject && a.background === b.background && a.aspect === b.aspect && JSON.stringify(a.scene) === JSON.stringify(b.scene))

export interface Snapshot {
  doc: Doc | null
  canUndo: boolean
  canRedo: boolean
}

/**
 * Document plus undo history, outside React. `preview` changes the live document (the stage redraws,
 * nothing re-renders); `commit` turns everything since the last commit into one undo step.
 */
export function createEditStore() {
  let live: Doc | null = null
  let base: Doc | null = null
  let past: Doc[] = []
  let future: Doc[] = []
  let snap: Snapshot = { doc: null, canUndo: false, canRedo: false }
  let dragging = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const images = new Set<Asset>()
  const liveSubs = new Set<() => void>()
  const subs = new Set<() => void>()

  const used = () => {
    const s = new Set<Asset>()
    for (const d of [...past, ...future, base, live]) {
      if (d?.subject) s.add(d.subject)
      if (d?.background) s.add(d.background)
    }
    return s
  }
  const publish = () => {
    while (past.length > MAX_STEPS || (past.length > 1 && used().size > MAX_IMAGES)) past.shift()
    const keep = used()
    for (const a of images)
      if (!keep.has(a)) {
        a.bitmap.close()
        images.delete(a)
      }
    for (const a of keep) images.add(a)
    snap = { doc: base, canUndo: past.length > 0, canRedo: future.length > 0 }
    liveSubs.forEach((f) => f())
    subs.forEach((f) => f())
  }

  const store = {
    /** While a pointer gesture runs, undo waits until it ends. */
    setDragging(on: boolean) {
      dragging = on
    },
    live: () => live,
    previewing: () => live !== base,
    snapshot: () => snap,
    subscribe(f: () => void) {
      subs.add(f)
      return () => void subs.delete(f)
    },
    onLive(f: () => void) {
      liveSubs.add(f)
      return () => void liveSubs.delete(f)
    },
    preview(fn: (d: Doc) => Doc) {
      if (!live) return
      live = fn(live)
      liveSubs.forEach((f) => f())
    },
    commit() {
      clearTimeout(timer)
      if (live === base) return
      if (same(live, base)) {
        live = base
        liveSubs.forEach((f) => f()) // back to where it began: the stage still owes a full-quality frame
        return
      }
      if (base) past.push(base)
      future = []
      base = live
      publish()
    },
    /** One step for a burst of wheel ticks, key repeats or colour-picker moves. */
    commitSoon() {
      clearTimeout(timer)
      timer = setTimeout(store.commit, 450)
    },
    edit(fn: (d: Doc) => Doc) {
      store.commit()
      store.preview(fn)
      store.commit()
    },
    /** Opens a document: undoable when something was already open. */
    open(d: Doc) {
      store.commit()
      live = d
      store.commit()
    },
    undo() {
      if (dragging) return
      store.commit()
      const d = past.pop()
      if (!d || !base) return
      future.push(base)
      live = base = d
      publish()
    },
    redo() {
      if (dragging) return
      store.commit()
      const d = future.pop()
      if (!d || !base) return
      past.push(base)
      live = base = d
      publish()
    },
    /** Closes the document and frees every decoded image. */
    clear() {
      clearTimeout(timer)
      live = base = null
      past = []
      future = []
      publish()
    },
  }
  return store
}

export type EditStore = ReturnType<typeof createEditStore>
