import { useRef, useState } from 'react'
import { ArrowRight, Columns2, FlipHorizontal2, ImagePlus, Package, Plus, Replace, RotateCw, Sun, Trash2, Wand2, X } from 'lucide-react'
import { motion } from 'motion/react'
import { ExportControls } from '../../components/ExportControls'
import { stagger } from '../../components/motion'
import { ErrorNote, Meta, Note, Progress } from '../../components/ui'
import { NEUTRAL_ADJUSTMENTS, autoHarmonize, cutOffBelow } from '../../services/compositing'
import type { Adjustments, RelightSettings, Scene } from '../../services/compositing/types'
import { DEPTH_DOWNLOAD_MB } from '../../services/depth'
import { downloadBlob } from '../../services/image-processing/canvas'
import { ACCEPT_ATTR, formatBytes, formatDims, makeFilename } from '../../utils/files'
import { MAX_OUTPUT_PIXELS } from '../../utils/upscale-limits'
import { renderFull } from './assets'
import { ColorInput, Fold, Slider, Switch } from './controls'
import { normalizeDeg, rotateAbout, subjectBox } from './gestures'
import {
  flipBackground,
  patchBackground,
  patchRelight,
  patchSubject,
  productShot,
  rotateBackground,
  setAspect,
  toAssets,
  withoutBackground,
  type Aspect,
  type Asset,
  type Doc,
} from './scene'
import type { RelightProgress } from './relight'
import type { EditStore, Snapshot } from './store'

const SWATCHES = [
  { name: 'White', color: '#ffffff' },
  { name: 'Black', color: '#000000' },
  { name: 'Paper', color: '#efebe3' },
  { name: 'Stone', color: '#c9c4ba' },
  { name: 'Slate', color: '#7d7f82' },
  { name: 'Graphite', color: '#2f2f2d' },
]
const ASPECTS: { id: Aspect; testId: string; label: string }[] = [
  { id: 'original', testId: 'aspect-original', label: 'Original' },
  { id: '1:1', testId: 'aspect-1-1', label: '1:1' },
  { id: '4:5', testId: 'aspect-4-5', label: '4:5' },
  { id: '16:9', testId: 'aspect-16-9', label: '16:9' },
]
type Target = 'subject' | 'background' | 'both'
const TARGETS: { id: Target; label: string }[] = [
  { id: 'subject', label: 'Subject' },
  { id: 'background', label: 'Background' },
  { id: 'both', label: 'Both' },
]
const ADJUSTMENTS: { key: keyof Adjustments; label: string; min: number }[] = [
  { key: 'exposure', label: 'Exposure', min: -100 },
  { key: 'contrast', label: 'Contrast', min: -100 },
  { key: 'saturation', label: 'Saturation', min: -100 },
  { key: 'warmth', label: 'Warmth', min: -100 },
  { key: 'sharpen', label: 'Sharpen', min: 0 },
]
const signed = (v: number) => (v > 0 ? `+${v}` : String(v))

type RelightSlider = Exclude<keyof RelightSettings, 'x' | 'y'>
const RELIGHT: { key: RelightSlider; name: string; label: string; min?: number; reset: number; format?: (v: number) => string }[] = [
  { key: 'strength', name: 'strength', label: 'Strength', reset: 100 },
  { key: 'depth', name: 'depth', label: 'Behind / front', min: -100, reset: -15, format: signed },
  { key: 'softness', name: 'softness', label: 'Softness', reset: 35 },
  { key: 'shadow', name: 'shadow', label: 'Cast shadow', reset: 90 },
  { key: 'reflection', name: 'reflection', label: 'Reflection', reset: 0 },
]

interface Props {
  store: EditStore
  snap: Snapshot
  compare: boolean
  onCompare: (on: boolean) => void
  onPick: (layer: 'subject' | 'background', f: File) => void
  onClose: () => void
  onRelight: () => void
  relighting: RelightProgress | null
  relightError: string | null
  loading: boolean
  error: string | null
  onSendToUpscaler: (blob: Blob, name: string) => void
}

export function Panel({ store, snap, compare, onCompare, onPick, onClose, onRelight, relighting, relightError, loading, error, onSendToUpscaler }: Props) {
  const doc = snap.doc!
  const { scene, subject, background } = doc
  const bg = scene.background
  const bgIsImage = bg.kind === 'image' && !!background
  const subjectInput = useRef<HTMLInputElement>(null)
  const backgroundInput = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<Target>('both')
  const [exported, setExported] = useState<{ doc: Doc; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)

  const patchBg = (p: Partial<Scene['background']>) => store.edit((d) => patchBackground(d, p))

  const blocked = !subject
    ? 'Add a subject to blend it into a background.'
    : bg.kind === 'none'
      ? 'Add a background to blend the subject into.'
      : null
  // The engine has nothing to measure here; the sliders stay usable so an earlier match can still be turned down.
  const ownPhoto = bgIsImage && doc.backgroundIsSubjectSource ? 'The subject is still in its own photo, so there is nothing to match. Choose another background.' : null
  const at = scene.subject
  const movedInOwnPhoto = doc.backgroundIsSubjectSource && bg.blur === 0 && (at.x !== 0.5 || at.y !== 0.5 || at.scale !== 1 || at.rotation !== 0) && doc.aspect === 'original'
  const on = !!subject && !!bgIsImage ? target : subject ? 'subject' : 'background'
  const canAdjust = !!subject || bgIsImage
  const adjust = on === 'background' ? bg.adjust : scene.subject.adjust
  const applyAdjust = (d: Doc, p: Partial<Adjustments>): Doc => {
    let next = d
    if (on !== 'background') next = patchSubject(next, { adjust: { ...next.scene.subject.adjust, ...p } })
    if (on !== 'subject') next = patchBackground(next, { adjust: { ...next.scene.background.adjust, ...p } })
    return next
  }
  const { outline, shadow } = scene.subject
  const { relight } = scene
  const noGround = !!subject && cutOffBelow(subject.bounds)
  const effect = <K extends 'outline' | 'shadow'>(d: Doc, key: K, p: Partial<Scene['subject'][K]>) => patchSubject(d, { [key]: { ...d.scene.subject[key], ...p } })

  const transparent = bg.kind === 'none' || (bgIsImage && background.hasAlpha)
  const file = (layer: 'subject' | 'background') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) onPick(layer, f)
  }

  return (
    <motion.aside className="min-h-0 overflow-y-auto bg-ink-900" aria-label="Edit controls" variants={stagger} initial="hidden" animate="show">
      <Fold title="Layers" id="layers" defaultOpen>
        <div className="space-y-2">
          <LayerRow
            label="Subject"
            asset={subject}
            loading={loading}
            onAdd={() => subjectInput.current?.click()}
            onFlip={() => {
              // Mirror around the visible centre so the subject flips in place.
              store.edit((d) => {
                if (!d.subject) return d
                const s = d.scene.subject
                const before = subjectBox(d.scene, d.subject)
                const next = patchSubject(d, { flipX: !s.flipX })
                const after = subjectBox(next.scene, d.subject)
                return patchSubject(next, { x: s.x + (before.cx - after.cx) / d.scene.width, y: s.y + (before.cy - after.cy) / d.scene.height })
              })
            }}
            onRotate={() =>
              store.edit((d) => {
                if (!d.subject) return d
                const b = subjectBox(d.scene, d.subject)
                return patchSubject(d, rotateAbout(d.scene, { x: b.cx, y: b.cy }, normalizeDeg(d.scene.subject.rotation + 90)))
              })
            }
            onRemove={() => store.edit((d) => ({ ...d, subject: null, backgroundIsSubjectSource: false }))}
          />
          <LayerRow
            label="Background"
            asset={background}
            loading={loading}
            onAdd={() => backgroundInput.current?.click()}
            onFlip={() => store.edit(flipBackground)}
            onRotate={() => store.edit(rotateBackground)}
            onRemove={() => store.edit(withoutBackground)}
          />
          <input ref={subjectInput} type="file" accept={ACCEPT_ATTR} className="sr-only" tabIndex={-1} aria-hidden data-testid="edit-subject-input" onChange={file('subject')} />
          <input ref={backgroundInput} type="file" accept={ACCEPT_ATTR} className="sr-only" tabIndex={-1} aria-hidden data-testid="edit-background-input" onChange={file('background')} />
          {error && <ErrorNote>{error}</ErrorNote>}
          {subject && !subject.hasAlpha && <Note warn>This subject has no transparent areas, so it covers what is behind it. Cut it out in Background Remover first.</Note>}
          <button type="button" className="btn btn-ghost h-7 px-2 text-[12px]" onClick={onClose} data-testid="edit-close">
            <X size={13} /> Close and start over
          </button>
        </div>
      </Fold>

      <Fold title="Background" id="background" defaultOpen>
        <div className="grid max-w-[300px] grid-cols-9 gap-1" role="group" aria-label="Background fill">
          <Swatch name="Transparent" selected={bg.kind === 'none'} onClick={() => patchBg({ kind: 'none' })} className="checker" />
          {SWATCHES.map((sw) => (
            <Swatch key={sw.color} name={sw.name} selected={bg.kind === 'color' && bg.color === sw.color} onClick={() => patchBg({ kind: 'color', color: sw.color })} style={{ background: sw.color }} />
          ))}
          <ColorInput
            store={store}
            label="Custom colour"
            testId="edit-bg-color-custom"
            value={bg.color}
            apply={(d, color) => patchBackground(d, { kind: 'color', color })}
            className={`aspect-square !h-auto !w-full ${bg.kind === 'color' && !SWATCHES.some((x) => x.color === bg.color) ? 'border-accent-400 ring-1 ring-accent-400' : 'border-ink-600 hover:border-ink-400'}`}
            style={{ background: 'conic-gradient(#8db2ee,#c9c4ba,#7d7f82,#2f2f2d,#8db2ee)' }}
          />
          <button
            type="button"
            className={`btn btn-icon aspect-square h-auto w-full overflow-hidden ${bgIsImage ? 'border-accent-400 ring-1 ring-accent-400' : ''}`}
            aria-label={background ? 'Use the photo as background' : 'Choose a background photo'}
            title={background ? 'Photo' : 'Choose a photo'}
            aria-pressed={bgIsImage}
            onClick={() => (background ? patchBg({ kind: 'image' }) : backgroundInput.current?.click())}
            data-testid="edit-bg-image"
          >
            {background ? <img src={background.thumb} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={14} />}
          </button>
        </div>
        {bgIsImage && (
          <div className="mt-3 space-y-1">
            <Slider store={store} label="Background blur" name="background-blur" value={bg.blur} apply={(d, blur) => patchBackground(d, { blur })} />
            <Slider store={store} label="Zoom" name="background-zoom" value={Math.round(bg.zoom * 100)} min={100} max={500} reset={100} format={(v) => `${v}%`} apply={(d, v) => patchBackground(d, { zoom: v / 100 })} />
            {movedInOwnPhoto && <Note>The original photo still shows the subject where it was. Blur it, or choose another background.</Note>}
          </div>
        )}
      </Fold>

      <Fold title="Harmonize" id="harmonize" defaultOpen={!!subject}>
        <button type="button" className="btn btn-primary mb-2 w-full" disabled={!!(blocked ?? ownPhoto) || !!relighting || loading} onClick={onRelight} data-testid="relight">
          <Sun size={14} /> {relight ? 'Find the light again' : 'Relight'}
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn flex-1"
            disabled={!!(blocked ?? ownPhoto)}
            onClick={() =>
              store.edit((d) => {
                const auto = autoHarmonize(d.scene, toAssets(d))
                return patchSubject({ ...d, scene: { ...d.scene, harmonize: auto.harmonize, relight: null } }, { shadow: auto.shadow })
              })
            }
            title="Colours only, instantly, with no download"
            data-testid="auto-harmonize"
          >
            <Wand2 size={14} /> Match colours
          </button>
          <button type="button" className={`btn ${compare ? 'border-accent-400 text-accent-400' : ''}`} aria-pressed={compare} disabled={!!blocked} onClick={() => onCompare(!compare)} data-testid="edit-compare" title="Compare before and after">
            <Columns2 size={14} /> Before/After
          </button>
        </div>
        {relighting && !loading && (
          <div className="mt-3">
            <Progress label={relighting.label} value={relighting.value} />
          </div>
        )}
        {relightError && (
          <div className="mt-3">
            <ErrorNote>{relightError}</ErrorNote>
          </div>
        )}
        {relight ? (
          <div className="my-3 space-y-1">
            {RELIGHT.map((r) => (
              <Slider key={r.key} store={store} label={r.label} name={`relight-${r.name}`} min={r.min} reset={r.reset} format={r.format} disabled={!subject || (noGround && (r.key === 'shadow' || r.key === 'reflection'))} value={relight[r.key]} apply={(d, v) => patchRelight(d, { [r.key]: v })} />
            ))}
            <button type="button" className="btn btn-ghost -ml-2 h-7 px-2 text-[12px]" onClick={() => store.edit((d) => ({ ...d, scene: { ...d.scene, relight: null } }))} data-testid="relight-off">
              <X size={13} /> Remove relighting
            </button>
          </div>
        ) : (
        <div className="my-3 space-y-1">
          <Slider store={store} label="Colour match" name="color-match" disabled={!!blocked} value={scene.harmonize.strength} apply={(d, strength) => ({ ...d, scene: { ...d.scene, harmonize: { ...d.scene.harmonize, strength } } })} />
          <Slider store={store} label="Light wrap" name="light-wrap" disabled={!!blocked} value={scene.harmonize.lightWrap} apply={(d, lightWrap) => ({ ...d, scene: { ...d.scene, harmonize: { ...d.scene.harmonize, lightWrap } } })} />
        </div>
        )}
        <Note>
          {blocked ??
            ownPhoto ??
            (relight
              ? noGround
                ? 'Drag the sun on the canvas to move the light. The photo cuts this subject off at the bottom, so it casts no shadow on the ground.'
                : 'Drag the sun on the canvas to move the light.'
              : `Relight finds the light in the background, then shades the subject and casts its shadow. It runs an AI depth model on this device (${DEPTH_DOWNLOAD_MB} MB download, once). Match colours needs no download.`)}
        </Note>
      </Fold>

      <Fold title="Adjust" id="adjust" defaultOpen={!subject && bgIsImage}>
        <div className="seg mb-3" role="group" aria-label="Adjust which layer">
          {TARGETS.map((t) => (
            <button key={t.id} type="button" aria-pressed={canAdjust && on === t.id} disabled={(t.id !== 'background' && !subject) || (t.id !== 'subject' && !bgIsImage)} onClick={() => setTarget(t.id)} data-testid={`adjust-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="space-y-1">
          {ADJUSTMENTS.map((a) => (
            <Slider
              key={a.key}
              store={store}
              label={a.label}
              name={a.key}
              min={a.min}
              value={adjust[a.key]}
              mixed={on === 'both' && bg.adjust[a.key] !== scene.subject.adjust[a.key]}
              disabled={!canAdjust}
              format={a.min < 0 ? signed : String}
              apply={(d, v) => applyAdjust(d, { [a.key]: v })}
            />
          ))}
        </div>
        <button type="button" className="btn btn-ghost mt-2 -ml-2 h-7 px-2 text-[12px]" disabled={!canAdjust} onClick={() => store.edit((d) => applyAdjust(d, NEUTRAL_ADJUSTMENTS))} data-testid="reset-adjustments">
          Reset adjustments
        </button>
      </Fold>

      <Fold title="Effects" id="effects" defaultOpen={false}>
        <Switch label="Outline" checked={outline.enabled} disabled={!subject} onChange={(enabled) => store.edit((d) => effect(d, 'outline', { enabled }))} testId="toggle-outline" />
        {outline.enabled && subject && (
          <div className="mt-1 mb-3 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <Slider store={store} label="Width" name="outline-width" min={0.1} max={5} step={0.1} reset={1.2} value={outline.width} format={(v) => v.toFixed(1)} apply={(d, width) => effect(d, 'outline', { width })} />
            </div>
            <ColorInput store={store} label="Outline colour" testId="outline-color" value={outline.color} apply={(d, color) => effect(d, 'outline', { color })} className="border-ink-600 hover:border-ink-400" />
          </div>
        )}
        <Switch label="Shadow" checked={shadow.enabled} disabled={!subject} onChange={(enabled) => store.edit((d) => effect(d, 'shadow', { enabled }))} testId="toggle-shadow" />
        {shadow.enabled && subject && (
          <div className="mt-1 space-y-1">
            <Slider store={store} label="Opacity" name="shadow-opacity" reset={40} value={shadow.opacity} apply={(d, opacity) => effect(d, 'shadow', { opacity })} />
            <Slider store={store} label="Softness" name="shadow-softness" max={20} step={0.5} reset={4} value={shadow.blur} apply={(d, blur) => effect(d, 'shadow', { blur })} />
            <Slider store={store} label="Offset X" name="shadow-x" min={-20} max={20} step={0.5} value={shadow.offsetX} format={signed} apply={(d, offsetX) => effect(d, 'shadow', { offsetX })} />
            <Slider store={store} label="Offset Y" name="shadow-y" min={-20} max={20} step={0.5} reset={1.5} value={shadow.offsetY} format={signed} apply={(d, offsetY) => effect(d, 'shadow', { offsetY })} />
          </div>
        )}
        {!subject && <Note>Outline and shadow need a subject.</Note>}
      </Fold>

      <Fold title="Canvas" id="canvas" defaultOpen={false}>
        <div className="seg" role="group" aria-label="Aspect ratio">
          {ASPECTS.map((a) => (
            <button key={a.id} type="button" className="!px-1" aria-pressed={doc.aspect === a.id} onClick={() => store.edit((d) => setAspect(d, a.id))} data-testid={a.testId}>
              {a.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn mt-3 w-full" disabled={!subject} aria-pressed={doc.aspect === 'product'} onClick={() => store.edit(productShot)} data-testid="product-shot">
          <Package size={14} /> Product shot
        </button>
        <div className="mt-2">
          <Note>{subject ? 'Square, white, centred, with a soft shadow. Ready for a shop listing.' : 'Product shot needs a subject.'}</Note>
        </div>
      </Fold>

      <Fold title="Export" id="export" defaultOpen>
        <div className="mb-3">
          <Meta rows={[['Output', <span key="dims" data-testid="edit-output-dims">{formatDims(scene.width, scene.height)}</span>], ...(exported?.doc === doc ? ([['File', exported.text]] as [string, string][]) : [])]} />
        </div>
        {scene.width * scene.height > MAX_OUTPUT_PIXELS && (
          <div className="mb-3">
            <Note warn>Above 16.8 MP. Safari may not be able to export this; crop it if the download fails.</Note>
          </div>
        )}
        <ExportControls
          hasAlpha={transparent}
          testId="edit-export"
          onExport={async (format, quality) => {
            store.commit()
            const d = store.live()!
            const blob = await renderFull(d, format, quality)
            downloadBlob(blob, makeFilename(d.name, 'edit', format))
            setExported({ doc: d, text: `${format.replace('image/', '').toUpperCase()} · ${formatBytes(blob.size)}` })
          }}
        />
        <button
          type="button"
          className="group btn mt-3 w-full justify-between border-accent-500/60 text-accent-400 hover:text-accent-400"
          disabled={sending}
          onClick={async () => {
            setSending(true)
            setSendError(null)
            try {
              store.commit()
              const d = store.live()!
              onSendToUpscaler(await renderFull(d, 'image/png'), makeFilename(d.name, 'edit', 'image/png'))
            } catch (e) {
              setSendError(e instanceof Error ? e.message : 'Could not render the image.')
            } finally {
              setSending(false)
            }
          }}
          data-testid="edit-to-upscaler"
        >
          {sending ? 'Rendering…' : 'Upscale this'} <ArrowRight size={14} className="transition-transform duration-300 ease-out group-hover:translate-x-1" />
        </button>
        {sendError && <div className="mt-3"><ErrorNote>{sendError}</ErrorNote></div>}
      </Fold>
    </motion.aside>
  )
}

function LayerRow(p: { label: string; asset: Asset | null; loading: boolean; onAdd: () => void; onFlip: () => void; onRotate: () => void; onRemove: () => void }) {
  const id = p.label.toLowerCase()
  if (!p.asset)
    return (
      <button type="button" className="btn h-11 w-full justify-start border-dashed bg-transparent px-1.5 text-ink-300" onClick={p.onAdd} disabled={p.loading} data-testid={`layer-${id}-add`}>
        <span className="flex h-8 w-8 items-center justify-center text-ink-400">
          <Plus size={14} />
        </span>
        Add {id}
      </button>
    )
  const actions = [
    { label: `Flip ${id}`, icon: FlipHorizontal2, run: p.onFlip },
    { label: `Rotate ${id} 90°`, icon: RotateCw, run: p.onRotate },
    { label: `Replace ${id}`, icon: Replace, run: p.onAdd },
    { label: `Remove ${id}`, icon: Trash2, run: p.onRemove },
  ]
  return (
    <div className="flex h-11 items-center gap-2 rounded-(--radius) border border-ink-700 bg-ink-850 px-1.5" data-testid={`layer-${id}`}>
      <img src={p.asset.thumb} alt="" className="checker h-8 w-8 shrink-0 rounded-[2px] object-contain" />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-[12px] text-ink-100">{p.label}</p>
        <p className="truncate text-[11px] text-ink-400" title={p.asset.name}>
          {p.asset.name}
        </p>
      </div>
      <div className="flex shrink-0">
        {actions.map((a) => (
          <button key={a.label} type="button" className="btn btn-ghost btn-icon h-7 w-7" aria-label={a.label} title={a.label} onClick={a.run} disabled={p.loading}>
            <a.icon size={13} />
          </button>
        ))}
      </div>
    </div>
  )
}

function Swatch({ name, selected, onClick, style, className = '' }: { name: string; selected: boolean; onClick: () => void; style?: React.CSSProperties; className?: string }) {
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={selected}
      title={name}
      onClick={onClick}
      data-testid={`edit-bg-color-${name.toLowerCase()}`}
      className={`aspect-square w-full rounded-[3px] border transition-[transform,box-shadow,border-color] duration-200 ease-out hover:scale-110 active:scale-95 ${className} ${selected ? 'border-accent-400 ring-1 ring-accent-400' : 'border-ink-600 hover:border-ink-400'}`}
      style={style}
    />
  )
}
