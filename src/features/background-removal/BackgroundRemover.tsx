import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, ImagePlus, RotateCcw, Sparkles, X } from 'lucide-react'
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
  removeImageBackground,
  type CutoutResult,
  type RemovalProgress,
} from '../../services/background-removal'
import { ProcessorPicker } from './ProcessorPicker'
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

interface Props {
  active: boolean
  onSendToUpscaler: (blob: Blob, name: string) => void
}

export function BackgroundRemover({ active, onSendToUpscaler }: Props) {
  const src = useImageSource()
  const [result, setResult] = useState<CutoutResult | null>(null)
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
      setStatus({ kind: 'idle' })
      await src.load(file, file.name)
    },
    [running, src],
  )
  usePasteImage(active, openFile)

  useEffect(() => () => abortRef.current?.abort(), [])

  const run = async () => {
    if (!src.source) return
    const ac = new AbortController()
    abortRef.current = ac
    setStatus({ kind: 'running' })
    try {
      const r = await removeImageBackground(src.source.blob, (p) => setStatus({ kind: 'running', progress: p }), ac.signal)
      setResult(r)
      setStatus({ kind: 'idle' })
    } catch (e) {
      setStatus(isCancelled(e) ? { kind: 'idle' } : { kind: 'error', message: describeRemovalError(e) })
    }
  }

  const clearAll = () => {
    abortRef.current?.abort()
    setResult(null)
    setStatus({ kind: 'idle' })
    setBackdrop({ kind: 'none' })
    src.clear()
  }

  if (!src.source || !sourceUrl) {
    return (
      <DropZone
        title="Lift the subject. Leave the background."
        description="BiRefNet segmentation finds the subject and returns a clean transparent PNG at full resolution."
        onFile={openFile}
        busy={src.loading}
        error={src.error}
        testId="bg-dropzone"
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
          <ProcessorPicker disabled={running} result={result} />
          <Swap k={running ? 'running' : 'idle'}>
          {running ? (
            <div className="space-y-3">
              <RemovalStatus progress={status.progress} />
              <button type="button" className="btn w-full" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button type="button" className="btn btn-primary w-full" onClick={run} data-testid="remove-bg">
                <Sparkles size={14} /> {result ? 'Run again' : 'Remove background'}
              </button>
              {status.kind === 'error' && <ErrorNote>{status.message}</ErrorNote>}
              {result ? (
                <Meta
                  rows={[
                    ['Output', `${formatDims(result.width, result.height)} PNG`],
                    ['Size', formatBytes(result.blob.size)],
                    ['Ran on', result.provider === 'webgpu' ? 'GPU (WebGPU)' : `CPU · ${result.threads > 1 ? `${result.threads} threads` : '1 thread'}`],
                    ['Time', `${(result.durationMs / 1000).toFixed(1)} s`],
                  ]}
                />
              ) : (
                <Note>First run downloads the BiRefNet model (up to ~190 MB) from Hugging Face; it is cached for next time. Your image is not sent anywhere.</Note>
              )}
            </div>
          )}
          </Swap>
        </Section>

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
                className="group btn w-full justify-between border-accent-500/60 text-accent-400 hover:text-accent-400"
                onClick={() => onSendToUpscaler(result.blob, makeFilename(s.name, 'cutout', 'image/png'))}
                data-testid="send-to-upscaler"
              >
                Upscale this cutout <ArrowRight size={14} className="transition-transform duration-300 ease-out group-hover:translate-x-1" />
              </button>
              <div className="mt-2">
                <Note>Sends the transparent PNG straight to the upscaler. Transparency is preserved.</Note>
              </div>
            </Section>

            <div className="px-4 py-3">
              <button type="button" className="btn btn-ghost h-7 px-2 text-[12px]" onClick={() => { setResult(null); setBackdrop({ kind: 'none' }) }} data-testid="reset">
                <RotateCcw size={13} /> Reset to original
              </button>
            </div>
          </>
        )}
      </motion.aside>
    </div>
  )
}

function RemovalStatus({ progress }: { progress?: RemovalProgress }) {
  if (!progress) return <Progress label="Starting…" />
  if (progress.stage === 'downloading')
    return (
      <Progress
        label={progress.message.replace('…', '')}
        value={progress.progress}
        detail="Downloading the AI model (one time, up to ~190 MB). Your image stays on this device."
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
