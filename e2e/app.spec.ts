import { expect, test } from '@playwright/test'
import { inspectDownload, panel, samplePixels, upload } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test('loads with both tools and an upload state', async ({ page }) => {
  await expect(page).toHaveTitle(/PixelLift/)
  await expect(page.getByRole('tab', { name: 'Background Remover' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('bg-dropzone')).toBeVisible()
  await expect(page.getByText('PNG · JPEG · WebP').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Image Upscaler' }).click()
  await expect(page.getByTestId('up-dropzone')).toBeVisible()
})

test('rejects unsupported and undecodable files', async ({ page }) => {
  await upload(page, 'remove', 'not-an-image.txt')
  await expect(panel(page, 'remove').getByRole('alert')).toContainText('Unsupported format')
  await upload(page, 'remove', 'fake.png')
  await expect(panel(page, 'remove').getByRole('alert')).toContainText('could not be decoded')
  await expect(page.getByTestId('bg-dropzone')).toBeVisible()
})

test('background removal: progress, preview, downloads, reset and clear', async ({ page }) => {
  await upload(page, 'remove', 'vase.jpg')
  const p = panel(page, 'remove')
  await expect(p.getByText('480 × 360').first()).toBeVisible()
  await p.getByTestId('remove-bg').click()
  await expect(p.getByTestId('progress')).toBeVisible()
  await expect(p.getByTestId('after-image')).toBeVisible()
  await expect(p.getByText('CPU · 1 thread')).toBeVisible()

  const cut = await samplePixels(p.getByTestId('after-image'), [[2, 2], [240, 180]])
  expect(cut).toMatchObject({ width: 480, height: 360, type: 'image/png' })
  expect(cut.pixels[0][3]).toBe(0)
  expect(cut.pixels[1][3]).toBe(255)

  const [dl] = await Promise.all([page.waitForEvent('download'), p.getByTestId('download-cutout').click()])
  expect(dl.suggestedFilename()).toBe('vase-cutout.png')
  expect(await inspectDownload(page, (await dl.path())!)).toEqual({ width: 480, height: 360, cornerAlpha: 0 })

  // Composite with a white backdrop → opaque.
  await p.getByRole('button', { name: 'White' }).click()
  const [dl2] = await Promise.all([page.waitForEvent('download'), p.getByTestId('download-composite').click()])
  expect(dl2.suggestedFilename()).toBe('vase-composite.png')
  expect((await inspectDownload(page, (await dl2.path())!)).cornerAlpha).toBe(255)

  await p.getByTestId('reset').click()
  await expect(p.getByTestId('after-image')).toHaveCount(0)
  await expect(p.getByTestId('remove-bg')).toBeVisible()

  await p.getByTestId('clear').click()
  await expect(page.getByTestId('bg-dropzone')).toBeVisible()
})

test('upscaler: projected dims, scale choice, result and export formats', async ({ page }) => {
  await page.getByRole('tab', { name: 'Image Upscaler' }).click()
  await upload(page, 'upscale', 'vase.webp')
  const p = panel(page, 'upscale')
  await expect(p.getByTestId('projected-dims')).toHaveText('960 × 720')
  await p.getByTestId('scale-3').click()
  await expect(p.getByTestId('projected-dims')).toHaveText('1,440 × 1,080')
  await p.getByTestId('upscale').click()
  await expect(p.getByTestId('progress')).toBeVisible()
  await expect(p.getByTestId('result-dims')).toHaveText('1,440 × 1,080')
  const out = await samplePixels(p.getByTestId('after-image'), [[0, 0]])
  expect(out).toMatchObject({ width: 1440, height: 1080 })

  const [png] = await Promise.all([page.waitForEvent('download'), p.getByTestId('download-upscaled').click()])
  expect(png.suggestedFilename()).toBe('vase-3x.png')
  await p.getByRole('button', { name: 'JPEG' }).click()
  const [jpg] = await Promise.all([page.waitForEvent('download'), p.getByTestId('download-upscaled').click()])
  expect(jpg.suggestedFilename()).toBe('vase-3x.jpg')

  await p.getByTestId('reset').click()
  await expect(p.getByTestId('after-image')).toHaveCount(0)
})

test('upscaling a transparent PNG keeps its alpha channel', async ({ page }) => {
  await page.getByRole('tab', { name: 'Image Upscaler' }).click()
  await upload(page, 'upscale', 'transparent.png')
  const p = panel(page, 'upscale')
  await p.getByTestId('scale-4').click()
  await p.getByTestId('upscale').click()
  await expect(p.getByTestId('result-dims')).toHaveText('640 × 480')
  await expect(p.getByText('Preserved')).toBeVisible()
  // Corner transparent; centre opaque green; a soft-edge pixel keeps green RGB (no black fringe).
  const r = await samplePixels(p.getByTestId('after-image'), [[2, 2], [320, 240], [320, 80]])
  expect(r.pixels[0][3]).toBe(0)
  expect(r.pixels[1]).toEqual([40, 160, 90, 255])
  const edge = r.pixels[2]
  expect(edge[3]).toBeGreaterThan(0)
  expect(edge[3]).toBeLessThan(255)
  expect(edge[1]).toBeGreaterThan(120) // green channel, not darkened toward black
})

test('combined workflow: cutout goes to the upscaler with transparency, tool switch keeps work', async ({ page }) => {
  await upload(page, 'remove', 'vase.jpg')
  const rm = panel(page, 'remove')
  await rm.getByTestId('remove-bg').click()
  await rm.getByTestId('send-to-upscaler').click()

  const up = panel(page, 'upscale')
  await expect(page.getByRole('tab', { name: 'Image Upscaler' })).toHaveAttribute('aria-selected', 'true')
  await expect(up.getByTestId('from-cutout')).toBeVisible()
  await expect(up.getByText('vase-cutout.png')).toBeVisible()
  await up.getByTestId('upscale').click()
  await expect(up.getByTestId('result-dims')).toHaveText('960 × 720')
  await expect(up.getByText('Preserved')).toBeVisible()

  const [dl] = await Promise.all([page.waitForEvent('download'), up.getByTestId('download-upscaled').click()])
  expect(await inspectDownload(page, (await dl.path())!)).toEqual({ width: 960, height: 720, cornerAlpha: 0 })

  // Switching back keeps the cutout.
  await page.getByRole('tab', { name: 'Background Remover' }).click()
  await expect(rm.getByTestId('after-image')).toBeVisible()
})

test('comparison slider is keyboard operable and zoom works', async ({ page }) => {
  await upload(page, 'remove', 'vase.jpg')
  const p = panel(page, 'remove')
  await p.getByTestId('remove-bg').click()
  const slider = p.getByRole('slider', { name: 'Comparison divider' })
  await expect(slider).toHaveAttribute('aria-valuenow', '50')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  const zoom = p.getByTestId('zoom-level')
  const before = await zoom.textContent()
  await p.getByRole('button', { name: 'Zoom in' }).click()
  await expect(zoom).not.toHaveText(before!)
})

test('processor preference can be switched before the first run', async ({ page }) => {
  await upload(page, 'remove', 'vase.jpg')
  const p = panel(page, 'remove')
  await expect(p.getByTestId('processor-auto')).toHaveAttribute('aria-pressed', 'true')
  await p.getByTestId('processor-cpu').click()
  await expect(p.getByTestId('processor-cpu')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.getByText(/Runs on the CPU/)).toBeVisible()
  await p.getByTestId('remove-bg').click()
  await expect(p.getByTestId('after-image')).toBeVisible()
  // The model is now loaded; switching asks for a reload instead of silently doing nothing.
  await p.getByTestId('processor-gpu').click()
  await expect(p.getByText(/Reload the page to switch processor/)).toBeVisible()
})
