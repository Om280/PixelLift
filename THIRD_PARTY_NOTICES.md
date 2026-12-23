# Third-party notices

PixelLift uses the open-source libraries and pretrained models listed below. Each keeps its own
license. Model weights are **not** stored in this repository. The background-removal models are
downloaded from Hugging Face at runtime. The ESRGAN-Slim weights are copied out of the
`@upscalerjs/esrgan-slim` npm package at build time.

## Models

### U²-Net-p (ONNX): background removal, "Fast"
- Source: https://huggingface.co/BritishWerewolf/U-2-Netp (revision `7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8`, `onnx/model.onnx`)
- Derived from: https://github.com/xuebinqin/U-2-Net
- License: Apache-2.0
- Paper: Qin et al., "U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection", Pattern Recognition 2020.

### BiRefNet-lite 512 (ONNX): background removal, "Best"
- Source: https://huggingface.co/studioludens/birefnet-lite-512 (revision `4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7`, pinned by `@bg0/browser` 0.1.1)
- Derived from: ZhengPeng7/BiRefNet_lite (https://huggingface.co/ZhengPeng7/BiRefNet_lite, code: https://github.com/ZhengPeng7/BiRefNet)
- License: MIT
  - Copyright (c) 2024 ZhengPeng
  - Copyright (c) 2026 Studio Ludens V.O.F.
- Paper: Zheng et al., "Bilateral Reference for High-Resolution Dichotomous Image Segmentation", CAAI AIR 2024.

### Depth Anything V2 Small (ONNX): depth for Relight
- Source: https://huggingface.co/onnx-community/depth-anything-v2-small (revision `4472b7362082ad9968fee890ca0f1e5aca36b93d`, `onnx/model_uint8.onnx`)
- Derived from: https://huggingface.co/depth-anything/Depth-Anything-V2-Small (code: https://github.com/DepthAnything/Depth-Anything-V2)
- License: Apache-2.0 (the Small model only; the larger ones are non-commercial and are not used)
- Paper: Yang et al., "Depth Anything V2", NeurIPS 2024.

### ESRGAN-Slim (2×, 3×, 4×): super-resolution
- Source: `@upscalerjs/esrgan-slim` 1.0.0, https://upscalerjs.com/models/available/upscaling/esrgan-slim/
- License: MIT, Copyright (c) 2022 Kevin Scott (see `node_modules/@upscalerjs/esrgan-slim/LICENSE`)
- Trained with idealo/image-super-resolution (https://github.com/idealo/image-super-resolution), Apache License 2.0, on the DIV2K dataset.
- Paper: Wang et al., "ESRGAN: Enhanced Super-Resolution Generative Adversarial Networks", arXiv:1809.00219.

## Libraries

| Package | Version | License | Source |
|---|---|---|---|
| @bg0/browser | 0.1.1 | Apache-2.0 | https://github.com/opencoredev/bg0 |
| @huggingface/transformers | 3.8.1 | Apache-2.0 | https://github.com/huggingface/transformers.js |
| onnxruntime-web | 1.22.0-dev | MIT, Copyright (c) Microsoft Corporation | https://github.com/microsoft/onnxruntime |
| upscaler (UpscalerJS) | 1.0.0 | MIT, Copyright (c) 2022 Kevin Scott | https://github.com/thekevinscott/upscalerjs |
| @upscalerjs/esrgan-slim | 1.0.0 | MIT, Copyright (c) 2022 Kevin Scott | https://github.com/thekevinscott/upscalerjs |
| @tensorflow/tfjs | 4.11.0 | Apache-2.0, Copyright Google LLC | https://github.com/tensorflow/tfjs |
| react, react-dom | 19.3 | MIT, Copyright (c) Meta Platforms, Inc. and affiliates | https://github.com/facebook/react |
| motion | 15.0 | MIT, Copyright (c) 2024 Motion B.V. | https://github.com/motiondivision/motion |
| lucide-react | 1.88 | ISC, Copyright (c) Lucide Contributors | https://github.com/lucide-icons/lucide |
| tailwindcss | 4.x | MIT, Copyright (c) Tailwind Labs, Inc. | https://github.com/tailwindlabs/tailwindcss |

The `@bg0/browser` npm package ships without a LICENSE file. Its Apache-2.0 license text and the
upstream notices are at https://github.com/opencoredev/bg0. The bg0 repository also lists HEIC
decoding components (LGPL-3.0-or-later). These are **not** part of the 0.1.1 package used here.

Full texts of the Apache License 2.0, MIT and ISC licenses are available at
https://www.apache.org/licenses/LICENSE-2.0, https://opensource.org/license/mit and
https://opensource.org/license/isc. Each package's own license file is in its `node_modules`
directory after `npm install`.
