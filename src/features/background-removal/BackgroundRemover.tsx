import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Brush, ImagePlus, RotateCcw, Sparkles, X, Zap } from 'lucide-react'
import { CompareView } from '../../components/CompareView'
import { DropZone } from '../../components/DropZone'
import { ExportControls } from '../../components/ExportControls'
import { ErrorNote, Meta, Note, Progress, Section, Swap } from '../../components/ui'
import { usePasteImage } from '../../hooks/usePasteImage'
import { motion } from 'motion/react'
import { stagger } from '../../components/motion'
import { useImageSource } from '../../hooks/useImageSource'
import { useObjectUrl } from '../../hooks/useObjectUrl'
import {
  describeRemovalError,
  isCancelled,
  AI_MODELS,
  preloadModel,
  removeImageBackground,
  type AiModel,
  type RemovalProgress,
} from '../../services/background-removal'
import { DEFAULT_FEATHER, DEFAULT_TOLERANCE } from '../../services/instant-removal'
import type { AlphaMask, BackgroundAnalysis } from '../../services/instant-removal/types'
import { TouchUpEditor } from '../touch-up/TouchUpEditor'
import { ProcessorPicker } from './ProcessorPicker'
import { analyze, applyEditedAlpha, cutoutAlpha, isEmptyCutout, runInstant, sourcePixels, type Cutout, type Method } from './cutout'
import { downloadBlob, exportImage, type Backdrop } from '../../services/image-processing/canvas'
import { ACCEPT_ATTR, formatBytes, formatDims, makeFilename, validateFile, ImageInputError } from '../../utils/files'

const SWATCHES = [
  { name: 'White', color: '#ffffff' },
  { name: 'Black', color: '#000000' },
  { name: 'Paper', color: '#efebe3' },
  { name: 'Stone', color: '#c9c4ba' },
  { name: 'Slate', color: '#7d7f82' },
  { name: 'Graphite', color: '#2f2f2d' },
]

type Status = { kind: 'idle' } | { kind: 'running'; progress?: RemovalProgress } | { kind: 'error'; message: string }

const METHODS: { id: Method; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'instant', label: 'Instant' },
  { id: 'ai', label: 'AI' },
]

const MODEL_KEY = 'pixellift:ai-model'
function savedModel(): AiModel {
  try {
    return localStorage.getItem(MODEL_KEY) === 'best' ? 'best' : 'fast'
  } catch {
    return 'fast' // storage blocked
  }
}

interface Props {
  active: boolean
  onSendToUpscaler: (blob: Blob, name: string) => void
  onSendToEditor: (cutout: Blob, original: Blob, name: string) => void
}

export function BackgroundRemover({ active, onSendToUpscaler, onSendToEditor }: Props) {
  const src = useImageSource()
  const [result, setResult] = useState<Cutout | null>(null)
  const [method, setMethod] = useState<Method>('auto')
  const [aiModel, setAiModel] = useState<AiModel>(savedModel)
  const [analysis, setAnalysis] = useState<BackgroundAnalysis | null>(null)
  const [fallbackNote, setFallbackNote] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ source: ImageData; alpha: AlphaMask } | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [backdrop, setBackdrop] = useState<Backdrop>({ kind: 'none' })
  const [bgError, setBgError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const bgInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)

  const sourceUrl = useObjectUrl(src.source?.blob)
  const resultUrl = useObjectUrl(result?.blob)
  const bgImageUrl = useObjectUrl(backdrop.kind === 'image' ? backdrop.blob : null)

  const running = status.kind === 'running'

  const openFile = useCallback(
    async (file: File) => {
      if (running) return
      abortRef.current?.abort()
      setResult(null)
      setEditing(null)
      setFallbackNote(null)
      setStatus({ kind: 'idle' })
      await src.load(file, file.name)
    },
    [running, src],
  )
  usePasteImage(active, openFile)

  useEffect(() => () => abortRef.current?.abort(), [])

  // Inspect the backdrop as soon as an image arrives (milliseconds, no download) to pick a method.
  const sourceBlob = src.source?.blob
  useEffect(() => {
    if (!sourceBlob) return
    let live = true
    // oxlint-disable-next-line react/set-state-in-effect -- reset before the async analysis of a new image
    setAnalysis(null)
    analyze(sourceBlob).then((a) => live && setAnalysis(a)).catch(() => live && setAnalysis(null))
    return () => {
      live = false
    }
  }, [sourceBlob])

  const useInstant = method === 'instant' || (method === 'auto' && !!analysis?.simple)

  // This photo needs AI: fetch the small model now, while the user looks at it. Best (~190 MB) always waits for a click.
  const needsAi = method === 'ai' || (method === 'auto' && analysis?.simple === false)
  useEffect(() => {
    if (sourceBlob && needsAi && aiModel === 'fast') void preloadModel('fast')
  }, [sourceBlob, needsAi, aiModel])

  const chooseModel = (m: AiModel) => {
    setAiModel(m)
    try {
      localStorage.setItem(MODEL_KEY, m)
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }

  const runAi = async (blob: Blob, model = aiModel) => {
    const ac = new AbortController()
    abortRef.current = ac
    setStatus({ kind: 'running' })
    try {
      const r = await removeImageBackground(blob, (p) => setStatus({ kind: 'running', progress: p }), ac.signal, model)
      if (await isEmptyCutout(r.blob)) throw new Error(`${AI_MODELS[model].label} AI found no clear subject in this image.`)
      setResult({ ...r, method: 'ai' })
      setStatus({ kind: 'idle' })
    } catch (e) {
      setStatus(isCancelled(e) ? { kind: 'idle' } : { kind: 'error', message: describeRemovalError(e) })
    }
  }

  const run = async (force?: Method) => {
    if (!src.source) return
    const blob = src.source.blob
    setFallbackNote(null)
    if ((force ?? (useInstant ? 'instant' : 'ai')) === 'ai') return runAi(blob)
    setStatus({ kind: 'running' })
    try {
      const a = analysis ?? (await analyze(blob))
      const r = await runInstant(blob, a.bgColor, DEFAULT_TOLERANCE, DEFAULT_FEATHER)
      if (!r.trustworthy && method === 'auto') {
        setFallbackNote('The instant result looked unreliable for this image, so the AI model was used instead.')
        return runAi(blob)
      }
      setResult(r)
      setStatus({ kind: 'idle' })
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : 'Instant removal failed.' })
    }
  }

  // Live re-run when the instant sliders move (cheap enough to follow the slider).
  const tuneSeq = useRef(0)
  const tune = async (tolerance: number, feather: number) => {
    if (!src.source || result?.method !== 'instant') return
    const seq = ++tuneSeq.current
    const r = await runInstant(src.source.blob, result.bgColor, tolerance, feather)
    if (seq === tuneSeq.current) setResult(r) // drop stale results from earlier slider positions
  }

  const openTouchUp = async () => {
    if (!src.source || !result) return
    const [source, alpha] = await Promise.all([sourcePixels(src.source.blob), cutoutAlpha(result)])
    setEditing({ source, alpha })
  }

  const clearAll = () => {
    abortRef.current?.abort()
    setResult(null)
    setEditing(null)
    setStatus({ kind: 'idle' })
    setBackdrop({ kind: 'none' })
    src.clear()
  }

  if (!src.source || !sourceUrl) {
    return (
      <DropZone
        title="Lift the subject. Leave the background."
        description="Simple backdrops are removed instantly. Anything else goes to an AI model that runs on this device."
        onFile={openFile}
        busy={src.loading}
        error={src.error}
        testId="bg-dropzone"
        footnote="Your image is processed on this device and never uploaded. When a photo needs AI, the model downloads once and is then cached by your browser."
      />
    )
  }

  const s = src.source
  const backdropStyle =
    backdrop.kind === 'color'
      ? { background: backdrop.color }
      : backdrop.kind === 'image' && bgImageUrl
        ? { background: `center / cover no-repeat url("${bgImageUrl}")` }
        : undefined

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(360px,62vh)_auto] lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-1">
      <div className="min-h-0 border-ink-700 lg:border-r">
        {editing && result ? (
          <TouchUpEditor
            source={editing.source}
            alpha={editing.alpha}
            onCancel={() => setEditing(null)}
            onApply={async (alpha) => {
              setEditing(null)
              setResult(await applyEditedAlpha(result, s.blob, alpha))
            }}
          />
        ) : (
        <CompareView
          before={sourceUrl}
          after={resultUrl}
          width={s.width}
          height={s.height}
          beforeLabel="Original"
          afterLabel="Cutout"
          afterBackdrop={backdropStyle}
          footer={formatDims(s.width, s.height)}
        />
        )}
      </div>

      <motion.aside className="min-h-0 overflow-y-auto bg-ink-900" aria-label="Background remover controls" variants={stagger} initial="hidden" animate="show">
        <Section
          title="Source"
          aside={
            <div className="flex gap-1">
              <button type="button" className="btn btn-ghost h-6 px-1.5 text-[11.5px]" onClick={() => replaceInput.current?.click()} disabled={running}>
                Replace
              </button>
              <button type="button" className="btn btn-ghost btn-icon h-6 w-6" aria-label="Clear image" onClick={clearAll} data-testid="clear">
                <X size={13} />
              </button>
            </div>
          }
        >
          <p className="mb-2 truncate text-[12.5px] text-ink-100" title={s.name}>
            {s.name}
          </p>
          <Meta rows={[['Dimensions', formatDims(s.width, s.height)], ['File size', formatBytes(s.size)]]} />
          <input
            ref={replaceInput}
            type="file"
            accept={ACCEPT_ATTR}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) openFile(f)
              e.target.value = ''
            }}
          />
          {src.error && <div className="mt-3"><ErrorNote>{src.error}</ErrorNote></div>}
        </Section>

        <Section title="Remove background">
          <div className="mb-4">
            <div className="seg" role="group" aria-label="Removal method">
              {METHODS.map((m) => (
                <button key={m.id} type="button" aria-pressed={method === m.id} disabled={running} onClick={() => setMethod(m.id)} data-testid={`method-${m.id}`}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className="mt-2" data-testid="method-note">
              <Note warn={method === 'instant' && analysis !== null && !analysis.simple}>
                {method === 'ai'
                  ? 'AI model, on this device. Best for people, hair and busy scenes.'
                  : !analysis
                    ? 'Checking the backdrop…'
                    : method === 'instant'
                      ? analysis.simple
                        ? `${analysis.reason}. Removed by colour, instantly, with no download.`
                        : `${analysis.reason}. Instant removal works best on plain backdrops; the AI will likely do better.`
                      : analysis.simple
                        ? `${analysis.reason}: instant removal, no download needed.`
                        : `${analysis.reason}: the AI model will be used.`}
              </Note>
            </div>
          </div>
          {!useInstant && (
            <div className="mb-4">
              <div className="mb-2 text-[12px] text-ink-300">AI model</div>
              <div className="seg" role="group" aria-label="AI model">
                {(['fast', 'best'] as const).map((m) => (
                  <button key={m} type="button" aria-pressed={aiModel === m} disabled={running} onClick={() => chooseModel(m)} data-testid={`model-${m}`}>
                    {AI_MODELS[m].label}
                  </button>
                ))}
              </div>
              <div className="mt-2" data-testid="model-note">
                <Note>
                  {aiModel === 'fast'
                    ? 'U²-Net-p: under 10 MB to download, once. Quick and good on most photos; can thin out dark clothing or fur.'
                    : 'BiRefNet: the cleanest edges. Downloads up to ~190 MB once, then stays on this device.'}
                </Note>
              </div>
            </div>
          )}
          {!useInstant && aiModel === 'best' && <ProcessorPicker disabled={running} result={result?.method === 'ai' && result.model === 'best' ? result : null} />}
          <Swap k={running ? 'running' : 'idle'}>
          {running ? (
            <div className="space-y-3">
              <RemovalStatus progress={status.progress} model={aiModel} />
              <button type="button" className="btn w-full" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button type="button" className="btn btn-primary w-full" onClick={() => run()} disabled={!!editing} data-testid="remove-bg">
                {useInstant ? <Zap size={14} /> : <Sparkles size={14} />} {result ? 'Run again' : 'Remove background'}
              </button>
              {status.kind === 'error' && <ErrorNote>{status.message}</ErrorNote>}
              {fallbackNote && <Note>{fallbackNote}</Note>}
              {result ? (
                <Meta
                  rows={[
                    ['Output', `${formatDims(result.width, result.height)} PNG`],
                    ['Size', formatBytes(result.blob.size)],
                    ...(result.method === 'ai' ? ([['Model', `${AI_MODELS[result.model].label} · ${AI_MODELS[result.model].name}`]] as [string, string][]) : []),
                    [
                      'Ran on',
                      result.method === 'instant'
                        ? 'Instant (colour-based)'
                        : result.provider === 'webgpu'
                          ? 'GPU (WebGPU)'
                          : `CPU · ${result.threads > 1 ? `${result.threads} threads` : '1 thread'}`,
                    ],
                    ['Time', result.durationMs < 1000 ? `${Math.max(1, Math.round(result.durationMs))} ms` : `${(result.durationMs / 1000).toFixed(1)} s`],
                    ...(result.edited ? ([['Touched up', 'Yes']] as [string, string][]) : []),
                  ]}
                />
              ) : (
                !useInstant && (
                  <Note>The model comes from Hugging Face the first time and is cached. Your image is not sent anywhere.</Note>
                )
              )}
              {result?.method === 'ai' && result.model === 'fast' && (
                <button
                  type="button"
                  className="btn w-full"
                  disabled={!!editing}
                  data-testid="use-best"
                  onClick={() => {
                    chooseModel('best')
                    if (src.source) void runAi(src.source.blob, 'best')
                  }}
                >
                  <Sparkles size={14} /> Improve with Best AI
                </button>
              )}
              {result?.method === 'instant' && (
                <InstantTuning key={result.edited ? 'edited' : 'live'} result={result} onChange={tune} onUseAi={() => run('ai')} disabled={!!editing} />
              )}
            </div>
          )}
          </Swap>
        </Section>

        {result && (
          <Section title="Touch up">
            <button type="button" className="btn w-full" onClick={openTouchUp} disabled={!!editing || running} data-testid="touch-up">
              <Brush size={14} /> {editing ? 'Editing…' : 'Erase or restore areas'}
            </button>
            <div className="mt-2">
              <Note>Brush and magic wand to fix stray background or restore parts of the subject. Undo with Ctrl+Z.</Note>
            </div>
          </Section>
        )}

        {result && (
          <>
            <Section title="Backdrop preview">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Backdrop">
                <Swatch label="Transparent" selected={backdrop.kind === 'none'} onClick={() => setBackdrop({ kind: 'none' })} className="checker" />
                {SWATCHES.map((sw) => (
                  <Swatch
                    key={sw.color}
                    label={sw.name}
                    selected={backdrop.kind === 'color' && backdrop.color === sw.color}
                    onClick={() => setBackdrop({ kind: 'color', color: sw.color })}
                    style={{ background: sw.color }}
                  />
                ))}
                <label
                  className={`relative h-7 w-7 cursor-pointer overflow-hidden rounded-[3px] border ${backdrop.kind === 'color' && !SWATCHES.some((x) => x.color === backdrop.color) ? 'border-accent-400 ring-1 ring-accent-400' : 'border-ink-600'}`}
                  title="Custom colour"
                  style={{ background: 'conic-gradient(#8db2ee,#c9c4ba,#7d7f82,#2f2f2d,#8db2ee)' }}
                >
                  <span className="sr-only">Custom colour</span>
                  <input
                    type="color"
                    className="absolute inset-0 cursor-pointer opacity-0"
                    value={backdrop.kind === 'color' ? backdrop.color : '#5e8fdc'}
                    onChange={(e) => setBackdrop({ kind: 'color', color: e.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className={`btn btn-icon h-7 w-7 ${backdrop.kind === 'image' ? 'border-accent-400' : ''}`}
                  aria-label="Use an image as backdrop"
                  title="Image backdrop"
                  onClick={() => bgInput.current?.click()}
                >
                  <ImagePlus size={14} />
                </button>
                <input
                  ref={bgInput}
                  type="file"
                  accept={ACCEPT_ATTR}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    try {
                      validateFile(f)
                      setBgError(null)
                      setBackdrop({ kind: 'image', blob: f })
                    } catch (err) {
                      setBgError(err instanceof ImageInputError ? err.message : 'Could not use that image.')
                    }
                  }}
                />
              </div>
              {bgError && <div className="mt-3"><ErrorNote>{bgError}</ErrorNote></div>}
              <div className="mt-3">
                <Note>The backdrop is only applied to the composite export. The cutout PNG always stays transparent.</Note>
              </div>
            </Section>

            <Section title="Export">
              <div className="space-y-4">
                <button
                  type="button"
                  className="btn btn-primary w-full"
                  data-testid="download-cutout"
                  onClick={() => downloadBlob(result.blob, makeFilename(s.name, 'cutout', 'image/png'))}
                >
                  Download transparent PNG
                </button>
                {backdrop.kind !== 'none' && (
                  <div>
                    <p className="label mb-2">Composite with backdrop</p>
                    <ExportControls
                      hasAlpha={false}
                      label="Download"
                      testId="download-composite"
                      onExport={async (format, quality) => {
                        const blob = await exportImage(result.blob, format, { quality, backdrop })
                        downloadBlob(blob, makeFilename(s.name, 'composite', format))
                      }}
                    />
                  </div>
                )}
              </div>
            </Section>

            <Section title="Next">
              <button
                type="button"
                className="group btn mb-2 w-full justify-between border-accent-500/60 text-accent-400 hover:text-accent-400"
                onClick={() => onSendToEditor(result.blob, s.blob, s.name)}
                data-testid="send-to-editor"
              >
                Edit this cutout <ArrowRight size={14} className="transition-transform duration-300 ease-out group-hover:translate-x-1" />
              </button>
              <button
                type="button"
                className="group btn w-full justify-between border-accent-500/60 text-accent-400 hover:text-accent-400"
                onClick={() => onSendToUpscaler(result.blob, makeFilename(s.name, 'cutout', 'image/png'))}
                data-testid="send-to-upscaler"
              >
                Upscale this cutout <ArrowRight size={14} className="transition-transform duration-300 ease-out group-hover:translate-x-1" />
              </button>
              <div className="mt-2">
                <Note>Edit places it on a new background; the upscaler enlarges it. Transparency is preserved in both.</Note>
              </div>
            </Section>

            <div className="px-4 py-3">
              <button type="button" className="btn btn-ghost h-7 px-2 text-[12px]" onClick={() => { setResult(null); setEditing(null); setBackdrop({ kind: 'none' }) }} data-testid="reset">
                <RotateCcw size={13} /> Reset to original
              </button>
            </div>
          </>
        )}
      </motion.aside>
    </div>
  )
}

function InstantTuning({
  result,
  onChange,
  onUseAi,
  disabled,
}: {
  result: Extract<Cutout, { method: 'instant' }>
  onChange: (tolerance: number, feather: number) => void
  onUseAi: () => void
  disabled: boolean
}) {
  const [tol, setTol] = useState(result.tolerance)
  const [fea, setFea] = useState(result.feather)
  const timer = useRef<number>(undefined)
  const update = (t: number, f: number) => {
    setTol(t)
    setFea(f)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => onChange(t, f), 60)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <div className="space-y-2.5 pt-1">
      {!result.trustworthy && <Note warn>This result may have removed part of the subject. Try a lower tolerance, or use the AI.</Note>}
      {result.edited && <Note>Moving a slider recomputes the cutout and replaces your touch-up edits.</Note>}
      <Slider label="Tolerance" value={tol} min={0} max={100} step={1} disabled={disabled} onChange={(v) => update(v, fea)} testId="tolerance" />
      <Slider label="Edge softness" value={fea} min={0} max={8} step={0.5} disabled={disabled} onChange={(v) => update(tol, v)} testId="feather" />
      <button type="button" className="btn w-full" onClick={onUseAi} disabled={disabled} data-testid="use-ai">
        <Sparkles size={14} /> Not right? Use the AI instead
      </button>
    </div>
  )
}

function Slider(p: { label: string; value: number; min: number; max: number; step: number; disabled?: boolean; onChange: (v: number) => void; testId: string }) {
  return (
    <label className="flex items-center gap-3 text-[12px] text-ink-300">
      <span className="w-24 shrink-0">{p.label}</span>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        disabled={p.disabled}
        onChange={(e) => p.onChange(Number(e.target.value))}
        className="flex-1 accent-accent-500"
        data-testid={p.testId}
      />
      <span className="w-8 text-right font-mono text-[11px] text-ink-100">{p.value}</span>
    </label>
  )
}

function RemovalStatus({ progress, model }: { progress?: RemovalProgress; model: AiModel }) {
  if (!progress) return <Progress label="Starting…" />
  if (progress.stage === 'downloading')
    return (
      <Progress
        label={progress.message.replace('…', '')}
        value={progress.progress}
        detail={`Downloading the ${AI_MODELS[model].label} AI model (one time, ${model === 'best' ? 'up to ~190 MB' : 'under 10 MB'}). Your image stays on this device.`}
      />
    )
  // bg0 reports fixed checkpoints during inference, not continuous progress, so don't fake a bar.
  return <Progress label={progress.message} detail={progress.stage === 'processing' ? 'Running the segmentation model locally. Large images can take a while on CPU.' : undefined} />
}

function Swatch({ label, selected, onClick, style, className = '' }: { label: string; selected: boolean; onClick: () => void; style?: React.CSSProperties; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      title={label}
      onClick={onClick}
      className={`h-7 w-7 rounded-[3px] border transition-[transform,box-shadow,border-color] duration-200 ease-out hover:scale-110 active:scale-95 ${className} ${selected ? 'border-accent-400 ring-1 ring-accent-400' : 'border-ink-600 hover:border-ink-400'}`}
      style={style}
    />
  )
}
