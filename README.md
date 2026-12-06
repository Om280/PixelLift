# PixelLift

A local-first image studio for **background removal** and **AI upscaling** that runs entirely in your
browser. Images are never uploaded. There are no accounts, no API keys and no server-side inference.

![Background remover](docs/screenshot-remove.png)
![Upscaler with a transparent cutout](docs/screenshot-upscale.png)

## Features

**Background Remover**
- Drag and drop, file picker or paste (PNG, JPEG, WebP, up to 40 MB / 40 MP).
- BiRefNet segmentation via [`@bg0/browser`](https://github.com/opencoredev/bg0): WebGPU when it works, WebAssembly otherwise.
- Real download progress for the model. Inference is shown as an indeterminate state because the library reports no per-step progress.
- Before/after comparison slider, zoom (wheel, buttons, Fit, 1:1) and pan, on a transparency checkerboard.
- Backdrop preview: transparent, white, black, neutral greys, a custom colour or an uploaded image.
- Exports the transparent PNG exactly as the library produced it (no re-encode), plus an optional composite in PNG, JPEG or WebP.
- **Upscale this cutout →** hands the transparent PNG straight to the upscaler.

**Image Upscaler**
- ESRGAN-Slim 2×, 3× and 4× via [UpscalerJS](https://upscalerjs.com). The browser-unsuitable 8× model is not offered.
- Shows the projected output size before processing and blocks outputs over 16.7 MP (Safari's canvas limit, and about 200 MB of tensor memory). Warns above 8 MP.
- Tiled processing (128 px patches, 8 px padding) with real per-patch progress, cancel and retry.
- Transparency-aware: see [AI upscaling and alpha](#ai-upscaling-and-alpha).
- Export to PNG (keeps alpha), JPEG (flattened onto white, with a warning) or WebP where the browser can encode it, with a quality control for lossy formats.

Both tools stay mounted, so switching tabs never loses a result.

**Interaction and motion.** Everything is driven by critically damped, interruptible springs
([Motion](https://motion.dev)): the sliding tab indicator, tool transitions, staggered inspector
panels, and a wipe-reveal when a result arrives. Zoom springs toward the cursor (wheel, buttons,
double-click). Drag-to-pan and the divider track the pointer 1:1, and panning rubber-bands at the
edges. On mouse/trackpad devices a soft cursor ring follows the native cursor: it grows over
controls and shows a ↔ / move glyph over the canvas. The drop zone has a pointer spotlight and the
About dialog "materializes" in and out. Touch devices get none of the cursor effects, and
`prefers-reduced-motion` turns the springs into instant changes.

## Tech stack

React 19, TypeScript, Vite 8, Tailwind CSS 4, Motion (springs), Lucide icons, Vitest, Playwright.
Inference: `@bg0/browser` (Transformers.js + ONNX Runtime Web) and `upscaler` + `@upscalerjs/esrgan-slim` (TensorFlow.js).

```
src/
  App.tsx                         tool tabs and the cutout → upscaler handoff
  features/background-removal/    Background Remover screen
  features/image-upscaling/       Upscaler screen
  components/                     CompareView, DropZone, ExportControls, About, small UI parts
  services/background-removal/    engine.ts (only file importing bg0) + error mapping
  services/upscaling/             engine.ts (only file importing tfjs/upscaler) + alpha-aware pipeline
  services/image-processing/      decode, resize, encode, export, download
  utils/                          validation, size limits, filenames, pure RGBA helpers
  test/mocks/                     deterministic engines, used only by `vite --mode e2e`
```

## How background removal works

`@bg0/browser` decodes the image, runs BiRefNet-lite (512×512 input) through ONNX Runtime Web, and
upsamples the predicted mask back to the original resolution as the PNG alpha channel. It tries
WebGPU first. If WebGPU is missing, fails to load or returns a corrupt mask, the library remembers
that for the browser and retries on WebAssembly. The result panel reports which one actually ran.

The library runs inference on the calling thread. When the WASM path will be used, PixelLift turns
on ONNX Runtime's worker proxy (`env.backends.onnx.wasm.proxy`) so the UI stays responsive. In
testing, the longest main-thread stall during a 24 s run was about 230 ms. The proxy is incompatible
with WebGPU, so it stays off there.

## How AI upscaling works

ESRGAN-Slim is a small residual-dense network (RDN, about 0.9 MB of weights per scale) trained on
DIV2K. UpscalerJS splits the image into 128 px tiles with 8 px of overlap, runs each tile through
TensorFlow.js (WebGL where available) and stitches the result. PixelLift sets
`WEBGL_USE_SHAPES_UNIFORMS` so the differently sized edge tiles reuse shaders. On a test machine
this cut a warm 480×360 → 2× run from 46 s to 7 s.

AI upscaling *estimates* plausible detail. It cannot recover information that was never captured.

### AI upscaling and alpha

ESRGAN only sees RGB. For an image with any transparency:

1. Decode without premultiplication.
2. **Bleed** the colour of visible pixels into fully transparent ones (nearest-pixel flood fill).
   Transparent pixels otherwise decode as black, and the network would smear dark halos into cutout edges.
3. AI-upscale that opaque RGB image.
4. Resize the alpha channel separately with high-quality canvas interpolation.
5. Recombine and encode as PNG.

Opaque images skip steps 2, 4 and 5. Nothing is ever silently flattened. JPEG export says it fills
transparency with white.

## Privacy model

- Images are read from your disk into memory, processed and encoded in the tab. They are never sent anywhere.
- There is no analytics, no telemetry and no persistent image storage. Object URLs are revoked when
  replaced, and tensors are disposed after each run.
- **Model downloads are not image uploads.** On first use the browser fetches:
  - BiRefNet-lite from `huggingface.co`: about 192 MB fp32 for WASM, smaller fp16 for WebGPU. bg0
    caches it in the Cache API or IndexedDB.
  - The ONNX Runtime WebAssembly binary (about 21 MB, 5 MB gzipped). The production build bundles a copy,
    and Transformers.js can also resolve it from `cdn.jsdelivr.net`. Which source a given build uses at
    runtime has not been verified.
  - ESRGAN-Slim weights from this site's own `/models/esrgan-slim/` (copied from `node_modules` by
    `scripts/copy-models.mjs`; ignored by git).

PixelLift works offline only after those files have been cached.

## Browser compatibility

| | Background removal | Upscaling |
|---|---|---|
| Chrome / Edge (desktop) | WebGPU, or WASM fallback | WebGL |
| Firefox | WASM (WebGPU where enabled) | WebGL |
| Safari 17+ | WASM / WebGPU where available | WebGL |
| Mobile | Works, slowly; memory limits apply | Works for small images |

Tested here: Microsoft Edge (Chromium) on Windows 11 with Intel integrated graphics. In that
browser WebGPU produced an invalid mask, and bg0 correctly fell back to WASM. Other browsers in the
table are expected from the libraries' support, but were not tested.

## Development

```bash
npm install          # Node 20+; install scripts for sharp/onnxruntime-node are not needed
npm run dev          # http://localhost:5173 (copies ESRGAN weights into public/ first)
npm run build        # type-check + production build into dist/
npm run preview
```

### Tests

```bash
npm test             # Vitest unit tests (validation, limits, filenames, alpha pipeline, error mapping)
npm run typecheck
npm run lint         # oxlint
npm run test:e2e     # Playwright UI suite, desktop and mobile viewports, mocked inference
npm run test:real    # opt-in: runs both REAL models end to end (downloads about 190 MB the first time)
```

`test:e2e` starts `vite --mode e2e`. In that mode a Vite plugin swaps the two `engine.ts` modules
for deterministic mocks in `src/test/mocks/`. Normal dev and production builds cannot load the
mocks. The alpha pipeline, canvas export and UI are the real code in both suites. Playwright uses
the installed Microsoft Edge (`channel: 'msedge'`). Use a different channel to test elsewhere.

Fixtures in `e2e/fixtures` are generated by `python scripts/make-fixtures.py` (needs Pillow).

## Known limitations

- First runs are slow: the model download, plus WebGL shader compilation for the upscaler
  (about 70 s on the test iGPU, about 7 s on later runs at the same size).
- WASM background removal is single-threaded. Multithreading would need cross-origin isolation
  (COOP/COEP), which can break the model and CDN fetches.
- Some image-processing steps (decode, mask compositing, alpha recombination) still run on the main thread.
- The BiRefNet mask is predicted at 512×512 and upsampled, so very fine hair on large images can soften.
- No manual mask brush yet.
- The output tensor is materialised in full, so very large upscales are memory bound. That is why the limits exist.
- Model files are fetched from Hugging Face (and possibly jsDelivr for ONNX Runtime) on first use.

## Credits and licenses

PixelLift's own code has no license chosen yet. Dependencies and models are listed with their
licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In short: bg0 (Apache-2.0),
BiRefNet-lite 512 ONNX (MIT, © 2024 ZhengPeng, © 2026 Studio Ludens V.O.F.), UpscalerJS and
ESRGAN-Slim (MIT © Kevin Scott; trained with idealo/image-super-resolution, Apache-2.0),
Transformers.js and TensorFlow.js (Apache-2.0), ONNX Runtime Web and React (MIT), Lucide (ISC).
