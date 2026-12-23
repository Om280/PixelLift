// Shared contract between the Edit tool and the app shell.

/** A cutout sent over from the background remover, together with the photo it was cut from. */
export interface EditHandoff {
  id: number
  cutout: Blob
  original: Blob
  /** Original file name, for naming exports. */
  name: string
}

export interface EditToolProps {
  /** The Edit tab is in front (tools stay mounted; only the active one handles paste and shortcuts). */
  active: boolean
  handoff: EditHandoff | null
  onSendToUpscaler: (blob: Blob, name: string) => void
}
