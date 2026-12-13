import { describe, it, expect } from 'vitest'
import {
  encode,
  createGTagLadder,
  planRadiusFilter,
  updateSubscription,
  unionCells,
  intersectCells,
  subtractCells,
  children,
  cellArea,
} from './index.js'
import { distanceFromCoords, initialBearing, getDestinationPoint, project, unproject } from './geodesy.js'
import { splitAtDateline, boundingBox, containsPoint, intersectPolygonsAll, convexHull } from './geometry.js'

describe('relay coverage', () => {
  it('fits exact relay tags to the available ladder and reports spherical excess area', () => {
    const centre = [51.5074, -0.1278] as const
    for (const precision of [5, 6, 9]) {
      const result = planRadiusFilter(...centre, 500, { publisherPrecision: precision })
      expect(result.filter['#g'].length).toBeLessThanOrEqual(32)
      expect(result.filter['#g'].every((h) => h.length <= precision)).toBe(true)
      expect(result.circleArea).toBeCloseTo(Math.PI * 500 ** 2, 2)
      expect(result.excessArea).toBeGreaterThan(0)
      for (let i = 0; i < 360; i++) {
        const [lon, lat] = getDestinationPoint([centre[1], centre[0]], 450, i)
        expect(
          createGTagLadder(encode(lat, lon, precision)).some(([, h]) => result.filter['#g'].includes(h)),
        ).toBe(true)
      }
    }
    expect(planRadiusFilter(...centre, 500, { publisherPrecision: 6 }).filter['#g']).toHaveLength(7)
    expect(() => planRadiusFilter(...centre, 0, { publisherPrecision: 0 })).toThrow(RangeError)
    expect(planRadiusFilter(90, 0, 1e9, { publisherPrecision: 9 }).excessArea).toBeCloseTo(0, 0)
  })
  it('updates exact subscriptions even when the new prefix contains an old one', () => {
    expect(updateSubscription(['gc', 'gc', 'u'], ['g', 'u'])).toEqual({ add: ['g'], remove: ['gc'] })
  })
  it('keeps exact spatial set operations distinct from relay tags', () => {
    expect(unionCells(['u', 'gc'], ['g', 'gcp'])).toEqual(['g', 'u'])
    expect(unionCells(children('gc'), [])).toEqual(['gc'])
    expect(intersectCells(['u', 'gc'], ['g', 'ux', 'f'])).toEqual(['gc', 'ux'])
    const rest = subtractCells(['g'], ['gcp'])
    expect(rest.length).toBe(62)
    expect(unionCells(rest, ['gcp'])).toEqual(['g'])
    expect(intersectCells(rest, ['gcp'])).toEqual([])
    expect(subtractCells(['gcp'], ['g'])).toEqual([])
    expect(rest.reduce((n, c) => n + cellArea(c), 0) + cellArea('gcp')).toBeCloseTo(cellArea('g'), 0)
    for (const invalid of ['', 'zzzzzzzzzzzzz', 'a']) expect(() => unionCells([invalid], [])).toThrow()
  })
})
describe('standalone geography', () => {
  it('projects to local metres through the date line and back', () => {
    const origin: [number, number] = [179.99, 0]
    const p: [number, number] = [-179.99, 0]
    expect(initialBearing(origin, p)).toBeCloseTo(90)
    const xy = project(origin, p)
    expect(xy[0]).toBeCloseTo(distanceFromCoords(0, 179.99, 0, -179.99))
    expect(unproject(origin, xy)[0]).toBeCloseTo(p[0])
    expect(() => project([0, 90], p)).toThrow(RangeError)
  })
  it('splits local geometry without creating a global bounding box', () => {
    const area = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [179, -1],
          [181, -1],
          [181, 1],
          [179, 1],
          [179, -1],
        ],
      ],
    }
    const pieces = splitAtDateline(area)
    expect(pieces).toHaveLength(2)
    for (const p of pieces) {
      const b = boundingBox(p)
      expect(b.minLon).toBeGreaterThanOrEqual(-180)
      expect(b.maxLon).toBeLessThanOrEqual(180)
      expect(b.maxLon - b.minLon).toBeCloseTo(1)
      expect(containsPoint(p, { lon: 0, lat: 0 })).toBe(false)
    }
    expect(intersectPolygonsAll(pieces)).toHaveLength(0)
    expect(
      convexHull([
        [1, 1],
        [0, 0],
        [1, 0],
      ]),
    ).toHaveLength(3)
  })
})

it('agrees with enumerated prefix sets on overlapping inputs', () => {
  const cells = children('g').flatMap((h) => children(h))
  for (let n = 1; n <= 12; n++) {
    const a = [...children('g').filter((_, i) => i % n === 0), ...cells.filter((_, i) => i % 17 === n)]
    const b = [...children('g').filter((_, i) => i % 5 === n % 5), ...cells.filter((_, i) => i % 13 === n)]
    const inSet = (set: string[], cell: string) => set.some((h) => cell.startsWith(h))
    const outputs = [intersectCells(a, b), subtractCells(a, b), unionCells(a, b)]
    const expected = cells.map((c) => {
      const x = inSet(a, c),
        y = inSet(b, c)
      return [x && y, x && !y, x || y]
    })
    expect(cells.map((c) => outputs.map((o) => inSet(o, c)))).toEqual(expected)
  }
})
