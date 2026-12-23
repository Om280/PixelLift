// Opt-in: executes the real U²-Net-p, BiRefNet, Depth Anything and ESRGAN-Slim models on the production build. Run with `npm run test:real`.
// The first run downloads the background-removal model (up to ~190 MB) into this browser profile.
import { expect, test } from '@playwright/test'
import { fixture, panel, samplePixels, upload } from './helpers'

test('real models: remove background, then AI-upscale the cutout 2× with alpha intact', async ({ page }) => {
  page.on('console', (m) => m.type() === 'error' && console.log('[browser]', m.text()))
  await page.goto('/app')
  await upload(page, 'remove', 'vase.jpg')
  const rm = panel(page, 'remove')
  await rm.getByTestId('method-ai').click()
  await rm.getByTestId('model-best').click()
  await rm.getByTestId('processor-cpu').click()
  await rm.getByTestId('remove-bg').click()
  await expect(rm.getByTestId('after-image')).toBeVisible({ timeout: 12 * 60_000 })
  console.log('bg removal (first run, includes model download):', await rm.locator('dl').nth(1).innerText())
  // Second run: model already loaded, so the time shown is inference only (what the screenshot documents).
  await rm.getByTestId('remove-bg').click()
  await expect(rm.getByTestId('progress')).toBeVisible()
  await expect(rm.getByTestId('progress')).toBeHidden({ timeout: 5 * 60_000 })
  await expect(rm.getByTestId('after-image')).toBeVisible()
  console.log('bg removal (warm):', await rm.locator('dl').nth(1).innerText())

  const cut = await samplePixels(rm.getByTestId('after-image'), [[4, 4], [240, 200], [470, 350]])
  expect(cut).toMatchObject({ width: 480, height: 360, type: 'image/png' })
  expect(cut.pixels[0][3]).toBeLessThan(10) // studio wall removed
  expect(cut.pixels[2][3]).toBeLessThan(10)
  expect(cut.pixels[1][3]).toBeGreaterThan(245) // vase body kept
  await page.waitForTimeout(1500) // let the wipe-reveal settle
  await page.screenshot({ path: 'docs/screenshot-remove.png' })

  await rm.getByTestId('send-to-upscaler').click()
  const up = panel(page, 'upscale')
  await up.getByTestId('upscale').click()
  await expect(up.getByTestId('result-dims')).toHaveText('960 × 720', { timeout: 5 * 60_000 })
  await expect(up.getByText('Preserved')).toBeVisible()
  console.log('upscale:', await up.locator('dl').nth(2).innerText())

  const out = await samplePixels(up.getByTestId('after-image'), [[8, 8], [480, 400]])
  expect(out).toMatchObject({ width: 960, height: 720 })
  expect(out.pixels[0][3]).toBeLessThan(10)
  expect(out.pixels[1][3]).toBeGreaterThan(245)
  // Vase body keeps its terracotta colour after AI upscaling.
  const [r, g, b] = out.pixels[1]
  expect(r).toBeGreaterThan(g + 40)
  expect(r).toBeGreaterThan(b + 60)
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'docs/screenshot-upscale.png' })
})

test('real Fast model: removes the background of a photo with alpha intact', async ({ page }) => {
  page.on('console', (m) => m.type() === 'error' && console.log('[browser]', m.text()))
  await page.goto('/app')
  await upload(page, 'remove', 'vase.jpg')
  const rm = panel(page, 'remove')
  await rm.getByTestId('method-ai').click()
  await rm.getByTestId('model-fast').click()
  await rm.getByTestId('remove-bg').click()
  await expect(rm.getByText('Fast · U²-Net-p')).toBeVisible({ timeout: 3 * 60_000 })
  console.log('fast removal (first run):', await rm.locator('dl').nth(1).innerText())
  const cut = await samplePixels(rm.getByTestId('after-image'), [[4, 4], [240, 200], [470, 350]])
  expect(cut).toMatchObject({ width: 480, height: 360, type: 'image/png' })
  expect(cut.pixels[0][3]).toBeLessThan(10)
  expect(cut.pixels[2][3]).toBeLessThan(10)
  expect(cut.pixels[1][3]).toBeGreaterThan(245)
})

test('real depth model: Relight finds the light and changes the picture', async ({ page }) => {
  page.on('console', (m) => m.type() === 'error' && console.log('[browser]', m.text()))
  await page.goto('/app?tool=edit')
  await upload(page, 'edit', 'transparent.png')
  const p = panel(page, 'edit')
  await p.getByTestId('edit-background-input').setInputFiles(fixture('vase.jpg'))
  await expect(p.getByTestId('relight')).toBeEnabled()
  const pixels = () => p.getByTestId('edit-canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const plain = await pixels()
  for (const run of ['first run, includes model download', 'depth already known']) {
    const t = Date.now()
    await p.getByTestId('relight').click()
    await expect(p.getByTestId('light-handle')).toBeVisible({ timeout: 3 * 60_000 })
    await expect(p.getByTestId('relight')).toBeEnabled({ timeout: 3 * 60_000 })
    console.log(`relight (${run}): ${((Date.now() - t) / 1000).toFixed(1)} s`)
  }
  await expect.poll(pixels).not.toBe(plain)
})
