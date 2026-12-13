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
    page.setDefaultTimeout(30000)
    const errors = []
    const site = process.env.SITE_URL || 'http://127.0.0.1:48161/'
    const offsite = []
    const tiles = []
    let approved = false
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.href.startsWith(site)) return route.continue()
      if (
        approved &&
        /^https:\/\/dl\.forgesworn\.dev\/rendezvous\/tiles\/islands\/\d+\/\d+\/\d+\.mvt$/.test(url.href)
      ) {
        tiles.push(request)
        return route.fulfill({ status: 503 })
      }
      offsite.push(url.origin)
      return route.abort()
    })
    await page.goto(site)
    const el = (s) => page.locator(s)
    const slider = async (id, value) =>
      el('#' + id).evaluate((e, v) => {
        e.value = v
        e.dispatchEvent(new Event('input'))
      }, value)
    await el('#map').scrollIntoViewIfNeeded()
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.deepEqual(offsite, [], 'The initial map must not contact another host')
    const streets = el('#street-layer')
    assert.equal(await streets.getAttribute('aria-pressed'), 'false')
    await el('.london-map.leaflet-tile-loaded').first().waitFor({ state: 'attached' })
    await streets.click()
    await el('#street-consent [value=no]').click()
    await streets.click()
    await el('#street-consent [value=yes]').waitFor()
    assert.deepEqual(offsite, [])
    approved = true
    await el('#street-consent [value=yes]').click()
    await el('#map-status').filter({ hasText: 'unavailable' }).waitFor()
    assert.ok(tiles.length > 0)
    for (const request of tiles) {
      assert.equal(request.method(), 'GET')
      assert.equal(request.headers().referer, undefined)
      assert.equal(request.headers().cookie, undefined)
    }
    await streets.click()
    assert.equal(await streets.getAttribute('aria-pressed'), 'false')
    approved = false
    await el('#search').fill('Bloomsbury, UK')
    await el('#search').press('Enter')
    await page.waitForFunction(() => Math.abs(window._map.getCenter().lat - 51.52228) < 0.001)
    await el('#search').fill('51.5074, -0.1278')
    await el('#search').press('Enter')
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
    assert.deepEqual(offsite, [])
    await page.goto(link)
    await page.reload()
    await el('#comparison').waitFor()
    assert.equal(await streets.getAttribute('aria-pressed'), 'false')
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
    assert.deepEqual(offsite, [])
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
