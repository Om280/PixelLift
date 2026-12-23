import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DropZone } from '../../components/DropZone'
import { Progress } from '../../components/ui'
import { usePasteImage } from '../../hooks/usePasteImage'
import { ImageInputError } from '../../utils/files'
import { loadAsset } from './assets'
import { fromHandoff, withBackground, withFile, withSubject, type Asset, type Doc } from './scene'
import { Panel } from './Panel'
import { Stage } from './Stage'
import { ensureDepth, relit, type RelightProgress } from './relight'
import { createEditStore } from './store'
import type { EditToolProps } from './types'

const message = (e: unknown) => (e instanceof ImageInputError ? e.message : 'This image could not be opened.')

const relightMessage = (e: unknown) => (e instanceof Error ? e.message : 'Relighting did not work on this image.')
const hasDepth = (d: Doc) => !!d.subject?.depth && (d.scene.background.kind !== 'image' || !!d.background?.depth)

/** Fields where Ctrl+Z belongs to the text, not the canvas. */
const isTyping = (el: Element | null) =>
  (el instanceof HTMLInputElement && !['range', 'color', 'checkbox', 'file'].includes(el.type)) || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)

export function EditTool({ active, handoff, onSendToUpscaler }: EditToolProps) {
  const [store] = useState(createEditStore)
  const snap = useSyncExternalStore(store.subscribe, store.snapshot)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [compare, setCompare] = useState(false)
  const [relighting, setRelighting] = useState<RelightProgress | null>(null)
  const [relightError, setRelightError] = useState<string | null>(null)
  const seq = useRef(0)

  useEffect(
    () => () => {
      seq.current++ // drop decodes still in flight
      store.clear()
    },
    [store],
  )

  /** Decodes, then builds the next document from whatever is open by then. Only the latest request wins. */
  const open = useCallback(
    async (files: { blob: Blob; name: string; trusted?: boolean }[], build: (d: Doc | null, a: Asset[]) => Doc) => {
      const id = ++seq.current
      setLoading(true)
      setError(null)
      const results = await Promise.allSettled(files.map((f) => loadAsset(f.blob, f.name, f.trusted)))
      const assets = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
      const failed = results.find((r) => r.status === 'rejected')
      if (id !== seq.current || failed) assets.forEach((a) => a.bitmap.close())
      if (id !== seq.current) return
      if (failed) setError(message(failed.reason))
      else {
        store.commit()
        let next = build(store.live(), assets)
        if (next.scene.relight) {
          // A new picture has new light: find it again before showing the result.
          let failed = false
          try {
            await ensureDepth(next, setRelighting)
          } catch (e) {
            failed = true
            if (id === seq.current) setRelightError(relightMessage(e))
          }
          setRelighting(null)
          if (id !== seq.current) return assets.forEach((a) => a.bitmap.close())
          store.commit()
          next = build(store.live(), assets) // edits made while waiting are kept
          next = failed ? { ...next, scene: { ...next.scene, relight: null } } : relit(next)
        }
        store.open(next)
      }
      setLoading(false)
    },
    [store],
  )

  const relight = async () => {
    const id = seq.current
    setRelightError(null)
    setRelighting({ label: 'Reading the subject’s shape' })
    try {
      // The user can swap images meanwhile; what is open at the end counts.
      for (let d = store.live(); d?.subject && !hasDepth(d) && id === seq.current; d = store.live()) await ensureDepth(d, setRelighting)
      if (id === seq.current && store.live()?.subject) store.edit(relit)
    } catch (e) {
      if (id === seq.current) setRelightError(relightMessage(e))
    }
    setRelighting(null)
  }

  const openFile = useCallback((f: File) => void open([{ blob: f, name: f.name }], (d, [a]) => withFile(d, a)), [open])
  usePasteImage(active, openFile)

  useEffect(() => {
    if (!handoff) return
    // oxlint-disable-next-line react/set-state-in-effect -- starts an async decode and shows its busy state
    void open(
      [
        { blob: handoff.cutout, name: handoff.name, trusted: true },
        { blob: handoff.original, name: handoff.name, trusted: true },
      ],
      (_, [cutout, original]) => fromHandoff(cutout, original, handoff.name),
    )
  }, [handoff, open])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(document.activeElement)) return
      const k = e.key.toLowerCase()
      const act = k === 'z' ? (e.shiftKey ? store.redo : store.undo) : k === 'y' ? store.redo : null
      if (!act) return
      e.preventDefault()
      e.stopPropagation() // tools stay mounted: a touch-up session behind this tab must not undo too
      act()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, store])

  const doc = snap.doc
  if (!doc) {
    if (loading && handoff)
      return (
        <div className="stage flex h-full min-h-[420px] items-center justify-center p-6">
          <div className="w-56">
            <Progress label="Opening your cutout" />
          </div>
        </div>
      )
    return (
      <DropZone
        title="Put it somewhere new."
        description="Open a photo to adjust and crop it, or a transparent cutout to place it on a new background and match its colours."
        onFile={openFile}
        busy={loading}
        error={error}
        testId="edit-dropzone"
      />
    )
  }

  const canCompare = !!doc.subject && doc.scene.background.kind !== 'none'
  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(360px,62vh)_auto] lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-1">
      <div className="relative min-h-0 border-ink-700 lg:border-r">
        {loading && (
          <div className="absolute inset-x-0 top-3 z-20 mx-auto w-44 rounded-(--radius) bg-ink-950/90 px-3 py-2">
            <Progress label={relighting?.label ?? 'Opening image'} value={relighting?.value} />
          </div>
        )}
        <Stage store={store} snap={snap} compare={compare && canCompare} onDropFile={openFile} />
      </div>
      <Panel
        store={store}
        snap={snap}
        compare={compare && canCompare}
        onCompare={setCompare}
        onPick={(layer, f) => void open([{ blob: f, name: f.name }], (d, [a]) => (layer === 'subject' ? withSubject(d, a) : withBackground(d, a)))}
        onClose={() => {
          seq.current++
          setLoading(false)
          setError(null)
          setCompare(false)
          setRelightError(null)
          store.clear()
        }}
        onRelight={() => void relight()}
        relighting={relighting}
        relightError={relightError}
        loading={loading}
        error={error}
        onSendToUpscaler={onSendToUpscaler}
      />
    </div>
  )
}
