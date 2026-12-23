# PixelLift

A local-first image studio for **background removal**, **compositing** and **AI upscaling** that runs entirely in
your browser. Images are never uploaded. There are no accounts, no API keys and no server-side inference.

The site has two routes: a landing page at `/` (it loads no editor or ML code) and the studio at `/app`.

![Background remover](docs/screenshot-remove.png)
![Edit tool with a relit cutout](docs/screenshot-edit.png)
![Upscaler with a transparent cutout](docs/screenshot-upscale.png)

## Features

**Background Remover**
- Drag and drop, file picker or paste (PNG, JPEG, WebP, up to 40 MB / 40 MP).
- **Auto / Instant / AI method.** As soon as an image is dropped, its border is analysed in milliseconds. Plain
  backdrops (solid colours, studio sweeps, green screens) are removed **instantly by colour, with no model
  download**; anything else goes to the AI. If an instant result looks unreliable, Auto falls back to the AI and
  says so. Instant results have live Tolerance and Edge-softness sliders and a "Use the AI instead" button.
- **Touch up** any result: erase/restore brush (size, hardness, pen pressure), magic wand erase/restore,
  zoom and pan, "show removed areas" tint, undo/redo. Keyboard: E/R brush, W wand, `[` `]` size, Ctrl+Z.
- **Two AI models.** *Fast* (U²-Net-p, 4.6 MB) starts downloading when you add a photo that needs AI. *Best* (BiRefNet-lite,
  up to ~190 MB) downloads only when you run it. An "Improve with Best AI" button upgrades a Fast result.
- Best runs via [`@bg0/browser`](https://github.com/opencoredev/bg0) on the **GPU (WebGPU)** or **CPU (multi-threaded WebAssembly)**. A Processor control offers Auto / GPU / CPU, and each result reports what it actually ran on.
- Real download progress for the model. Inference is shown as an indeterminate state because the library reports no per-step progress.
- Before/after comparison slider, zoom (wheel, buttons, Fit, 1:1) and pan, on a transparency checkerboard.
- Backdrop preview: transparent, white, black, neutral greys, a custom colour or an uploaded image.
- Exports the transparent PNG (an untouched AI result is saved exactly as the library produced it), plus an optional composite in PNG, JPEG or WebP.
- **Edit this cutout** and **Upscale this cutout →** hand the transparent PNG straight to the other tools.

**Edit**
- Move, scale and rotate the subject over its own photo, a colour or a new photo, with snapping, undo and redo.
- **Relight**: finds the light in the background, shades the subject from that side and casts its shadow on the floor. Drag the
  sun on the canvas to move the light; sliders set strength, depth, softness, shadow and an optional floor reflection. See
  [How relighting works](#how-relighting-works).
- **Match colours**: automatic colour matching, light wrap and a drop shadow, with no download. It is colour statistics, not AI.
- A before/after divider for both.
- Background blur, crop presets, a product-shot preset, light and colour adjustments, sharpening, outline and shadow.
- Exports PNG, JPEG or WebP, or sends the result to the upscaler. Also opens a photo on its own.

**Image Upscaler**
- ESRGAN-Slim 2×, 3× and 4× via [UpscalerJS](https://upscalerjs.com). The browser-unsuitable 8× model is not offered.
- Shows the projected output size before processing and blocks outputs over 16.7 MP (Safari's canvas limit, and about 200 MB of tensor memory). Warns above 8 MP.
- Tiled processing (128 px patches, 8 px padding) with real per-patch progress, cancel and retry.
- Transparency-aware: see [AI upscaling and alpha](#ai-upscaling-and-alpha).
- Export to PNG (keeps alpha), JPEG (flattened onto white, with a warning) or WebP where the browser can encode it, with a quality control for lossy formats.

Tools stay mounted once opened, so switching tabs never loses a result.

**Interaction and motion.** Everything is driven by critically damped, interruptible springs
([Motion](https://motion.dev)): the sliding tab indicator, tool transitions, staggered inspector
panels, and a wipe-reveal when a result arrives. Zoom springs toward the cursor (wheel, buttons,
double-click). Drag-to-pan and the divider track the pointer 1:1, and panning rubber-bands at the
edges. On mouse/trackpad devices the pointer works as an **eraser**: it briefly "removes the
background" of the app itself, revealing the transparency checkerboard along its trail, and the
UI heals back within about 0.7 s. A soft ring follows the native cursor: it grows over controls
and shows a ↔ / move glyph over the image canvas, where the eraser is off. The drop zone has a pointer spotlight and the
About dialog "materializes" in and out. Touch devices get none of the cursor effects, and
`prefers-reduced-motion` turns the springs into instant changes.

## Tech stack

React 19, TypeScript, Vite 8, Tailwind CSS 4, Motion (springs), Lucide icons, Vitest, Playwright.
Inference: `@bg0/browser` (Transformers.js + ONNX Runtime Web) and `upscaler` + `@upscalerjs/esrgan-slim` (TensorFlow.js).

```
src/
  App.tsx                         tool tabs and the handoffs between tools
  features/background-removal/    Background Remover screen
  features/edit/                  Edit screen: stage, gestures, undo history
  features/image-upscaling/       Upscaler screen
  components/                     CompareView, DropZone, ExportControls, About, small UI parts
  services/background-removal/    engine.ts (only file importing bg0), Fast model worker, error mapping
  services/compositing/           layered renderer, blur, colour matching, relighting
  services/depth/                 depth model worker, used only by Relight
  services/upscaling/             engine.ts (only file importing tfjs/upscaler) + alpha-aware pipeline
  services/image-processing/      decode, resize, encode, export, download
  utils/                          validation, size limits, filenames, pure RGBA helpers
  test/mocks/                     deterministic engines, used only by `vite --mode e2e`
```

## How background removal works

### Instant (colour-based) method

`src/services/instant-removal` is a small, dependency-free library over `ImageData` (no DOM, worker-safe):
it fits a smooth colour field (per CIELAB channel) to the image border, flood-fills from the frame edge
everything within the tolerance of that field, removes tightly matching enclosed pockets, feathers the edge,
and unmixes the backdrop colour out of semi-transparent edge pixels so there is no halo. It reports whether
the result is trustworthy (removed fraction, frame-edge match, and how much of the cut line follows a real
edge), and the UI prefers the AI whenever it is not. It does not remove cast shadows and cannot separate a
subject from a backdrop of the same colour; that is what the AI path is for.

### AI method

**Fast** runs U²-Net-p in its own worker on the CPU, so the page stays responsive. It is a small general-purpose model: good on
clear subjects, weaker on dark, low-contrast areas, where parts of clothing or fur can come out see-through.

**Best** goes through `@bg0/browser`, which decodes the image, runs BiRefNet-lite (512×512 input) through ONNX Runtime Web, and
upsamples the predicted mask back to the original resolution as the PNG alpha channel. It tries
WebGPU first. If WebGPU is missing, fails to load or returns a corrupt mask, the library remembers
that for the browser and retries on WebAssembly. The result panel reports which one actually ran.

**Processor choice.** *Auto* uses WebGPU unless it has already failed on this device. *GPU*
retries WebGPU each session. *CPU* always uses WebAssembly. ONNX Runtime can't switch backends
once loaded, so a change after the first run asks for a page reload. Some GPU drivers mis-run this
model: on the Intel Iris Xe test laptop, WebGPU returned a flat, meaningless mask in both fp16 and
fp32. bg0 detects that and falls back to the CPU, and the UI says so.

**CPU speed.** The site is served cross-origin isolated (`COOP: same-origin`,
`COEP: credentialless`; see `vercel.json` and `vite.config.ts`), so ONNX Runtime runs
**multi-threaded** WebAssembly (up to 4 threads). On the test laptop a cached 480×360 cutout took
10.7 s on 4 threads, against 24 s on one. Inference is also proxied to a worker
(`env.backends.onnx.wasm.proxy`), so the UI stays responsive; the proxy is incompatible with WebGPU,
so it stays off on the GPU path.

## How relighting works

1. [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) (27 MB) estimates how near each
   point of the subject and the background is. It runs in its own worker on the CPU, once per picture.
2. The brightest region of the background gives the light's direction, colour and hardness. You can move it from there.
3. The subject's depth becomes a rough surface. The light already in the photo is estimated and mostly divided out, then the new
   light, self-shadowing and an edge glow are applied. The photo's own pixels are shaded; nothing is generated or repainted.
4. The silhouette is laid on the ground away from the light, softer with distance. The background's depth decides where the floor
   ends, so shadows stop at walls and the horizon.

Everything after step 1 is plain TypeScript on small maps that are stretched to the output, so preview and export match.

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
  - Fast model: U²-Net-p from `huggingface.co`, 4.6 MB, kept in the Cache API.
  - Best model: BiRefNet-lite from `huggingface.co`: about 192 MB fp32 for WASM, smaller fp16 for WebGPU. bg0
    caches it in the Cache API or IndexedDB.
  - Relight: Depth Anything V2 Small from `huggingface.co`, 27 MB, kept in the Cache API.
  - The ONNX Runtime WebAssembly runtime (about 21 MB, 5 MB gzipped) from `cdn.jsdelivr.net`, which
    is Transformers.js's default. This was verified in the production build. The build also emits a
    local copy, but it is never fetched.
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

## Deploying to Vercel

The repo is ready to import as-is:

1. In Vercel, choose **Add New → Project** and import `Om280/PixelLift`.
2. Keep the detected settings. `vercel.json` already sets the Vite framework, `npm ci`,
   `npm run build` and the `dist` output.
3. Click **Deploy**.

Or from a terminal: `npx vercel` (preview) and `npx vercel --prod`.

`vercel.json` also sends the cross-origin isolation headers (multi-threaded CPU inference),
long-lived caching for hashed assets and the model weights, and a few hardening headers. No
environment variables, API keys or serverless functions are needed. It is a fully static site,
and every image is processed in the visitor's browser.

## Development

```bash
npm install          # Node 20.19+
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
npm run test:real    # opt-in: runs the REAL models on the production build (downloads about 190 MB the first time)
```

`test:e2e` starts `vite --mode e2e`. In that mode a Vite plugin swaps the two `engine.ts` modules
for deterministic mocks in `src/test/mocks/`. Normal dev and production builds cannot load the
mocks. The alpha pipeline, canvas export and UI are the real code in both suites. Playwright uses
the installed Microsoft Edge (`channel: 'msedge'`). Use a different channel to test elsewhere.

Fixtures in `e2e/fixtures` are generated by `python scripts/make-fixtures.py` (needs Pillow).

## Known limitations

- First runs are slow: the model download, plus WebGL shader compilation for the upscaler
  (about 70 s on the test iGPU, about 7 s on later runs at the same size).
- Multi-threaded CPU inference needs cross-origin isolation. Safari doesn't support
  `COEP: credentialless`, so it stays single-threaded there (it still works).
- WebGPU correctness depends on the GPU driver. Where it fails the CPU is used, so there is no GPU speed-up on those devices.
- Some image-processing steps (decode, mask compositing, alpha recombination) still run on the main thread.
- The BiRefNet mask is predicted at 512×512 and upsampled, so very fine hair on large images can soften.
- The Fast model can leave dark clothing or fur partly see-through. Use Best or the touch-up brush.
- Relighting is an estimate from one photo. It can't remove hard shadows or strong coloured light already on the subject, and it
  can pick the wrong side when a scene has several lights. A subject cut off by its photo's lower edge gets no ground shadow.
- Edit has no canvas zoom yet.
- The output tensor is materialised in full, so very large upscales are memory bound. That is why the limits exist.
- Model files are fetched from Hugging Face, and the ONNX Runtime binary from jsDelivr, on first use.
- Keep the tab visible while upscaling: UpscalerJS yields between tiles with `requestAnimationFrame`, which browsers pause in background tabs, so it resumes when you return.

## Credits and licenses

PixelLift's own code has no license chosen yet. Dependencies and models are listed with their
licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In short: bg0 (Apache-2.0),
U²-Net-p (Apache-2.0), BiRefNet-lite 512 ONNX (MIT, © 2024 ZhengPeng, © 2026 Studio Ludens V.O.F.),
Depth Anything V2 Small (Apache-2.0), UpscalerJS and
ESRGAN-Slim (MIT © Kevin Scott; trained with idealo/image-super-resolution, Apache-2.0),
Transformers.js and TensorFlow.js (Apache-2.0), ONNX Runtime Web and React (MIT), Lucide (ISC).
