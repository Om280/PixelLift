import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Scissors, Sparkles, X } from 'lucide-react'
import { CompareView } from '../../components/CompareView'
import { DropZone } from '../../components/DropZone'
import { ExportControls } from '../../components/ExportControls'
import { ErrorNote, Meta, Note, Progress, Section, Swap } from '../../components/ui'
import { usePasteImage } from '../../hooks/usePasteImage'
import { motion } from 'motion/react'
import { stagger } from '../../components/motion'
import { useImageSource } from '../../hooks/useImageSource'
import { useObjectUrl } from '../../hooks/useObjectUrl'
import { downloadBlob, exportImage } from '../../services/image-processing/canvas'
import { upscaleImage, type UpscalePhase, type UpscaleResult } from '../../services/upscaling'
import { ACCEPT_ATTR, formatBytes, formatDims, makeFilename } from '../../utils/files'
import { SCALES, checkScale, outputDims, type Scale } from '../../utils/upscale-limits'

export interface Handoff {
  id: number
  blob: Blob
  name: string
  /** Tool it came from, as shown to the user. */
  from: string
}

type Status =
  | { kind: 'idle' }
  | { kind: 'running'; phase: UpscalePhase; progress: number }
  | { kind: 'error'; message: string }

const PHASE_LABEL: Record<UpscalePhase, string> = {
  decoding: 'Reading image',
  loading: 'Loading ESRGAN-Slim model',
  upscaling: 'Upscaling',
  compositing: 'Recombining transparency & encoding',
}

export function ImageUpscaler({ active, handoff }: { active: boolean; handoff: Handoff | null }) {
  const src = useImageSource()
  const [scale, setScale] = useState<Scale>(2)
  const [result, setResult] = useState<(UpscaleResult & { scale: Scale }) | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const abortRef = useRef<AbortController | null>(null)
  const replaceInput = useRef<HTMLInputElement>(null)

  const sourceUrl = useObjectUrl(src.source?.blob)
  const resultUrl = useObjectUrl(result?.blob)
  const running = status.kind === 'running'

  const openFile = useCallback(
    async (file: Blob, name: string, sentFrom?: string) => {
      abortRef.current?.abort()
      setResult(null)
      setStatus({ kind: 'idle' })
      const loaded = await src.load(file, name, { sentFrom })
      if (loaded) {
        // Pick the largest default ≤ 2× that fits the memory limit.
        const firstOk = SCALES.find((sc) => checkScale(loaded.width, loaded.height, sc).ok)
        setScale(firstOk ?? 2)
      }
    },
    [src],
  )
  const onPick = useCallback((f: File) => void openFile(f, f.name), [openFile])
  usePasteImage(active, onPick)

  // Image handed over from another tool.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- async decode of an incoming cutout
    if (handoff) void openFile(handoff.blob, handoff.name, handoff.from)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to a new handoff id
  }, [handoff?.id])

  useEffect(() => () => abortRef.current?.abort(), [])

  const run = async () => {
    if (!src.source) return
    const ac = new AbortController()
    abortRef.current = ac
    setStatus({ kind: 'running', phase: 'decoding', progress: 0 })
    try {
      const r = await upscaleImage(
        src.source.blob,
        scale,
        {
          onPhase: (phase) => setStatus((st) => ({ kind: 'running', phase, progress: st.kind === 'running' ? st.progress : 0 })),
          onProgress: (progress) => setStatus({ kind: 'running', phase: 'upscaling', progress }),
        },
        ac.signal,
      )
      setResult({ ...r, scale })
      setStatus({ kind: 'idle' })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setStatus({ kind: 'idle' })
      else setStatus({ kind: 'error', message: describeError(e) })
    }
  }

  const clearAll = () => {
    abortRef.current?.abort()
    setResult(null)
    setStatus({ kind: 'idle' })
    src.clear()
  }

  if (!src.source || !sourceUrl) {
    return (
      <DropZone
        title="More pixels, estimated by a neural network."
        description="ESRGAN-Slim enlarges images 2×, 3× or 4×, synthesising plausible detail instead of simply stretching pixels."
        onFile={onPick}
        busy={src.loading}
        error={src.error}
        testId="up-dropzone"
      />
    )
  }

  const s = src.source
  const target = outputDims(s.width, s.height, scale)
  const check = checkScale(s.width, s.height, scale)
  const view = result ? { w: result.width, h: result.height } : { w: s.width, h: s.height }

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(360px,62vh)_auto] lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-1">
      <div className="min-h-0 border-ink-700 lg:border-r">
        <CompareView
          before={sourceUrl}
          after={resultUrl}
          width={view.w}
          height={view.h}
          beforeLabel={`Original · ${formatDims(s.width, s.height)}`}
          afterLabel={result ? `${result.scale}× AI · ${formatDims(result.width, result.height)}` : 'After'}
          footer={result ? `${formatDims(s.width, s.height)} → ${formatDims(result.width, result.height)}` : formatDims(s.width, s.height)}
        />
      </div>

      <motion.aside className="min-h-0 overflow-y-auto bg-ink-900" aria-label="Upscaler controls" variants={stagger} initial="hidden" animate="show">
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
          {s.sentFrom && (
            <p className="mb-2 inline-flex items-center gap-1.5 rounded-[3px] bg-accent-900/60 px-1.5 py-0.5 text-[11px] text-accent-400" data-testid="from-cutout">
              <Scissors size={11} /> From {s.sentFrom}
            </p>
          )}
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
              if (f) onPick(f)
              e.target.value = ''
            }}
          />
          {src.error && <div className="mt-3"><ErrorNote>{src.error}</ErrorNote></div>}
        </Section>

        <Section title="Scale">
          <div className="seg" role="group" aria-label="Scale factor">
            {SCALES.map((sc) => {
              const c = checkScale(s.width, s.height, sc)
              return (
                <button
                  key={sc}
                  type="button"
                  aria-pressed={scale === sc}
                  disabled={running || !c.ok}
                  title={c.ok ? undefined : c.reason}
                  onClick={() => setScale(sc)}
                  data-testid={`scale-${sc}`}
                >
                  {sc}×
                </button>
              )
            })}
          </div>
          <div className="mt-3">
            <Meta rows={[['Output', <span key="o" data-testid="projected-dims">{formatDims(target.width, target.height)}</span>], ['Megapixels', `${((target.width * target.height) / 1e6).toFixed(1)} MP`]]} />
          </div>
          {!check.ok && <div className="mt-3"><Note warn>{check.reason} Choose a smaller scale or a smaller image.</Note></div>}
          {check.ok && check.warn && (
            <div className="mt-3">
              <Note warn>Large output. This can take several minutes and use over a gigabyte of memory. Close other tabs if the browser struggles.</Note>
            </div>
          )}
        </Section>

        <Section title="Upscale">
          <Swap k={running ? 'running' : 'idle'}>
          {running ? (
            <div className="space-y-3">
              <Progress
                label={PHASE_LABEL[status.phase]}
                value={status.phase === 'upscaling' ? status.progress : undefined}
                detail={status.phase === 'loading' ? 'Model weights (~0.9 MB) are served by this site and cached.' : status.phase === 'upscaling' ? 'Processing in 128 px tiles. The first run on a device also compiles GPU shaders and is much slower than later runs.' : undefined}
              />
              <button type="button" className="btn w-full" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button type="button" className="btn btn-primary w-full" onClick={run} disabled={!check.ok} data-testid="upscale">
                <Sparkles size={14} /> Upscale {scale}×
              </button>
              {status.kind === 'error' && <ErrorNote>{status.message}</ErrorNote>}
              {result && (
                <Meta
                  rows={[
                    ['Result', <span key="r" data-testid="result-dims">{formatDims(result.width, result.height)}</span>],
                    ['PNG size', formatBytes(result.blob.size)],
                    ['Alpha', result.preservedAlpha ? 'Preserved' : 'None (opaque)'],
                    ['Backend', backendLabel(result.backend)],
                    ['Time', `${(result.durationMs / 1000).toFixed(1)} s`],
                  ]}
                />
              )}
              {result?.backend === 'cpu' && <Note warn>WebGL is unavailable, so the model ran on the CPU. Expect it to be slow.</Note>}
              <Note>AI upscaling estimates plausible detail. It cannot recover information that was never captured in the original.</Note>
            </div>
          )}
          </Swap>
        </Section>

        {result && (
          <>
            <Section title="Export">
              <ExportControls
                hasAlpha={result.preservedAlpha}
                testId="download-upscaled"
                onExport={async (format, quality) => {
                  const blob = await exportImage(result.blob, format, {
                    quality,
                    backdrop: format === 'image/jpeg' ? { kind: 'color', color: '#ffffff' } : undefined,
                  })
                  downloadBlob(blob, makeFilename(s.name, `${result.scale}x`, format))
                }}
              />
            </Section>
            <div className="px-4 py-3">
              <button type="button" className="btn btn-ghost h-7 px-2 text-[12px]" onClick={() => setResult(null)} data-testid="reset">
                <RotateCcw size={13} /> Reset to original
              </button>
            </div>
          </>
        )}
      </motion.aside>
    </div>
  )
}

function backendLabel(b: string) {
  return b === 'webgl' ? 'GPU (WebGL)' : b === 'webgpu' ? 'GPU (WebGPU)' : b === 'cpu' ? 'CPU' : b
}

function describeError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  if (/memory|allocate|OOM|context lost/i.test(msg)) return 'The browser ran out of GPU or system memory. Try a smaller scale or image.'
  return msg || 'Upscaling failed.'
}
