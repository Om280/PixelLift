// Fails the build if the chunk ONNX Runtime runs as a worker would pull the React app in with it.
// The dev server cannot show this problem, so it has to be checked on the built files.
import { readFileSync, readdirSync } from 'node:fs'

const dir = new URL('../dist/assets/', import.meta.url)
const chunks = readdirSync(dir).filter((f) => f.startsWith('transformers') && f.endsWith('.js'))
if (!chunks.length) throw new Error('No transformers chunk in dist/assets: update scripts/check-build.mjs.')
for (const f of chunks) {
  const bad = readFileSync(new URL(f, dir), 'utf8').match(/["'`]\.\/index-[\w-]+\.js["'`]/)
  if (bad) throw new Error(`${f} imports the app entry ${bad[0]}: CPU background removal would break in production.`)
}
