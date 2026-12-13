import { parts, trace } from './tile-paths.js'

const extent = L.latLngBounds([49.5, -10.8], [61.1, 2.1])
const server = 'https://dl.forgesworn.dev/rendezvous/tiles/islands/'
const $ = (id) => document.getElementById(id)

// Every visitor gets the same local files. Their names never depend on a view.
async function data(file) {
  const response = await fetch(file, { redirect: 'error' })
  if (!response.ok) throw Error('Missing local map')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes[0] !== 31 || bytes[1] !== 139) return JSON.parse(new TextDecoder().decode(bytes))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).json()
}
const cities = data('./cities.json.gz').catch(() => [])
const london = data('./london.json.gz').catch(() => ({}))

/** Resolve a town in the local index. A country suffix disambiguates names. */
export async function town(query) {
  const terms = query.toLowerCase().split(/\s*,\s*/)
  if (terms.length > 2 || terms.includes('')) return
  const [name, country] = terms
  const region = ['uk', 'united kingdom', 'great britain'].includes(country) ? 'GB' : country?.toUpperCase()
  return (await cities).find(([place, code]) => (!region || region === code) && name === place.toLowerCase())
}

async function landmarks(map, land) {
  const area = map.createPane('coast')
  area.style.zIndex = 150
  area.style.pointerEvents = 'none'
  L.polygon(
    (await land).map((r) => [r.map(([lon, lat]) => [lat, lon])]),
    {
      pane: 'coast',
      interactive: false,
      color: '#345650',
      weight: 1,
      fillColor: '#15332e',
      fillOpacity: 0.77,
    },
  ).addTo(map)
  const pane = map.createPane('towns')
  pane.style.zIndex = 250
  pane.style.pointerEvents = 'none'
  const labels = L.layerGroup().addTo(map)
  const rows = await cities
  function draw() {
    labels.clearLayers()
    const box = map.getBounds()
    const mid = map.getCenter().lng
    const size = map.getSize()
    const placed = []
    for (const [name, , lat, lon] of rows) {
      if (lat < box.getSouth() || lat > box.getNorth()) continue
      const lng = lon + 360 * Math.round((mid - lon) / 360)
      if (lng < box.getWest() || lng > box.getEast()) continue
      const p = map.latLngToContainerPoint([lat, lng])
      const edge = Math.min(name.length * 4, 56)
      if (p.x < edge || p.x > size.x - edge || p.y < 4 || p.y > size.y - 55) continue
      if ((p.y < 65 && (p.x < 275 || p.x > size.x - 85)) || (p.y > size.y - 102 && p.x < 274)) continue
      if (placed.some((q) => Math.abs(q.x - p.x) < 116 && Math.abs(q.y - p.y) < 51)) continue
      const label = document.createElement('span')
      label.textContent = name
      const icon = L.divIcon({ className: 'town', iconSize: [1, 1], html: label })
      L.marker([lat, lng], { pane: 'towns', icon, interactive: false, keyboard: false }).addTo(labels)
      placed.push(p)
      if (placed.length >= 48) break
    }
  }
  map.on('moveend', draw)
  draw()
}

// Use only geometry from the known archive. Draw labels separately from local data.
function paint(canvas, bytes) {
  const ctx = canvas.getContext('2d')
  const layers = parts(bytes)
  for (const [name, colour, line] of [
    ['earth', '#183630', 0],
    ['buildings', '#2b4841', 0],
    ['water', '#136077', 0],
    ['water', '#287b91', 1.6],
    ['roads', '#698e82', 1.15],
  ]) {
    const layer = layers.find((l) => l.name === name)
    if (!layer) continue
    const scale = canvas.width / layer.extent
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.beginPath()
    trace(layer, ctx, line ? 2 : 3)
    if (line) {
      ctx.lineWidth = (line * layer.extent) / 512
      ctx.lineJoin = 'round'
      ctx.strokeStyle = colour
      ctx.stroke()
    } else {
      ctx.fillStyle = colour
      ctx.fill()
    }
  }
}

function grid(remote) {
  const layer = L.gridLayer({
    tileSize: 512,
    minZoom: remote ? 7 : 10,
    maxZoom: remote ? 20 : 14,
    minNativeZoom: remote ? 7 : 12,
    maxNativeZoom: remote ? 16 : 12,
    bounds: remote
      ? extent
      : [
          [51.25, -0.52],
          [51.72, 0.35],
        ],
    updateWhenIdle: true,
    keepBuffer: 1,
  })
  const pending = new WeakMap()
  async function render({ x, y, z }, canvas, signal) {
    const key = x + '/' + y
    if (!remote) {
      const raw = (await london)[key]
      if (raw && !signal.aborted) {
        paint(
          canvas,
          Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)),
        )
        canvas.classList.add('london-map')
      }
      return
    }
    // Our 512-pixel grid uses the preceding XYZ zoom level.
    const response = await fetch(server + (z - 1) + '/' + key + '.mvt', {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })
    if (!response.ok) throw Error('Street tile unavailable')
    if (response.status === 204) return
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!signal.aborted) {
      paint(canvas, bytes)
      canvas.classList.add('street-map')
    }
  }
  layer.createTile = (coords, done) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const controller = new AbortController()
    pending.set(canvas, controller)
    const finish = (error) => {
      pending.delete(canvas)
      if (!controller.signal.aborted) done(error, canvas)
    }
    render(coords, canvas, controller.signal).then(() => finish(null), finish)
    return canvas
  }
  layer.on('tileunload', ({ tile }) => pending.get(tile)?.abort())
  return layer
}

/** Set up the local basemap and the separate, opt-in ForgeSworn street layer. */
export function installMap(map, land) {
  landmarks(map, land)
  map.attributionControl.setPrefix(false)
  map.attributionControl.addAttribution(
    '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · Protomaps',
  )
  grid(false).addTo(map)
  const roads = grid(true)
  const button = $('street-layer'),
    dialog = $('street-consent'),
    status = $('map-status')
  function update() {
    const on = map.hasLayer(roads)
    button.setAttribute('aria-pressed', String(on))
    button.textContent = on ? 'Streets on' : 'Streets'
    status.textContent = !on
      ? 'Local map'
      : !extent.intersects(map.getBounds())
        ? 'Outside street coverage'
        : map.getZoom() < 7
          ? 'Zoom in for streets'
          : 'ForgeSworn · Live'
  }
  roads.on('tileerror', () => {
    if (map.hasLayer(roads)) status.textContent = 'Streets unavailable'
  })
  map.on('moveend', update)
  function stop() {
    map.removeLayer(roads)
    update()
  }
  button.onclick = () => {
    if (map.hasLayer(roads)) return stop()
    dialog.returnValue = 'no'
    dialog.showModal()
  }
  dialog.onclose = () => {
    if (dialog.returnValue !== 'yes') return
    roads.addTo(map)
    update()
  }
  window.addEventListener('pagehide', stop)
  update()
  return stop
}
