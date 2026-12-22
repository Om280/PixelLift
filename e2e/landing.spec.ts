import { expect, test } from '@playwright/test'

test('landing page loads no editor or ML code and links into the studio', async ({ page }) => {
  const heavy: string[] = []
  page.on('request', (r) => /\/src\/(services|App\.tsx|features\/(background-removal|image-upscaling|touch-up))|@bg0|transformers|tfjs|upscaler|\.onnx/.test(r.url()) && heavy.push(r.url()))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
  await page.mouse.wheel(0, 4000)
  await page.waitForTimeout(500)
  expect(heavy).toEqual([])
  const cta = page.getByRole('link', { name: /remove a background/i }).first()
  await expect(cta).toHaveAttribute('href', '/app')
  await cta.click()
  await expect(page.getByRole('tablist', { name: 'Tools' })).toBeVisible({ timeout: 30_000 })
})
