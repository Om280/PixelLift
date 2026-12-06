import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { supportsWebpExport, type ExportFormat } from '../services/image-processing/canvas'
import { Note } from './ui'

const LABEL: Record<ExportFormat, string> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' }

interface Props {
  onExport: (format: ExportFormat, quality: number) => Promise<void>
  hasAlpha: boolean
  /** Shown on the button, e.g. "Download". */
  label?: string
  testId?: string
}

export function ExportControls({ onExport, hasAlpha, label = 'Download', testId }: Props) {
  const [format, setFormat] = useState<ExportFormat>('image/png')
  const [quality, setQuality] = useState(0.92)
  const [webp, setWebp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supportsWebpExport().then(setWebp)
  }, [])

  const formats: ExportFormat[] = webp ? ['image/png', 'image/jpeg', 'image/webp'] : ['image/png', 'image/jpeg']
  const lossy = format !== 'image/png'

  return (
    <div className="space-y-3">
      <div className="seg" role="group" aria-label="Export format">
        {formats.map((f) => (
          <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)}>
            {LABEL[f]}
          </button>
        ))}
      </div>
      {lossy && (
        <label className="flex items-center gap-3 text-[12px] text-ink-300">
          Quality
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.01}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="flex-1 accent-accent-500"
          />
          <span className="w-8 text-right font-mono text-[11px] text-ink-100">{Math.round(quality * 100)}</span>
        </label>
      )}
      {hasAlpha && format === 'image/jpeg' && <Note warn>JPEG has no transparency. Transparent areas will be filled with white.</Note>}
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={busy}
        data-testid={testId}
        onClick={async () => {
          setBusy(true)
          setError(null)
          try {
            await onExport(format, quality)
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Export failed.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <Download size={14} /> {busy ? 'Encoding…' : `${label} ${LABEL[format]}`}
      </button>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </div>
  )
}
