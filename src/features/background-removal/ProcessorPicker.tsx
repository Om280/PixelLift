import { useState } from 'react'
import { Cpu, Zap } from 'lucide-react'
import { Note } from '../../components/ui'
import { getProcessorInfo, getProcessorPref, setProcessorPref, type CutoutResult, type Processor } from '../../services/background-removal'

const OPTIONS: { id: Processor; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'gpu', label: 'GPU' },
  { id: 'cpu', label: 'CPU' },
]

/** Lets the user prefer WebGPU or WebAssembly, with an honest note about what will happen. */
export function ProcessorPicker({ disabled, result }: { disabled: boolean; result: CutoutResult | null }) {
  const [pref, setPref] = useState<Processor>(getProcessorPref)
  const info = getProcessorInfo()
  const pendingReload = info.active !== null && info.active !== pref

  const choose = (p: Processor) => {
    setProcessorPref(p)
    setPref(p)
  }

  let note: { text: string; warn?: boolean }
  if (pendingReload) note = { text: 'The model is already loaded on this page. Reload the page to switch processor (this clears the current image).', warn: true }
  else if (pref !== 'cpu' && !info.webgpu) note = { text: 'This browser has no WebGPU, so the CPU (WebAssembly) is used.', warn: pref === 'gpu' }
  else if (pref === 'gpu' && result?.provider === 'wasm')
    note = { text: 'WebGPU returned an invalid mask on this GPU, so the CPU was used. Some GPU drivers mis-run this model.', warn: true }
  else if (pref === 'auto' && info.gpuFailedBefore)
    note = { text: 'WebGPU gave an invalid result on this device before, so Auto uses the CPU. Choose GPU to retry it.' }
  else if (pref === 'cpu') note = { text: `Runs on the CPU with ${info.cpuThreads} thread${info.cpuThreads > 1 ? 's' : ''}. Slower, but works everywhere.` }
  else note = { text: 'Uses the GPU through WebGPU, falling back to the CPU if the GPU result fails its check.' }

  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[12px] text-ink-300">
          {pref === 'cpu' ? <Cpu size={13} /> : <Zap size={13} />} Processor
        </span>
      </div>
      <div className="seg" role="group" aria-label="Processor">
        {OPTIONS.map((o) => (
          <button key={o.id} type="button" aria-pressed={pref === o.id} disabled={disabled} onClick={() => choose(o.id)} data-testid={`processor-${o.id}`}>
            {o.label}
          </button>
        ))}
      </div>
      <div className="mt-2">
        <Note warn={note.warn}>
          {note.text}
          {pendingReload && (
            <>
              {' '}
              <button type="button" className="text-accent-400 underline underline-offset-2" onClick={() => location.reload()}>
                Reload now
              </button>
            </>
          )}
        </Note>
      </div>
    </div>
  )
}
