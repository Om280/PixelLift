import { useEffect } from 'react'
import { detectType } from '../utils/files'

/** Accept a pasted image while `active`. */
export function usePasteImage(active: boolean, onFile: (f: File) => void) {
  useEffect(() => {
    if (!active) return
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && detectType({ type: i.type }))
      const file = item?.getAsFile()
      if (file) {
        e.preventDefault()
        onFile(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [active, onFile])
}
