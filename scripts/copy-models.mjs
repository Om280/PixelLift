// Copies the ESRGAN-Slim TF.js weights (≈0.9 MB per scale) from node_modules into
// public/ so the app serves them from its own origin instead of a third-party CDN.
import { cpSync, existsSync } from 'node:fs'

const src = 'node_modules/@upscalerjs/esrgan-slim/models'
if (!existsSync(src)) throw new Error(`Missing ${src}; run npm install`)
for (const scale of ['x2', 'x3', 'x4']) {
  cpSync(`${src}/${scale}`, `public/models/esrgan-slim/${scale}`, { recursive: true })
}
console.log('Copied ESRGAN-Slim x2/x3/x4 weights to public/models/esrgan-slim')
