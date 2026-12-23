import { forwardRef } from 'react'
import { X } from 'lucide-react'

export const AboutDialog = forwardRef<HTMLDialogElement>(function AboutDialog(_, ref) {
  return (
    <dialog
      ref={ref}
      className="m-auto w-[min(560px,calc(100vw-24px))] rounded-(--radius) border border-ink-600 bg-ink-850 p-0 text-ink-100"
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
        <h2 className="font-display text-[18px]">About PixelLift</h2>
        <form method="dialog">
          <button className="btn btn-ghost btn-icon" aria-label="Close">
            <X size={15} />
          </button>
        </form>
      </div>
      <div className="max-h-[70vh] space-y-5 overflow-y-auto px-5 py-4 text-[12.5px] leading-relaxed text-ink-300">
        <section>
          <h3 className="label mb-1.5">Privacy</h3>
          <p>
            Images are decoded, processed and encoded inside this browser tab. They are never uploaded, logged or stored, and they
            are gone when you close the tab. There is no analytics.
          </p>
        </section>
        <section>
          <h3 className="label mb-1.5">Model downloads</h3>
          <p>
            Downloading a model is not the same as uploading your image. AI background removal fetches
            its model from Hugging Face: Fast (U²-Net-p, about 5 MB) starts when you add a photo that needs it, and Best
            (BiRefNet-lite, about 100–190 MB depending on the processor) only when you run it. Relight fetches a depth model (Depth Anything V2 Small, 27 MB) when you first use it. The ONNX Runtime WebAssembly runtime
            comes from the jsDelivr CDN. They are cached by the browser. The ESRGAN-Slim upscaling weights (about 0.9 MB
            per scale) are served by this site. Offline use only works after these have been cached.
          </p>
        </section>
        <section>
          <h3 className="label mb-1.5">Hardware</h3>
          <p>
            The Fast and depth models run on the CPU. Best tries WebGPU and falls back to the CPU if WebGPU is missing or gives a bad result. The
            upscaler runs on WebGL where available. Each result shows what it actually ran on.
          </p>
        </section>
        <section>
          <h3 className="label mb-1.5">Credits</h3>
          <ul className="space-y-1">
            <li>
              <a className="text-accent-400 hover:underline" href="https://github.com/opencoredev/bg0" target="_blank" rel="noreferrer">bg0</a> — Apache-2.0
            </li>
            <li>U²-Net-p ONNX (BritishWerewolf, from xuebinqin/U-2-Net) — Apache-2.0</li>
            <li>
              BiRefNet-lite 512 ONNX (studioludens) — MIT, © 2024 ZhengPeng, © 2026 Studio Ludens V.O.F.
            </li>
            <li>Depth Anything V2 Small ONNX (onnx-community, from DepthAnything) — Apache-2.0</li>
            <li>
              <a className="text-accent-400 hover:underline" href="https://github.com/thekevinscott/upscalerjs" target="_blank" rel="noreferrer">UpscalerJS</a> &amp; ESRGAN-Slim — MIT © Kevin Scott; trained with idealo/image-super-resolution (Apache-2.0)
            </li>
            <li>Transformers.js, TensorFlow.js — Apache-2.0 · ONNX Runtime Web, React — MIT · Lucide — ISC</li>
          </ul>
          <p className="mt-2">Full notices are in THIRD_PARTY_NOTICES.md in the source repository.</p>
        </section>
      </div>
    </dialog>
  )
})
