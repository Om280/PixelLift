import { expect, test } from '@playwright/test'
import { fixture, inspectDownload, panel, upload } from './helpers'

test('cutout goes to Edit, is harmonized on a new background, exported and sent to the upscaler', async ({ page }) => {
  await page.goto('/app')
  await expect(page.getByRole('tablist', { name: 'Tools' })).toBeVisible({ timeout: 30_000 })
  await upload(page, 'remove', 'product-white.png')
  await panel(page, 'remove').getByTestId('remove-bg').click()
  await panel(page, 'remove').getByTestId('send-to-editor').click()

  const p = panel(page, 'edit')
  await expect(p.getByTestId('edit-stage')).toBeVisible({ timeout: 30_000 })
  await expect(p.getByTestId('edit-output-dims')).toContainText('480 × 360')
  // Still in its own photo: the light already matches, so there is nothing to harmonize.
  await expect(p.getByTestId('auto-harmonize')).toBeDisabled()

  await p.getByTestId('edit-background-input').setInputFiles(fixture('vase.jpg'))
  await expect(p.getByTestId('auto-harmonize')).toBeEnabled()
  await p.getByTestId('auto-harmonize').click()
  await expect(p.getByTestId('slider-color-match')).not.toHaveValue('0')
  await p.getByTestId('edit-undo').click()
  await expect(p.getByTestId('slider-color-match')).toHaveValue('0')
  await p.getByTestId('edit-redo').click()
  await expect(p.getByTestId('slider-color-match')).not.toHaveValue('0')

  const [dl] = await Promise.all([page.waitForEvent('download'), p.getByTestId('edit-export').click()])
  expect(dl.suggestedFilename()).toBe('product-white-edit.png')
  expect(await inspectDownload(page, (await dl.path())!)).toEqual({ width: 480, height: 360, cornerAlpha: 255 })

  await p.getByTestId('edit-to-upscaler').click()
  await expect(panel(page, 'upscale').getByTestId('from-cutout')).toContainText('From Edit')
})

test('Edit opens a photo on its own and crops it to a square', async ({ page }) => {
  await page.goto('/app?tool=edit')
  const p = panel(page, 'edit')
  await expect(p.getByTestId('edit-dropzone')).toBeVisible({ timeout: 30_000 })
  await upload(page, 'edit', 'vase.jpg')
  await expect(p.getByTestId('edit-output-dims')).toContainText('480 × 360')
  await p.getByTestId('section-canvas').click()
  await p.getByTestId('aspect-1-1').click()
  await expect(p.getByTestId('edit-output-dims')).toContainText('360 × 360')
})

test('Relight finds a light that can be dragged, undone and exported', async ({ page }) => {
  await page.goto('/app?tool=edit')
  const p = panel(page, 'edit')
  await expect(p.getByTestId('edit-dropzone')).toBeVisible({ timeout: 30_000 })
  await upload(page, 'edit', 'transparent.png')
  await expect(p.getByTestId('relight')).toBeDisabled()
  await p.getByTestId('edit-background-input').setInputFiles(fixture('vase.jpg'))
  await expect(p.getByTestId('relight')).toBeEnabled()
  expect(await page.evaluate(() => '__pixelliftDepth' in window)).toBe(false) // nothing AI before it is asked for

  const canvas = p.getByTestId('edit-canvas')
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const plain = await pixels()
  await p.getByTestId('relight').click()
  const sun = p.getByTestId('light-handle')
  await expect(sun).toBeVisible()
  await expect.poll(pixels).not.toBe(plain)
  const auto = await pixels()

  const at = (await sun.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2 - 60, at.y + at.height / 2 + 30, { steps: 4 })
  await page.mouse.up()
  const moved = (await sun.boundingBox())!
  expect(moved.x - at.x).toBeCloseTo(-60, 0)
  expect(moved.y - at.y).toBeCloseTo(30, 0)
  await expect.poll(pixels).not.toBe(auto)

  await p.getByTestId('edit-undo').click()
  await expect.poll(pixels).toBe(auto)
  await sun.press('ArrowRight')
  await expect.poll(async () => (await sun.boundingBox())!.x).toBeGreaterThan(at.x)

  // A new background has its own light, and each picture is only analysed once.
  await p.getByTestId('edit-background-input').setInputFiles(fixture('busy.png'))
  await expect.poll(() => page.evaluate(() => (window as unknown as { __pixelliftDepth: { runs: number } }).__pixelliftDepth.runs)).toBe(3)
  await expect(p.getByTestId('slider-relight-strength')).toHaveValue('100')

  const [dl] = await Promise.all([page.waitForEvent('download'), p.getByTestId('edit-export').click()])
  expect(dl.suggestedFilename()).toContain('edit')
  await p.getByTestId('relight-off').click()
  await expect(sun).toBeHidden()
})

test('deleting the subject while Relight works does not hang the page', async ({ page }) => {
  await page.goto('/app?tool=edit')
  const p = panel(page, 'edit')
  await upload(page, 'edit', 'transparent.png')
  await p.getByTestId('edit-background-input').setInputFiles(fixture('vase.jpg'))
  await expect(p.getByTestId('relight')).toBeEnabled()
  await p.getByTestId('relight').click()
  await p.getByTestId('edit-stage').press('Delete')
  await page.waitForTimeout(800) // longer than the mock needs for both pictures
  await expect(p.getByTestId('light-handle')).toBeHidden()
  await p.getByTestId('edit-undo').click()
  await expect(p.getByTestId('relight')).toBeEnabled()
})
