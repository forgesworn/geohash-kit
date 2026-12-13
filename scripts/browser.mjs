// Pass the optional Playwright module path or use a locally installed copy.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const server = process.env.SITE_URL ? null : spawn(process.execPath, ['scripts/preview.mjs'])
let browser
try {
  if (server)
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => {
        throw Error('Preview stopped')
      }),
    ])
  browser = await chromium.launch()
  for (const width of [1366, 393]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    page.setDefaultTimeout(10000)
    const errors = []
    const offsite = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('https://tile.openstreetmap.org/**', (route) => {
      offsite.push(route.request().url())
      return route.fulfill({ status: 204 })
    })
    await page.goto(process.env.SITE_URL || 'http://127.0.0.1:48161/')
    const el = (s) => page.locator(s)
    const slider = async (id, value) =>
      el('#' + id).evaluate((e, v) => {
        e.value = v
        e.dispatchEvent(new Event('input'))
      }, value)
    await el('#street-layer').uncheck()
    await el('[data-tab=radius]').click()
    assert.match(await el('#comparison').textContent(), /360\/360 hits · 7 cells/)
    await el('#adapt-filter').uncheck()
    assert.match(await el('#comparison').textContent(), /196\/360/)
    await el('#adapt-filter').check()
    await slider('publisher', 5)
    assert.match(await el('#comparison').textContent(), /360\/360 hits · 4 cells/)
    await el('#ring').click()
    assert.match(await el('#comparison').textContent(), /^0\/360/)
    await el('#disc').click()
    await el('#share-cell').click()
    await page.waitForFunction(() => document.getElementById('share-status').textContent.includes('Shared'))
    const link = await page.evaluate(() => navigator.clipboard.readText())
    assert.ok(link.includes('cell=gcpvj') && !link.includes('51.5074'))
    offsite.length = 0
    await page.goto(link)
    await page.reload()
    await el('#comparison').waitFor()
    assert.equal(await el('#street-layer').isChecked(), false)
    assert.equal(offsite.length, 0)
    await slider('privacy', 8)
    assert.equal((await el('#explore-hash').textContent()).length, 8)
    await el('[data-recipe=boundary]').click()
    assert.match(await el('#cover-count').textContent(), /cells/)
    await el('#import-file').setInputFiles({
      name: 'area.geojson',
      mimeType: 'application/json',
      buffer: Buffer.from('{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}'),
    })
    await page.waitForFunction(() =>
      document.getElementById('import-status').textContent.startsWith('Loaded'),
    )
    await el('#cover-toggle-geojson').click()
    assert.equal(JSON.parse(await el('#cover-geojson').textContent()).type, 'FeatureCollection')
    await el('#import-file').setInputFiles({
      name: 'track.gpx',
      mimeType: 'application/xml',
      buffer: Buffer.from(
        '<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk></gpx>',
      ),
    })
    await page.waitForFunction(() =>
      document.getElementById('import-status').textContent.includes('2 route samples'),
    )
    await el('[data-tab=nostr]').click()
    assert.match(await el('#nostr-ladder').textContent(), /"g"/)
    await el('#benchmark').click()
    await page.waitForFunction(() => document.getElementById('speed-status').textContent.includes('matching'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    assert.deepEqual(errors, [])
    console.log(width, 'browser checks passed')
    if (process.env.CAPTURE)
      await page.screenshot({ path: process.env.CAPTURE + '/geo-' + width + '.png', fullPage: true })
    await page.close()
  }
} finally {
  await browser?.close()
  server?.kill()
}
