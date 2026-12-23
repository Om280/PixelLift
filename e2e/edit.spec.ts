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
