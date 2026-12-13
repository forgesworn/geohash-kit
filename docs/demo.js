import './globe.js'
import { measure } from './bench.js'
import { createGeoWasm } from './lib/wasm.js'
import {
  cellDimensions,
  classifyContainment,
  cellArea,
  planRadiusFilter,
  updateSubscription,
  encode,
  decode,
  bounds,
  neighbours,
  children,
  contains,
  matchesAny,
  distance,
  distanceFromCoords,
  radiusToPrecision,
  precisionToRadius,
  polygonToGeohashes,
  geohashesToGeoJSON,
  geohashesToConvexHull,
  deduplicateGeohashes,
  pointInPolygon,
  createGTagLadder,
  createGTagFilter,
  createGTagFilterFromGeohashes,
  expandRings,
  nearbyFilter,
  parseGTags,
  bestGeohash,
} from './lib/index.js'

// --- Map setup ---
const map = L.map('map', {
  scrollWheelZoom: false,
  zoomControl: false,
  preferCanvas: true,
  zoomAnimation: false,
}).setView([51.5074, -0.1278], 12)
L.control.zoom({ position: 'topright' }).addTo(map)
window._map = map // Expose for demo video recording

const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  maxZoom: 20,
  maxNativeZoom: 19,
})
new IntersectionObserver(([entry], observer) => {
  if (entry.isIntersecting) {
    if (document.querySelector('#street-layer').checked) streets.addTo(map)
    observer.disconnect()
  }
}).observe(document.querySelector('#map'))

// --- Layer groups (one per tab, swapped on tab switch) ---
const layers = {
  radius: L.layerGroup(),
  explore: L.layerGroup().addTo(map),
  cover: L.layerGroup().addTo(map),
  nostr: L.layerGroup().addTo(map),
}

// --- State ---
let activeTab = 'explore'
let exploreMode = 'encode' // 'encode' | 'distance' | 'children'
let exploreLatLng = null
let distancePointA = null
let distancePointB = null
let coverPolygon = null
let coverVertices = []
let coverDrawing = false
let coverPolyline = null
let coverHashes = null
let showHull = false
let showGeoJSON = false
let coverPolygonLayer = null // reference to the user's drawn polygon outline
let pipMarker = null

// --- Tab switching ---
const tabs = document.querySelectorAll('.tab')
const panels = document.querySelectorAll('.panel-content')

let precisionTimer
function stopTour() {
  clearInterval(precisionTimer)
  precisionTimer = undefined
  document.getElementById('play-precision').textContent = '▷ Play'
}
function switchTab(tab) {
  if (tab !== 'explore') stopTour()
  activeTab = tab
  document.querySelector('#panel').scrollTop = 0
  tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.tab === tab)))

  tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === tab))
  panels.forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab))

  // Show/hide layers
  Object.entries(layers).forEach(([key, layer]) => {
    if (key === tab) map.addLayer(layer)
    else map.removeLayer(layer)
  })

  // Reset drawing state when leaving cover tab
  if (tab !== 'cover' && coverDrawing) {
    cancelDrawing()
  }

  // Start drawing mode when entering cover tab (if no polygon yet)
  if (tab === 'cover' && !coverPolygon) {
    startDrawing()
  }
}

tabs.forEach((t) =>
  t.addEventListener('click', () => {
    switchTab(t.dataset.tab)
    if (activeTab === 'explore') setExploreMode('encode')
    if (activeTab === 'nostr') onNostrClick(exploreLatLng)
    if (activeTab === 'radius') renderRadius()
    if (activeTab === 'cover') {
      if (coverPolygon) map.fitBounds(coverVertices, { padding: [20, 20] })
      else map.setView(exploreLatLng, 12)
    }
  }),
)

// Initial state
switchTab('explore')

// --- Map click handler (delegates to active tab) ---
map.on('click', (e) => {
  e.latlng = e.latlng.wrap()
  if (activeTab === 'radius') {
    exploreLatLng = e.latlng
    renderRadius()
  } else if (activeTab === 'explore') onExploreClick(e.latlng)
  else if (activeTab === 'cover') onCoverClick(e.latlng)
  else if (activeTab === 'nostr') onNostrClick(e.latlng)
})

// --- Precision colour scale (neon/cyberpunk) ---
const PRECISION_COLOURS = [
  '', // 0 (unused)
  '#fca984', // 1 — magenta
  '#d946ef', // 2
  '#a855f7', // 3 — purple
  '#6366f1', // 4
  '#49c6ac', // 5 — blue
  '#65cde6', // 6 — cyan
  '#10b981', // 7
  '#22c55e', // 8 — green
  '#84cc16', // 9 — lime
]

function hashColour(hash) {
  return PRECISION_COLOURS[hash.length] || PRECISION_COLOURS[5]
}

// --- Precision → zoom level mapping ---
const PRECISION_ZOOM = [0, 3, 5, 7, 9, 11, 13, 15, 17, 19]

// --- Helper: draw a geohash cell on a layer ---
function drawCell(layer, hash, opts = {}) {
  const b = bounds(hash)
  const offset = 360 * Math.round((map.getCenter().lng - (b.minLon + b.maxLon) / 2) / 360)
  const rect = L.rectangle(
    [
      [b.minLat, b.minLon + offset],
      [b.maxLat, b.maxLon + offset],
    ],
    {
      color: opts.color || hashColour(hash),
      fillColor: opts.fillColor || opts.color || hashColour(hash),
      fillOpacity: opts.fillOpacity ?? 0.25,
      weight: opts.weight ?? 1,
    },
  )
  rect.addTo(layer)
  return rect
}

// --- Helper: format code snippet ---
function codeSnippet(lines) {
  return lines
    .map((l) =>
      l
        .replace(/('.*?')/g, '<span class="str">$1</span>')
        .replace(/(\d+\.?\d*)/g, '<span class="num">$1</span>')
        .replace(/\b(import|from|const)\b/g, '<span class="kw">$1</span>'),
    )
    .join('\n')
}

// --- Helper: format distance ---
function formatDistance(metres) {
  if (metres >= 1000) return `${(metres / 1000).toFixed(2)} km`
  return `${metres.toFixed(1)} m`
}

// =====================================================
//  EXPLORE TAB — mode switcher
// =====================================================

const exploreModeEncode = document.getElementById('explore-mode-encode')
const exploreModeDistance = document.getElementById('explore-mode-distance')
const exploreModeChildren = document.getElementById('explore-mode-children')
const exploreHint = document.querySelector('[data-panel="explore"] .hint')

function setExploreMode(mode) {
  exploreMode = mode
  layers.explore.clearLayers()

  // Toggle active button
  exploreModeEncode.classList.toggle('active', mode === 'encode')
  exploreModeDistance.classList.toggle('active', mode === 'distance')
  exploreModeChildren.classList.toggle('active', mode === 'children')

  // Toggle panels
  document.getElementById('explore-info').classList.add('hidden')
  document.getElementById('explore-distance-info').classList.add('hidden')
  document.getElementById('explore-children-info').classList.add('hidden')

  if (mode === 'encode' && exploreLatLng) renderExplore()
  if (mode === 'children' && exploreLatLng) renderChildren()
  // Update hint
  if (mode === 'encode') exploreHint.textContent = 'Click anywhere on the map to encode a geohash.'
  else if (mode === 'distance') {
    exploreHint.textContent = 'Click two points on the map to measure distance.'
    distancePointA = null
    distancePointB = null
  } else if (mode === 'children') exploreHint.textContent = 'Click anywhere to see the 32 child cells.'
}

exploreModeEncode.addEventListener('click', () => setExploreMode('encode'))
exploreModeDistance.addEventListener('click', () => setExploreMode('distance'))
exploreModeChildren.addEventListener('click', () => setExploreMode('children'))

function onExploreClick(latlng) {
  if (exploreMode === 'encode') {
    exploreLatLng = latlng
    renderExplore()
  } else if (exploreMode === 'distance') {
    onDistanceClick(latlng)
  } else if (exploreMode === 'children') {
    exploreLatLng = latlng
    renderChildren()
  }
}

// --- Encode mode ---

document.getElementById('explore-precision').addEventListener('change', () => {
  if (exploreLatLng && exploreMode === 'encode') renderExplore()
  if (exploreLatLng && exploreMode === 'children') renderChildren()
  if (exploreMode === 'distance' && distancePointA && distancePointB) renderDistance()
})

function renderExplore() {
  const { lat, lng: lon } = exploreLatLng
  const precision = parseInt(document.getElementById('explore-precision').value)

  const hash = encode(lat, lon, precision)
  const decoded = decode(hash)
  document.getElementById('privacy').value = precision
  document.getElementById('precision-size').textContent = hash + ' · ' + formatArea(cellArea(hash))
  const adj = neighbours(hash)
  const cellRadius = precisionToRadius(precision)

  // Show precision selector in encode mode
  document.getElementById('explore-info').classList.remove('hidden')
  document.getElementById('explore-hash').textContent = hash
  document.getElementById('explore-decoded').textContent =
    `${decoded.lat.toFixed(6)}, ${decoded.lon.toFixed(6)}`
  document.getElementById('explore-error').textContent =
    `\u00b1${decoded.error.lat.toFixed(6)}\u00b0 lat, \u00b1${decoded.error.lon.toFixed(6)}\u00b0 lon`
  const size = cellDimensions(hash)
  document.getElementById('dimensions').textContent =
    formatDistance(size.widthMetres) + ' × ' + formatDistance(size.heightMetres)
  document.getElementById('explore-radius').textContent = formatDistance(size.radiusMetres)
  document.getElementById('explore-r2p').textContent =
    `${formatDistance(cellRadius)} \u2192 precision ${radiusToPrecision(cellRadius)}`

  document.getElementById('explore-code').innerHTML = codeSnippet([
    `import { encode, decode, neighbours, precisionToRadius, radiusToPrecision } from 'geohash-kit'`,
    ``,
    `const hash = encode(${lat.toFixed(9)}, ${lon.toFixed(9)}, ${precision})`,
    `// '${hash}'`,
    ``,
    `const decoded = decode('${hash}')`,
    `// { lat: ${decoded.lat.toFixed(6)}, lon: ${decoded.lon.toFixed(6)} }`,
    ``,
    `const adj = neighbours('${hash}')`,
    `// { n: '${adj.n}', ne: '${adj.ne}', e: '${adj.e}', ... }`,
    ``,
    `const radius = precisionToRadius(${precision})`,
    `// ${cellRadius} metres`,
    ``,
    `radiusToPrecision(${cellRadius})`,
    `// ${radiusToPrecision(cellRadius)}`,
  ])

  // Draw cells
  layers.explore.clearLayers()
  if (precisionTimer && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    map.flyTo([lat, lon], PRECISION_ZOOM[precision], { duration: 0.7 })
  else map.setView([lat, lon], PRECISION_ZOOM[precision])
  drawCell(layers.explore, hash, { color: '#6df7c3', fillOpacity: 0.35, weight: 2 })
  L.circleMarker([lat, lon], {
    radius: 5,
    fillColor: '#63ffc2',
    color: '#fff',
    fillOpacity: 1,
    weight: 2,
  }).addTo(layers.explore)
  Object.values(adj).forEach((h) => drawCell(layers.explore, h, { fillOpacity: 0.12, weight: 1 }))
}

// --- Distance mode ---

function onDistanceClick(latlng) {
  if (!distancePointA || distancePointB) {
    distancePointA = latlng
    distancePointB = null
    layers.explore.clearLayers()
    L.circleMarker(latlng, { radius: 8, color: '#fca984', fillColor: '#fca984', fillOpacity: 0.8 }).addTo(
      layers.explore,
    )
    exploreHint.textContent = 'Now click a second point.'
    document.getElementById('explore-distance-info').classList.add('hidden')
  } else {
    distancePointB = latlng
    renderDistance()
    exploreHint.textContent = 'Click two points on the map to measure distance.'
  }
}

function renderDistance() {
  layers.explore.clearLayers()
  for (const [point, color] of [
    [distancePointA, '#fca984'],
    [distancePointB, '#84cc16'],
  ]) {
    L.circleMarker(point, { radius: 8, color, fillOpacity: 0.8 }).addTo(layers.explore)
  }
  L.polyline([distancePointA, distancePointB], { color: '#6df7c3', weight: 2, dashArray: '6, 8' }).addTo(
    layers.explore,
  )
  const precision = parseInt(document.getElementById('explore-precision').value)
  const hashA = encode(distancePointA.lat, distancePointA.lng, precision)
  const hashB = encode(distancePointB.lat, distancePointB.lng, precision)
  const dist = distance(hashA, hashB)
  const coordDist = distanceFromCoords(
    distancePointA.lat,
    distancePointA.lng,
    distancePointB.lat,
    distancePointB.lng,
  )
  const cont = contains(hashA, hashB)
  const match = matchesAny(hashA, [hashB])

  drawCell(layers.explore, hashA, { color: '#fca984', fillOpacity: 0.2, weight: 2 })
  drawCell(layers.explore, hashB, { color: '#84cc16', fillOpacity: 0.2, weight: 2 })

  document.getElementById('explore-distance-info').classList.remove('hidden')
  document.getElementById('distance-hash-a').textContent = hashA
  document.getElementById('distance-hash-b').textContent = hashB
  document.getElementById('distance-result').textContent =
    `${formatDistance(dist)} (cell centres) · ${formatDistance(coordDist)} (exact)`
  document.getElementById('distance-contains').textContent = `contains: ${cont} · matchesAny: ${match}`

  document.getElementById('distance-code').innerHTML = codeSnippet([
    `import { distance, distanceFromCoords, contains, matchesAny } from 'geohash-kit'`,
    ``,
    `distance('${hashA}', '${hashB}')`,
    `// ${formatDistance(dist)}`,
    ``,
    `distanceFromCoords(${distancePointA.lat.toFixed(9)}, ${distancePointA.lng.toFixed(9)}, ${distancePointB.lat.toFixed(9)}, ${distancePointB.lng.toFixed(9)})`,
    `// ${formatDistance(coordDist)}`,
    ``,
    `contains('${hashA}', '${hashB}') // ${cont}`,
    `matchesAny('${hashA}', ['${hashB}']) // ${match}`,
  ])
}

// --- Children mode ---

function renderChildren() {
  const { lat, lng: lon } = exploreLatLng
  const precision = parseInt(document.getElementById('explore-precision').value)
  const hash = encode(lat, lon, precision)
  const kids = children(hash)

  layers.explore.clearLayers()

  // Draw parent cell outline
  drawCell(layers.explore, hash, { fillOpacity: 0.05, weight: 2, color: '#6df7c3' })

  // Draw all 32 children
  kids.forEach((k) => drawCell(layers.explore, k, { fillOpacity: 0.3, weight: 1 }))

  document.getElementById('explore-children-info').classList.remove('hidden')
  document.getElementById('children-parent').textContent = `${hash} (precision ${precision})`
  document.getElementById('children-list').textContent = kids.join(', ')

  document.getElementById('children-code').innerHTML = codeSnippet([
    `import { children } from 'geohash-kit'`,
    ``,
    `const kids = children('${hash}')`,
    `// 32 children at precision ${precision + 1}`,
    `// ['${kids[0]}', '${kids[1]}', '${kids[2]}', ...]`,
  ])

  // Zoom to show children (one level deeper than parent)
  map.setView([lat, lon], PRECISION_ZOOM[Math.min(precision + 1, 9)] || 11)
}

// =====================================================
//  COVER TAB — click-to-draw polygon
// =====================================================

const coverMaxCells = document.getElementById('cover-max-cells')
const coverMaxCellsValue = document.getElementById('cover-max-cells-value')
const coverMerge = document.getElementById('cover-merge')
const coverMergeValue = document.getElementById('cover-merge-value')
const coverClear = document.getElementById('cover-clear')
const coverFinish = document.getElementById('cover-finish')
const coverDrawingEl = document.getElementById('cover-drawing')
const coverVertexCount = document.getElementById('cover-vertex-count')
const coverToggleHull = document.getElementById('cover-toggle-hull')
const coverToggleGeoJSON = document.getElementById('cover-toggle-geojson')

coverMaxCells.addEventListener('input', () => {
  coverMaxCellsValue.textContent = coverMaxCells.value
  if (coverPolygon) renderCover()
})

coverMerge.addEventListener('input', () => {
  coverMergeValue.textContent = coverMerge.value
  if (coverPolygon) renderCover()
})

coverClear.addEventListener('click', () => {
  $('import-status').textContent = ''
  coverPolygon = null
  coverVertices = []
  coverHashes = null
  coverPolygonLayer = null
  pipMarker = null
  showHull = false
  showGeoJSON = false
  coverToggleHull.classList.remove('toggled')
  coverToggleGeoJSON.classList.remove('toggled')
  document.getElementById('cover-geojson-wrap').classList.add('hidden')
  document.getElementById('cover-pip').classList.add('hidden')
  layers.cover.clearLayers()
  document.getElementById('cover-info').classList.add('hidden')
  startDrawing()
})

coverFinish.addEventListener('click', () => finishPolygon())

coverToggleHull.addEventListener('click', () => {
  showHull = !showHull
  coverToggleHull.classList.toggle('toggled', showHull)
  if (coverHashes) renderCoverLayers()
})

coverToggleGeoJSON.addEventListener('click', () => {
  showGeoJSON = !showGeoJSON
  coverToggleGeoJSON.classList.toggle('toggled', showGeoJSON)
  document.getElementById('cover-geojson-wrap').classList.toggle('hidden', !showGeoJSON)
  if (showGeoJSON && coverHashes) {
    const geojson = geohashesToGeoJSON(coverHashes)
    document.getElementById('cover-geojson').textContent = JSON.stringify(geojson, null, 2)
  }
})

function startDrawing() {
  coverDrawing = true
  coverVertices = []
  coverDrawingEl.classList.remove('hidden')
  coverVertexCount.textContent = '0 vertices'
  if (coverPolyline) {
    layers.cover.removeLayer(coverPolyline)
    coverPolyline = null
  }
}

function cancelDrawing() {
  coverDrawing = false
  coverVertices = []
  coverDrawingEl.classList.add('hidden')
  if (coverPolyline) {
    layers.cover.removeLayer(coverPolyline)
    coverPolyline = null
  }
  layers.cover.clearLayers()
}

function onCoverClick(latlng) {
  // Point-in-polygon test when polygon is drawn but not in drawing mode
  if (!coverDrawing && coverPolygon && coverHashes) {
    const x = latlng.lng + 360 * Math.round((coverVertices[0].lng - latlng.lng) / 360)
    const inside = pointInPolygon(
      [x, latlng.lat],
      coverVertices.map((p) => [p.lng, p.lat]),
    )
    const relation = classifyContainment(encode(latlng.lat, latlng.lng, 6), coverPolygon, {
      antimeridian: 'wrap',
    })
    document.getElementById('cover-pip').classList.remove('hidden')
    document.getElementById('cover-pip-result').textContent =
      `(${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}) → ${inside} · p6 cell: ${relation}`
    document.getElementById('cover-pip-result').style.color = inside ? '#22c55e' : '#ef5350'

    // Show marker on map
    if (pipMarker) layers.cover.removeLayer(pipMarker)
    pipMarker = L.circleMarker(latlng, {
      radius: 7,
      color: inside ? '#22c55e' : '#ef5350',
      fillColor: inside ? '#22c55e' : '#ef5350',
      fillOpacity: 0.8,
      weight: 2,
    }).addTo(layers.cover)
    return
  }
  if (!coverDrawing) return

  // Check if clicking near the first vertex to close the polygon
  if (coverVertices.length >= 3) {
    const first = coverVertices[0]
    const dist = map.latLngToContainerPoint(latlng).distanceTo(map.latLngToContainerPoint(first))
    if (dist < 15) {
      finishPolygon()
      return
    }
  }

  if (coverVertices.length) latlng.lng += 360 * Math.round((coverVertices.at(-1).lng - latlng.lng) / 360)
  coverVertices.push(latlng)

  // Draw vertex marker
  L.circleMarker(latlng, {
    radius: 6,
    color: '#6df7c3',
    fillColor: '#6df7c3',
    fillOpacity: 0.8,
    weight: 2,
  }).addTo(layers.cover)

  // Update preview polyline
  if (coverPolyline) layers.cover.removeLayer(coverPolyline)
  if (coverVertices.length > 1) {
    coverPolyline = L.polyline(coverVertices, {
      color: '#6df7c3',
      weight: 2,
      dashArray: '6, 8',
    }).addTo(layers.cover)
  }

  // Update vertex count
  const n = coverVertices.length
  coverVertexCount.textContent = `${n} ${n === 1 ? 'vertex' : 'vertices'}`
}

function finishPolygon() {
  if (coverVertices.length < 3) return

  coverDrawing = false
  coverDrawingEl.classList.add('hidden')

  // Convert to [lon, lat] pairs and close the ring
  coverPolygon = coverVertices.map((ll) => [ll.wrap().lng, ll.lat])
  coverPolygon.push([...coverPolygon[0]])

  layers.cover.clearLayers()
  coverPolyline = null

  // Draw the polygon outline and keep a reference
  coverPolygonLayer = L.polygon(coverVertices, {
    color: '#6df7c3',
    fillColor: '#6df7c3',
    fillOpacity: 0.05,
    weight: 2,
  }).addTo(layers.cover)

  renderCover()
}

function renderCover() {
  const maxCells = parseInt(coverMaxCells.value)
  const mergeThreshold = parseFloat(coverMerge.value)

  try {
    coverHashes = polygonToGeohashes(coverPolygon, { maxCells, mergeThreshold, antimeridian: 'wrap' })
  } catch (err) {
    coverHashes = null
    layers.cover.clearLayers()
    if (coverPolygonLayer) coverPolygonLayer.addTo(layers.cover)
    document.getElementById('cover-geojson').textContent = ''
    document.getElementById('cover-info').classList.remove('hidden')
    document.getElementById('cover-count').textContent = `Error: ${err.message}`
    document.getElementById('cover-range').textContent = '\u2014'
    document.getElementById('cover-dedup').textContent = '\u2014'
    document.getElementById('cover-code').innerHTML = ''
    return
  }

  // Dedup stats
  const deduped = deduplicateGeohashes(coverHashes)
  const dedupLossy = deduplicateGeohashes(coverHashes, { lossy: true })

  // Precision range
  const precisions = coverHashes.map((h) => h.length)
  const minP = Math.min(...precisions)
  const maxP = Math.max(...precisions)

  // Update panel
  document.getElementById('cover-info').classList.remove('hidden')
  document.getElementById('cover-count').textContent = `${coverHashes.length} cells`
  document.getElementById('cover-dedup').textContent = `${deduped.length} exact · ${dedupLossy.length} lossy`
  document.getElementById('cover-range').textContent = minP === maxP ? `${minP}` : `${minP}\u2013${maxP}`

  const polyStr = coverPolygon.map((p) => `[${p[0].toFixed(6)}, ${p[1].toFixed(6)}]`).join(', ')
  document.getElementById('cover-code').innerHTML = codeSnippet([
    `import { polygonToGeohashes, deduplicateGeohashes,`,
    `         geohashesToGeoJSON, geohashesToConvexHull } from 'geohash-kit'`,
    ``,
    `const hashes = polygonToGeohashes(`,
    `  [${polyStr}],`,
    `  { maxCells: ${maxCells}, mergeThreshold: ${mergeThreshold}, antimeridian: 'wrap' }`,
    `)`,
    `// ${coverHashes.length} cells (precision ${minP === maxP ? minP : minP + '\u2013' + maxP})`,
    ``,
    `deduplicateGeohashes(hashes) // ${deduped.length} cells`,
    `deduplicateGeohashes(hashes, { lossy: true }) // ${dedupLossy.length} cells`,
    ``,
    `geohashesToGeoJSON(hashes) // GeoJSON FeatureCollection`,
    `geohashesToConvexHull(hashes, { antimeridian: 'wrap' }) // [[lon, lat], ...]`,
  ])

  // Update GeoJSON panel if visible
  if (showGeoJSON) {
    const geojson = geohashesToGeoJSON(coverHashes)
    document.getElementById('cover-geojson').textContent = JSON.stringify(geojson, null, 2)
  }

  renderCoverLayers()
}

function renderCoverLayers() {
  // Clear all layers, then re-add only the user's polygon outline
  layers.cover.clearLayers()
  if (coverPolygonLayer) layers.cover.addLayer(coverPolygonLayer)
  if (coverVertices.length <= 100)
    coverVertices.forEach((v, i) => {
      const marker = L.marker(v, {
        icon: L.divIcon({ className: 'edit-node', iconSize: [12, 12] }),
        draggable: true,
        title: 'Move vertex ' + (i + 1),
      }).addTo(layers.cover)
      marker.on('dragend', () => {
        const pos = marker.getLatLng()
        coverVertices[i] = pos
        finishPolygon()
      })
    })

  // Draw coverage cells
  if (coverHashes) {
    coverHashes.forEach((h) => drawCell(layers.cover, h))
  }

  // Draw convex hull if toggled
  if (showHull && coverHashes) {
    const hull = geohashesToConvexHull(coverHashes, { antimeridian: 'wrap' })
    if (hull.length >= 3) {
      const hullLatLngs = hull.map((p) => [p[1], p[0] + 360 * Math.round((map.getCenter().lng - p[0]) / 360)]) // [lon, lat] → [lat, lon]
      L.polygon(hullLatLngs, {
        color: '#fca984',
        fillColor: '#fca984',
        fillOpacity: 0.08,
        weight: 3,
        dashArray: '8, 6',
      }).addTo(layers.cover)
    }
  }
}

// =====================================================
//  NOSTR TAB
// =====================================================

const nostrRings = document.getElementById('nostr-rings')
const nostrRingsValue = document.getElementById('nostr-rings-value')
const nostrRadius = document.getElementById('nostr-radius')
const nostrPrecision = document.getElementById('nostr-precision')
let nostrLatLng = null

nostrRings.addEventListener('input', () => {
  nostrRingsValue.textContent = nostrRings.value
  if (nostrLatLng) renderNostr()
})

nostrRadius.addEventListener('change', () => {
  if (nostrLatLng) renderNostr()
})

nostrPrecision.addEventListener('change', () => {
  if (nostrLatLng) renderNostr()
})

function onNostrClick(latlng) {
  nostrLatLng = latlng
  renderNostr()
}

// Ring colour bands (centre → outer)
const RING_COLOURS = ['#49c6ac', '#65cde6', '#22c55e', '#fca984']

function renderNostr() {
  const { lat, lng: lon } = nostrLatLng
  const radius = Math.max(100, Math.min(100000, parseInt(nostrRadius.value) || 5000))
  nostrRadius.value = radius
  const ringCount = parseInt(nostrRings.value)

  const precision = parseInt(nostrPrecision.value)
  const hash = encode(lat, lon, precision)
  const ladder = createGTagLadder(hash)
  const filter = createGTagFilter(lat, lon, radius)
  const nearby = nearbyFilter(lat, lon, { precision, rings: ringCount })
  const rings = expandRings(hash, ringCount)

  // Mock event tags for parseGTags/bestGeohash demo
  const mockTags = ladder.map((t) => ['g', t[1]])
  const parsed = parseGTags(mockTags)
  const best = bestGeohash(mockTags)

  // Update panel
  document.getElementById('nostr-info').classList.remove('hidden')

  document.getElementById('nostr-ladder').innerHTML = ladder.map((t) => `["g", "${t[1]}"]`).join('\n')

  document.getElementById('nostr-filter').innerHTML = JSON.stringify(filter, null, 2)

  // createGTagFilterFromGeohashes — from the ring expansion hashes
  const ringHashes = rings.flat()
  const fromHashes = createGTagFilterFromGeohashes(ringHashes)
  document.getElementById('nostr-from-hashes').innerHTML = JSON.stringify(fromHashes, null, 2)

  document.getElementById('nostr-nearby').innerHTML = JSON.stringify(nearby, null, 2)

  document.getElementById('nostr-parse').innerHTML = [
    `parseGTags(tags) → ${parsed.length} tags found`,
    `bestGeohash(tags) → "${best}"`,
  ].join('\n')

  document.getElementById('nostr-code').innerHTML = codeSnippet([
    `import { createGTagLadder, createGTagFilter,`,
    `         createGTagFilterFromGeohashes, nearbyFilter,`,
    `         expandRings, parseGTags, bestGeohash } from 'geohash-kit'`,
    ``,
    `const ladder = createGTagLadder('${hash}')`,
    `// ${ladder.length} tags from precision 1 to ${hash.length}`,
    ``,
    `const filter = createGTagFilter(${lat.toFixed(9)}, ${lon.toFixed(9)}, ${radius})`,
    `// { '#g': [${filter['#g']
      .slice(0, 3)
      .map((h) => `'${h}'`)
      .join(', ')}, ...] }`,
    ``,
    `const hashes = expandRings('${hash}', ${ringCount}).flat()`,
    `createGTagFilterFromGeohashes(hashes)`,
    `// { '#g': [...] } — from pre-computed geohash set`,
    ``,
    `const nearby = nearbyFilter(${lat.toFixed(9)}, ${lon.toFixed(9)}, { precision: ${hash.length}, rings: ${ringCount} })`,
    `// { '#g': [...] } — ${nearby['#g'].length} hashes`,
    ``,
    `const best = bestGeohash(ladder) // '${best}'`,
    `const all = parseGTags(ladder) // ${parsed.length} tags`,
  ])

  // Draw rings
  layers.nostr.clearLayers()
  rings.forEach((ring, i) => {
    const colour = RING_COLOURS[i] || RING_COLOURS[RING_COLOURS.length - 1]
    ring.forEach((h) =>
      drawCell(layers.nostr, h, {
        color: colour,
        fillColor: colour,
        fillOpacity: i === 0 ? 0.35 : 0.15,
        weight: i === 0 ? 2 : 1,
      }),
    )
  })

  // Zoom to precision level
  map.setView([lat, lon], PRECISION_ZOOM[precision] || 11)
}

const $ = (id) => document.getElementById(id)
let fullRadius = true
let previousKeys
function formatArea(m2) {
  return m2 >= 1e6
    ? (m2 / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 2 }) + ' km²'
    : m2.toLocaleString('en-GB', { maximumFractionDigits: 1 }) + ' m²'
}

function renderRadius() {
  const { lat, lng: lon } = exploreLatLng
  const cell = encode(lat, lon, +$('privacy').value)
  $('precision-size').textContent = cell + ' · ' + formatArea(cellArea(cell))
  const metres = +$('metres').value
  const maxCells = +$('budget').value
  $('budget').disabled = !fullRadius
  $('metres-out').textContent = formatDistance(metres)
  $('budget-out').textContent = fullRadius ? maxCells : '—'
  const publisherPrecision = +$('publisher').value
  $('publisher-out').textContent = publisherPrecision
  $('adapt-filter').disabled = !fullRadius
  const adapted = fullRadius && $('adapt-filter').checked
  const plan = planRadiusFilter(lat, lon, metres, {
    maxCells,
    publisherPrecision: adapted ? publisherPrecision : 9,
  })
  const filter = fullRadius ? plan.filter : createGTagFilter(lat, lon, metres)
  const hashes = filter['#g']
  const keys = new Set(hashes)
  const delta = updateSubscription(previousKeys ?? [], hashes)
  $('delta').textContent =
    'Relay update   +' + delta.add.length + ' add   −' + delta.remove.length + ' remove'
  previousKeys = hashes
  $('area-report').textContent = fullRadius
    ? formatArea(plan.circleArea) + ' circle · ' + formatArea(plan.excessArea) + ' extra'
    : 'A single ring can miss events inside the circle.'
  $('useful').parentElement.hidden = !fullRadius
  $('useful').style.width = Math.min(100, (100 * plan.circleArea) / plan.coveredArea) + '%'
  const layer = layers.radius
  layer.clearLayers()
  const circle = L.circle([lat, lon], {
    radius: metres,
    color: '#fff',
    weight: 1.5,
    dashArray: '5,4',
    fill: false,
  })
  map.fitBounds(L.latLng(lat, lon).toBounds(metres * 2), { padding: [38, 38], maxZoom: 18, animate: false })
  for (const hash of hashes) drawCell(layer, hash, { color: '#69efc4', fillOpacity: 0.18 })
  circle.addTo(layer)
  L.circleMarker([lat, lon], {
    radius: 5,
    weight: 2,
    color: '#fff',
    fillColor: '#6df7c3',
    fillOpacity: 1,
  }).addTo(layer)
  let hits = 0
  const r = Math.PI / 180,
    d = (metres * 0.9) / 6371000,
    a = lat * r
  for (let i = 0; i < 360; i++) {
    const y = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(i * r))
    const x =
      lon +
      Math.atan2(Math.sin(i * r) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(y)) / r
    const hash = encode(y / r, ((x + 540) % 360) - 180, publisherPrecision)
    const hit = createGTagLadder(hash).some(([, tag]) => keys.has(tag))
    if (hit) hits++
    if (i % 4 === 0)
      L.circleMarker([y / r, x], {
        radius: 2,
        stroke: false,
        fillOpacity: 1,
        fillColor: hit ? '#83ffbf' : '#ff845d',
      }).addTo(layer)
  }
  $('comparison').textContent = hits + '/360 hits · ' + hashes.length + ' cells'
  const method = fullRadius ? 'createRadiusFilter' : 'createGTagFilter'
  $('radius-code').textContent =
    'import { ' +
    method +
    " } from 'geohash-kit'\n\n" +
    'const filter = ' +
    method +
    '(' +
    lat.toFixed(6) +
    ', ' +
    lon.toFixed(6) +
    ', ' +
    metres +
    (fullRadius
      ? ', { maxCells: ' + maxCells + ', maxPrecision: ' + (adapted ? publisherPrecision : 9) + ' }'
      : '') +
    ')\n\n' +
    '// ' +
    JSON.stringify(filter)
}

for (const id of ['metres', 'budget', 'publisher', 'adapt-filter']) $(id).oninput = renderRadius
for (const id of ['ring', 'disc'])
  $(id).onclick = () => {
    fullRadius = id === 'disc'
    $('disc').classList.toggle('active', fullRadius)
    $('ring').classList.toggle('active', !fullRadius)
    renderRadius()
  }
function locate(lat, lon, precision = 5) {
  encode(lat, lon, precision)
  exploreLatLng = L.latLng(lat, lon)
  $('explore-precision').value = precision
  switchTab('explore')
  setExploreMode('encode')
  $('search').value = ''
  $('notice').textContent = ''
}
window.addEventListener('locate', (e) => {
  locate(...e.detail)
  $('playground').scrollIntoView()
})
document.querySelector('.lookup').onsubmit = (e) => {
  e.preventDefault()
  const text = $('search').value.trim().toLowerCase()
  try {
    if (/^[0-9bcdefghjkmnpqrstuvwxyz]{1,9}$/.test(text)) {
      const { lat, lon } = decode(text)
      locate(lat, lon, text.length)
    } else {
      const pair = text.split(/[\s,]+/)
      if (pair.length !== 2 || pair.includes('')) throw Error()
      locate(...pair.map(Number))
    }
  } catch {
    $('notice').textContent = 'Use a 1–9 character geohash or a pair such as 51.5, -0.12.'
  }
}
for (const [i, btn] of [...document.querySelectorAll('[data-recipe]')].entries()) {
  let cells = ''
  for (let x = 0; x < 17; x++)
    for (let y = 0; y < 7; y++) {
      const d = Math.hypot(x - 8, y - 3)
      const lit = [
        Math.abs(x - 8) <= 2 && y >= 1 && y <= 5,
        Math.abs(x - 8 + y * 0.55) < 3.5 && y >= 1 && y <= 5,
        d < 2.9,
      ][i]
      cells +=
        '<rect x="' +
        (x * 17 + 2) +
        '" y="' +
        (y * 17 + 2) +
        '" width="14" height="14" rx="1" fill="' +
        (lit ? '#66fbc1' : '#6fd8b1') +
        '" opacity="' +
        (lit ? 0.24 + 0.55 * (1 - d / 6) : 0.11) +
        '"/>'
    }
  btn.querySelector('svg').innerHTML =
    cells +
    [
      '<path d="M145 0V120" stroke="white" stroke-dasharray="4 4"/>',
      '<path d="M81 63 113 16 197 31 149 98 74 89Z" stroke="white" fill="none"/>',
      '<circle cx="145" cy="60" r="43" stroke="white" fill="none"/><circle cx="145" cy="60" r="4" fill="white"/>',
    ][i]
  btn.onclick = () => {
    if (i === 2) {
      switchTab('nostr')
      onNostrClick(L.latLng(51.5074, -0.1278))
    } else {
      switchTab('cover')
      coverClear.click()
      const example =
        i === 0
          ? [
              [0.8, 179.5],
              [0.6, 180.7],
              [-0.45, 180.5],
              [-0.8, 179.6],
            ]
          : [
              [51.52, -0.18],
              [51.53, -0.115],
              [51.51, -0.084],
              [51.486, -0.107],
              [51.5, -0.156],
            ]
      coverVertices = example.map((p) => L.latLng(p))
      map.fitBounds(coverVertices, { padding: [30, 30], animate: false })
      finishPolygon()
    }
    $('playground').scrollIntoView()
  }
}
for (const block of document.querySelectorAll('.code-block')) {
  const action = document.createElement('button')
  action.className = 'copy-code'
  action.textContent = block.id === 'cover-geojson' ? 'Copy GeoJSON' : 'Copy code'
  block.before(action)
  action.onclick = async () => {
    if (!block.textContent) return
    try {
      await navigator.clipboard.writeText(block.textContent)
      const label = action.textContent
      action.disabled = true
      action.textContent = 'Copied ✓'
      setTimeout(() => {
        action.textContent = label
        action.disabled = false
      }, 1300)
    } catch {
      window.getSelection().selectAllChildren(block)
    }
  }
}
document.querySelector('.copy').onclick = async function () {
  try {
    await navigator.clipboard.writeText(this.dataset.copy)
    const label = this.innerHTML
    this.disabled = true
    this.textContent = 'Copied ✓'
    setTimeout(() => {
      this.innerHTML = label
      this.disabled = false
    }, 1300)
  } catch {
    window.getSelection().selectAllChildren(this)
  }
}

$('street-layer').onchange = () => {
  if ($('street-layer').checked) streets.addTo(map)
  else map.removeLayer(streets)
}
function showPrecision(p) {
  if (activeTab !== 'explore') switchTab('explore')
  $('explore-precision').value = p
  setExploreMode('encode')
}
$('privacy').oninput = () => {
  stopTour()
  showPrecision($('privacy').value)
}
$('play-precision').onclick = () => {
  if (precisionTimer) {
    stopTour()
    return
  }
  $('play-precision').textContent = 'Ⅱ Stop'
  let p = 1
  precisionTimer = setInterval(() => {
    if (p >= 9) stopTour()
    else showPrecision(++p)
  }, 1250)
  showPrecision(p)
}
$('share-cell').onclick = async () => {
  // Never place the original coordinates in the URL.
  const precision = Math.min(5, +$('privacy').value)
  const h = encode(exploreLatLng.lat, exploreLatLng.lng, precision)
  const url = new URL(location.href)
  url.search = ''
  url.hash = new URLSearchParams({
    cell: h,
    tool: activeTab === 'radius' ? 'radius' : 'explore',
    metres: $('metres').value,
    budget: $('budget').value,
    p: $('publisher').value,
    adapt: +$('adapt-filter').checked,
    disc: +fullRadius,
  })
  try {
    await navigator.clipboard.writeText(url.href)
  } catch {
    window.prompt('Copy area link', url.href)
  }
  $('share-status').textContent =
    ' Shared area ' + h + ' · ' + formatArea(cellArea(h)) + '. The link uses the cell centre.'
}
$('undo').onclick = () => {
  if (!coverVertices.length) return
  const keep = coverVertices.slice(0, -1)
  coverClear.click()
  for (const point of keep) onCoverClick(point)
}
function download(name, object) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(object)], { type: 'application/geo+json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
$('save-cells').onclick = () => {
  if (coverHashes) download('cells.geojson', geohashesToGeoJSON(coverHashes))
}
$('save-shape').onclick = () => {
  if (coverPolygon) download('area.geojson', { type: 'Polygon', coordinates: [coverPolygon] })
}
$('import-file').onchange = async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    if (file.size > 1024 * 1024) throw Error('Choose a file up to 1 MB.')
    const raw = await file.text()
    let points,
      route = false
    if (/\.gpx$/i.test(file.name)) {
      if (/<!DOCTYPE/i.test(raw)) throw Error('Use plain GPX without a doctype.')
      const xml = new DOMParser().parseFromString(raw, 'application/xml')
      const track = xml.querySelector('trkseg,rte')
      if (xml.querySelector('parsererror') || !track || xml.querySelectorAll('trkseg,rte').length !== 1)
        throw Error('Choose one GPX track segment or route.')
      points = [...track.querySelectorAll('trkpt,rtept')].map((el) =>
        ['lon', 'lat'].map((k) => (el.getAttribute(k)?.trim() ? Number(el.getAttribute(k)) : NaN)),
      )
      route = true
    } else {
      let data = JSON.parse(raw)
      if (data.type === 'FeatureCollection' && data.features.length === 1) data = data.features[0]
      if (data.type === 'Feature') data = data.geometry
      if (data.type === 'LineString') {
        points = data.coordinates
        route = true
      } else if (data.type === 'Polygon' && data.coordinates.length === 1) points = data.coordinates[0]
      else throw Error('Choose one simple GeoJSON polygon or line.')
    }
    if (!Array.isArray(points) || points.length < (route ? 2 : 3) || points.length > 2000)
      throw Error('Use up to 2,000 vertices and at least two track points or three polygon vertices.')
    const locations = []
    for (const [x, y] of points) {
      encode(y, x)
      const lon = locations.length ? x + 360 * Math.round((locations.at(-1).lng - x) / 360) : x
      locations.push(L.latLng(y, lon))
    }
    if (!route && locations[0].equals(locations.at(-1))) locations.pop()
    if (!route && locations.length < 3) throw Error('Choose a polygon with at least three vertices.')
    switchTab('cover')
    coverClear.click()
    map.fitBounds(locations, { padding: [28, 28], maxZoom: 17, animate: false })
    if (route) {
      cancelDrawing()
      const p = +$('privacy').value
      const keys = [...new Set(points.map(([x, y]) => encode(y, x, p)))]
      for (const h of keys) drawCell(layers.cover, h)
      L.polyline(locations, { color: '#6df7c3', weight: 3 }).addTo(layers.cover)
      $('import-status').textContent =
        points.length +
        ' route samples in ' +
        keys.length +
        ' cells at precision ' +
        p +
        '. Only recorded points are counted. '
      const save = document.createElement('button')
      save.className = 'btn btn-clear'
      save.textContent = 'Save sample cells ↓'
      save.onclick = () => download('samples.geojson', geohashesToGeoJSON(keys))
      $('import-status').append(save)
    } else {
      coverVertices = locations
      finishPolygon()
      $('import-status').textContent =
        'Loaded ' +
        locations.length +
        ' vertices.' +
        (locations.length <= 100 ? ' Drag a vertex to edit.' : '')
    }
  } catch (err) {
    $('import-status').textContent = err.message
  }
}
$('benchmark').onclick = async () => {
  const button = $('benchmark')
  button.disabled = true
  const status = $('speed-status')
  try {
    status.textContent = 'Loading the local WASM module…'
    const wasm = await createGeoWasm(await (await fetch('./geo.wasm')).arrayBuffer())
    const times = [[], []]
    const fns = [distanceFromCoords, wasm.distance]
    let sum
    for (let i = 0; i < 8; i++) {
      status.textContent = i ? 'Run ' + i + ' of 7' : 'Warming up…'
      for (const j of [i % 2, 1 - (i % 2)]) {
        await new Promise(requestAnimationFrame)
        const [elapsed, result] = measure(fns[j])
        sum ??= result
        if (!Number.isFinite(result) || Math.abs(sum - result) > 0.01)
          throw Error('Distance checksums differ.')
        if (i) times[j].push(elapsed)
      }
    }
    const medians = times.map((t) => t.sort((a, b) => a - b)[3])
    ;['ts', 'wasm'].forEach((key, i) => {
      $(key + '-time').textContent = medians[i].toFixed(2) + ' ms'
      $(key + '-bar').style.width = (medians[i] / Math.max(0.001, ...medians)) * 100 + '%'
    })
    status.textContent = 'Median time · matching distance totals · lower is faster'
    button.textContent = 'Run again ↻'
  } catch (err) {
    status.textContent = err.message
  } finally {
    button.disabled = false
  }
}
const shared = new URLSearchParams(location.hash.slice(1))
if (/^[0-9bcdefghjkmnpqrstuvwxyz]{1,5}$/.test(shared.get('cell') ?? '')) {
  $('street-layer').checked = false
  map.removeLayer(streets)
  const h = shared.get('cell')
  const { lat, lon } = decode(h)
  locate(lat, lon, h.length)
  if (shared.get('tool') === 'radius') {
    for (const [key, id] of [
      ['metres', 'metres'],
      ['budget', 'budget'],
      ['p', 'publisher'],
    ])
      if (shared.has(key)) $(id).value = shared.get(key)
    $('adapt-filter').checked = shared.get('adapt') !== '0'
    switchTab('radius')
    $(shared.get('disc') === '0' ? 'ring' : 'disc').click()
  }
  $('playground').scrollIntoView()
} else locate(51.5074, -0.1278)
