import { test, expect } from '@playwright/test'

test('WebTorrent route starts, supports WebRTC and restores a saved queue', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-webtorrent-queue-v1', JSON.stringify([
      {
        id: 'smoke-persisted-torrent',
        name: 'Persisted queue smoke test',
        source: 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000&dn=Persisted%20queue%20smoke%20test'
      }
    ]))
  })

  await page.goto('/movie-site/#/webtorrent')

  await expect(page.getByRole('heading', { name: 'WebTorrent' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add public samples' })).toBeEnabled({
    timeout: 30000
  })
  await expect(page.getByText('Persisted queue smoke test')).toBeVisible()

  expect(pageErrors).toEqual([])
})
