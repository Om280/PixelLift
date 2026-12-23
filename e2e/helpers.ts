import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'

export const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

export const panel = (page: Page, tool: 'remove' | 'edit' | 'upscale') => page.locator(`#panel-${tool}`)

export async function upload(page: Page, tool: 'remove' | 'edit' | 'upscale', name: string) {
  await panel(page, tool).locator('[data-testid=file-input]').setInputFiles(fixture(name))
}

/** Reads RGBA values of the given points from an <img> in the page, at its natural resolution. */
export async function samplePixels(img: Locator, points: [number, number][]) {
  return img.evaluate(async (el: HTMLImageElement, pts) => {
    const blob = await (await fetch(el.src)).blob()
    const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none' })
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    return {
      width: bmp.width,
      height: bmp.height,
      type: blob.type,
      pixels: pts.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]),
    }
  }, points)
}

/** Decodes a downloaded file in the page and reports size and the alpha of the top-left pixel. */
export async function inspectDownload(page: Page, path: string) {
  const b64 = readFileSync(path).toString('base64')
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:application/octet-stream;base64,${data}`)).blob()
    const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none' })
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    return { width: bmp.width, height: bmp.height, cornerAlpha: ctx.getImageData(0, 0, 1, 1).data[3] }
  }, b64)
}
