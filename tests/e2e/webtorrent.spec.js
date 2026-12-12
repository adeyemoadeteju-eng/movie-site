import { test, expect } from '@playwright/test'

test('WebTorrent route loads the browser engine without a runtime class error', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/movie-site/#/webtorrent')

  await expect(page.getByRole('heading', { name: 'WebTorrent' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add public samples' })).toBeEnabled({
    timeout: 30000
  })

  expect(pageErrors).toEqual([])
})
