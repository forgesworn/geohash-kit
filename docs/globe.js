import { bounds, encode } from './lib/index.js'

const cities = [
  ['London', 51.5074, -0.1278],
  ['Kyoto', 35.0116, 135.7681],
  ['Cape Town', -33.925, 18.424],
  ['Reykjavík', 64.146, -21.94],
  ['Valparaíso', -33.047, -71.613],
  ['Sydney', -33.8688, 151.2093],
]
const rad = Math.PI / 180
const canvas = document.querySelector('#globe')
const ctx = canvas.getContext('2d')
const place = document.querySelector('#place')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let width,
  height,
  radius,
  cx,
  cy,
  selection = 0,
  lat = 25,
  lon = -16
let angle = 0,
  target = cities[0],
  drag,
  visible = false,
  frame,
  last = 0
const land = []

// Sample the coastline mask once. Each point stays on the sphere while the view rotates.
export const coastlines = fetch('./land.json')
  .then((response) => response.json())
  .catch(() => [])
async function loadLand() {
  const rings = await coastlines
  const mask = document.createElement('canvas')
  mask.width = 1440
  mask.height = 720
  const c = mask.getContext('2d')
  for (const ring of rings) {
    c.beginPath()
    for (const [x, y] of ring) c.lineTo((x + 180) * 4, (90 - y) * 4)
    c.fill()
  }
  const alpha = c.getImageData(0, 0, 1440, 720).data
  for (let y = -88; y <= 89; y += 0.95) {
    const sy = Math.sin(y * rad),
      ry = Math.cos(y * rad)
    for (let x = -179.9; x < 180; x += 0.95 / ry) {
      if (alpha[4 * (Math.floor(4 * (90 - y)) * 1440 + Math.floor((x + 180) * 4)) + 3] > 80) {
        land.push([ry * Math.sin(x * rad), sy, ry * Math.cos(x * rad)])
      }
    }
  }
  draw()
}

function draw() {
  if (!radius) return
  ctx.clearRect(0, 0, width, height)
  const tilt = Math.cos(lat * rad),
    sin = Math.sin(lat * rad)
  const spin = Math.cos(lon * rad),
    turn = Math.sin(lon * rad)
  function project(x, y) {
    const dy = Math.sin(y * rad),
      z = Math.cos(y * rad) * Math.cos((x - lon) * rad)
    return [
      cx + radius * Math.cos(y * rad) * Math.sin((x - lon) * rad),
      cy - radius * (dy * tilt - z * sin),
      dy * sin + z * tilt,
    ]
  }
  function path(points, colour, weight = 1, fill = null) {
    ctx.beginPath()
    let gap = true
    for (const [x, y, z] of points) {
      if (z < 0) {
        gap = true
        continue
      }
      if (gap) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
      gap = false
    }
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    ctx.strokeStyle = colour
    ctx.lineWidth = weight
    ctx.stroke()
  }
  function ring(x, y, r, stroke, fill = null) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    ctx.stroke()
  }
  for (const scale of [1.09, 1.21]) {
    ctx.setLineDash([2, 5])
    ring(cx, cy, radius * scale, '#60eab634')
    ctx.setLineDash([])
  }
  for (let deg = 0; deg < 360; deg += 3) {
    const v = deg * rad
    path(
      [1.034, deg % 15 === 0 ? 1.068 : 1.046].map((r) => [
        cx + Math.cos(v) * radius * r,
        cy + Math.sin(v) * radius * r,
      ]),
      '#74eac057',
    )
  }
  const sphere = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
  sphere.addColorStop(0, '#0b2422')
  sphere.addColorStop(0.84, '#0a1d1e')
  sphere.addColorStop(0.98, '#123932')
  sphere.addColorStop(1, '#2b6455')
  ctx.shadowBlur = radius * 0.12
  ctx.shadowColor = '#40eac65c'
  ring(cx, cy, radius, '#60eebf99', sphere)
  ctx.shadowBlur = 0
  ctx.save()
  ctx.clip()
  for (let x = -180; x < 180; x += 11.25) {
    path(
      Array.from({ length: 91 }, (_, i) => project(x, i * 2 - 90)),
      x % 45 === 0 ? '#63dfc560' : '#66cfbf32',
      0.85,
    )
  }
  for (let y = -84.375; y < 90; y += 5.625) {
    path(
      Array.from({ length: 181 }, (_, i) => project(i * 2 - 180, y)),
      y % 45 === 0 ? '#63dfc560' : '#66cfbf32',
      0.85,
    )
  }
  const size = radius * 0.0049
  for (const [x, y, z] of land) {
    const nz = turn * x + spin * z
    const depth = y * sin + nz * tilt
    if (depth <= 0) continue
    const px = cx + radius * (x * spin - z * turn),
      py = cy - radius * (y * tilt - nz * sin)
    ctx.fillStyle = depth > 0.75 ? '#80efc0' : depth > 0.4 ? '#53c399' : '#37987e'
    const dot = size * (0.48 + 0.52 * depth)
    ctx.beginPath()
    ctx.arc(px, py, dot, 0, 2 * Math.PI)
    ctx.fill()
  }
  // Highlight actual precision-two grid cells around the selected point.
  const [, y, x] = target
  const b = bounds(encode(y, x, 2))
  const w = b.maxLon - b.minLon,
    h = b.maxLat - b.minLat
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const left = b.minLon + dx * w,
        top = b.maxLat + dy * h
      const centre = dx === 0 && dy === 0
      if (project(left + w / 2, top - h / 2)[2] < 0.1) continue
      path(
        [
          [left, top],
          [left + w, top],
          [left + w, top - h],
          [left, top - h],
          [left, top],
        ].map((p) => project(...p)),
        centre ? '#ddffe1' : '#80ffd988',
        1.2,
        centre ? '#6affbca6' : '#54ffbb38',
      )
    }
  const shade = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius * 0.65, cy + radius)
  shade.addColorStop(0, '#64faba36')
  shade.addColorStop(0.45, '#07100f00')
  shade.addColorStop(1, '#06100fce')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, width, height)
  ctx.restore()

  // An inclined orbital plane with the back half occluded by the sphere.
  const orbit = (a) => {
    const u = Math.cos(a) * radius * 1.41,
      v = Math.sin(a) * radius * 0.39
    return [
      cx + u * 0.932 + v * 0.362,
      cy - u * 0.362 + v * 0.932,
      v < 0 && u * u + v * v < radius * radius ? -1 : 1,
    ]
  }
  path(
    Array.from({ length: 241 }, (_, i) => orbit((i * Math.PI) / 120)),
    '#86ffdd78',
    1,
  )
  for (const phase of [0, 2.3, 4.5]) {
    const [u, v, z] = orbit(angle + phase)
    if (z > 0) {
      ring(u, v, 5, '#afffde55')
      ring(u, v, 2, '#84ffd9', '#bcffe4')
    }
  }
  const [px, py, depth] = project(x, y)
  if (depth > 0) {
    const s = width < 490 ? 11 : 13
    const label = encode(y, x, 6),
      side = px > width * 0.64 ? -1 : 1
    const y2 = py + (py < height * 0.21 ? 1 : -1) * radius * 0.18
    const x2 = Math.min(width - s * 5.5, Math.max(s * 5.5, px + side * radius * 0.44))
    path(
      [
        [px, py],
        [px + side * radius * 0.17, y2],
        [x2, y2],
      ],
      '#b1ffe0',
      1.3,
    )
    ring(px, py, 10, '#dcffef99', '#1a544199')
    ring(px, py, 4, '#fff', '#ecfff9')
    ctx.fillStyle = '#78fbc3'
    ctx.beginPath()
    ctx.roundRect(x2 - s * 2.65, y2 - 1.1 * s, s * 5.3, s * 2.2, 5)
    ctx.fill()
    ctx.fillStyle = '#061e16'
    ctx.font = '650 ' + s + 'px Jet, monospace'
    ctx.textAlign = 'center'
    ctx.fillText(label, x2, y2 + s * 0.34)
  }
}
function resize() {
  width = canvas.clientWidth
  height = canvas.clientHeight
  const ratio = Math.min(devicePixelRatio, 2)
  canvas.width = width * ratio
  canvas.height = height * ratio
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  cx = width / 2
  cy = height * 0.474
  radius = Math.min(width * 0.338, height * 0.403)
  draw()
}
function tick(t) {
  if (!visible || motion.matches) return
  if (t - last > 55) {
    angle += 0.012
    draw()
    last = t
  }
  frame = requestAnimationFrame(tick)
}
function animate() {
  cancelAnimationFrame(frame)
  if (visible && !motion.matches) frame = requestAnimationFrame(tick)
}
new ResizeObserver(resize).observe(canvas)
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting
  animate()
}).observe(canvas)
motion.addEventListener('change', animate)
function choose(next) {
  target = next
  place.textContent = next[0] + '  ·  ' + Math.abs(next[1]).toFixed(2) + '°' + (next[1] < 0 ? 'S' : 'N')
  draw()
}
function change(step) {
  selection = (selection + step + cities.length) % cities.length
  const city = cities[selection]
  lat = city[1] - (city[1] > 0 ? 26 : 15)
  lon = city[2] - 16
  choose(city)
}
function rotate(x, y) {
  lon = ((((x + 540) % 360) + 360) % 360) - 180
  lat = Math.max(-86, Math.min(86, y))
  choose(['Explore', lat, lon])
}
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, y: e.clientY, lat, lon }
}
canvas.onpointermove = (e) => {
  if (!drag) return
  rotate(drag.lon - ((e.clientX - drag.x) * 70) / radius, drag.lat + ((e.clientY - drag.y) * 70) / radius)
}
canvas.onlostpointercapture = () => {
  drag = null
}
canvas.onkeydown = (e) => {
  if (e.key === 'Enter') place.click()
  else if (e.key.startsWith('Arrow')) {
    e.preventDefault()
    rotate(
      lon + ({ ArrowLeft: -8, ArrowRight: 8 }[e.key] || 0),
      lat + ({ ArrowUp: 8, ArrowDown: -8 }[e.key] || 0),
    )
  }
}
document.querySelector('#previous').onclick = () => change(-1)
document.querySelector('#next').onclick = () => change(1)
place.onclick = () => window.dispatchEvent(new CustomEvent('locate', { detail: target.slice(1) }))
choose(target)
loadLand()
