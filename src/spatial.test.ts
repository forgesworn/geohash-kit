import { describe, expect, it } from 'vitest'
import {
  bounds,
  cellDimensions,
  children,
  classifyContainment,
  contains,
  coverRadius,
  createGTagLadder,
  createRadiusFilter,
  createGeohashIndex,
  decode,
  distanceFromCoords,
  encode,
  geohashesToConvexHull,
  matchesAny,
  neighbour,
  polygonToGeohashes,
} from './index.js'

type Ring = [number, number][]
const dateline: Ring = [
  [179, -1],
  [-179, -1],
  [-179, 1],
  [179, 1],
]
const wrap = { antimeridian: 'wrap' } as const

describe('coverage invariants', () => {
  it('measures the budget after exact merges', () => {
    const london: Ring = [
      [-0.2, 51.45],
      [-0.05, 51.45],
      [-0.05, 51.55],
      [-0.2, 51.55],
    ]
    const full = polygonToGeohashes(london, { maxPrecision: 7, maxCells: 50000 })
    expect(full.length).toBeLessThan(1000)
    expect(polygonToGeohashes(london, { maxPrecision: 7, maxCells: 1000 })).toEqual(full)
  })
  it('never merges siblings below the requested precision in a MultiPolygon', () => {
    const { minLon: x, maxLon: X, minLat: y, maxLat: Y } = bounds('gcpv')
    const d = 1e-5
    const ring: Ring = [
      [x + d, y + d],
      [X - d, y + d],
      [X - d, Y - d],
      [x + d, Y - d],
    ]
    const multi = { type: 'MultiPolygon' as const, coordinates: [[ring]] }
    const opts = { minPrecision: 5, maxPrecision: 5 }
    expect(polygonToGeohashes(multi, opts)).toEqual(children('gcpv'))
    expect(() => polygonToGeohashes(multi, { ...opts, maxCells: 1 })).toThrow(RangeError)
  })
  it('validates every outer ring and hole', () => {
    const bad = [
      [1, 91],
      [0, 90],
      [1, 89],
    ]
    const outer = [
      [-5, 85],
      [5, 85],
      [0, 90],
    ]
    for (const coordinates of [[[bad]], [[outer, bad]]]) {
      expect(() => polygonToGeohashes({ type: 'MultiPolygon', coordinates })).toThrow(RangeError)
    }
  })
  it('wraps dateline polygons, holes and hulls without filling Greenwich', () => {
    const hole = [
      [179.5, -0.5],
      [179.5, 0.5],
      [-179.5, 0.5],
      [-179.5, -0.5],
    ]
    const polygon = { type: 'Polygon' as const, coordinates: [dateline, hole] }
    const cover = polygonToGeohashes(polygon, { ...wrap, maxCells: 2000, maxPrecision: 5 })
    for (const lon of [179.8, -179.8, 0]) {
      expect(matchesAny(encode(0, lon, 6), cover)).toBe(false)
      expect(classifyContainment(encode(0, lon, 6), polygon, wrap)).toBe('outside')
    }
    const pair = [179.75, -179.75].map((lon) => encode(0.75, lon, 6))
    for (const hash of pair) {
      expect(matchesAny(hash, cover)).toBe(true)
      expect(classifyContainment(hash, polygon, wrap)).toBe('inside')
    }
    const hull = geohashesToConvexHull(pair, wrap)
    expect(hull.every(([lon]) => Math.abs(lon) > 179)).toBe(true)
    expect(polygonToGeohashes(hull, wrap).length).toBeGreaterThan(0)
  })
  it('distinguishes boundary cells and cells fully inside a region', () => {
    const ring: Ring = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]
    expect(classifyContainment(encode(1, 0.3, 5), ring)).toBe('uncertain')
    expect(classifyContainment(encode(0, 0, 6), ring)).toBe('inside')
  })
})

describe('radius, index and uncertainty', () => {
  it.each([
    [51.5074, -0.1278, 500],
    [69.6, 18.9, 5000],
    [-20, -179.999, 1000],
    [89.999, 10, 400],
  ])('covers the circle at %s, %s within a cell budget', (lat, lon, radius) => {
    const cells = coverRadius(lat, lon, radius, { maxCells: 32, mode: 'cover' })
    expect(cells.length).toBeLessThanOrEqual(32)
    expect(createRadiusFilter(lat, lon, radius, { maxCells: 32 })['#g']).toEqual(cells)
    const rad = Math.PI / 180
    const a = lat * rad
    for (const fraction of [0, 0.5, 0.9, 1]) {
      const d = (radius * fraction) / 6371000
      for (let i = 0; i < 360; i++) {
        const b = i * rad
        const y = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(b))
        const x =
          lon +
          Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(y)) / rad
        const hash = encode(y / rad, ((x + 540) % 360) - 180, 9)
        if (!createGTagLadder(hash).some(([, v]) => cells.includes(v))) throw Error('Missed ' + hash)
      }
    }
  })
  it('rejects impossible budgets and invalid radii and covers the whole globe', () => {
    expect(() => coverRadius(0, 0, 100, { maxCells: 1 })).toThrow(RangeError)
    expect(() => coverRadius(0, 0, -1)).toThrow(RangeError)
    expect(coverRadius(0, 0, 21000000)).toEqual(children(''))
    expect(coverRadius(0, 0, 0)).toEqual([encode(0, 0, 9)])
  })
  it('indexes both prefix directions including short candidates', () => {
    const candidates = ['gcpvj0', 'gcpvj2', 'u']
    const index = createGeohashIndex(candidates)
    for (const h of ['gcp', 'gcpvj2', 'gcpvj1', 'gcpvj00', 'u5', 'x']) {
      expect(index.matches(h)).toBe(matchesAny(h, candidates))
    }
    expect(() => index.matches('bad!')).toThrow()
    expect(contains('gcp', 'gcpv')).toBe(true)
  })
  it('measures the actual cell and bounds the distance to every corner', () => {
    const equator = cellDimensions(encode(0, 0, 7))
    const hash = encode(60, 0, 7)
    const { widthMetres, heightMetres, radiusMetres } = cellDimensions(hash)
    expect(widthMetres / equator.widthMetres).toBeCloseTo(0.5, 3)
    expect(heightMetres).toBeCloseTo(equator.heightMetres, 5)
    const c = decode(hash),
      b = bounds(hash)
    for (const lat of [b.minLat, b.maxLat])
      for (const lon of [b.minLon, b.maxLon]) {
        expect(distanceFromCoords(c.lat, c.lon, lat, lon)).toBeLessThanOrEqual(radiusMetres)
      }
    const polar = encode(90, 0, 12)
    expect(bounds(neighbour(polar, 'e')).maxLat).toBe(90)
  })
})

it('spends spare radius cells on the edges with the most excess area', () => {
  const area = (hash: string) => {
    const dimensions = cellDimensions(hash)
    return dimensions.widthMetres * dimensions.heightMetres
  }
  const cover = coverRadius(51.5074, -0.1278, 500)
  expect(cover.reduce((sum, hash) => sum + area(hash), 0)).toBeLessThan(2 * Math.PI * 500 ** 2)
  expect(cover).toEqual([...cover].sort())
})
