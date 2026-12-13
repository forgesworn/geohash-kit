// geohash-kit/coverage — polygon-to-geohash coverage, GeoJSON, convex hull

import { bounds as geohashBounds, children as geohashChildren } from './core.js'
import type { GeohashBounds } from './core.js'
import type { PolygonInput } from './geojson.js'

// Re-export GeohashBounds for convenience
export type { GeohashBounds } from './core.js'
export type { PolygonInput, GeoJSONPolygon, GeoJSONMultiPolygon } from './geojson.js'

import { regions, type Region, type RegionOptions } from './regions.js'
import { subdivide, type Containment } from './subdivision.js'
import { validateGeohash } from './base32.js'

// --- Point-in-polygon (ray-casting) ---

/**
 * Ray-casting algorithm: test whether a point [x, y] lies inside a polygon.
 * Polygon is an array of [x, y] vertices (closed automatically).
 */
export function pointInPolygon(
  point: [number, number],
  polygon: [number, number][],
): boolean {
  const [px, py] = point
  let inside = false

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]

    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }

  return inside
}

/**
 * Test whether all four corners of bounds lie inside the polygon.
 */
export function boundsFullyInsidePolygon(
  bounds: GeohashBounds,
  polygon: [number, number][],
): boolean {
  const corners: [number, number][] = [
    [bounds.minLon, bounds.minLat],
    [bounds.maxLon, bounds.minLat],
    [bounds.maxLon, bounds.maxLat],
    [bounds.minLon, bounds.maxLat],
  ]
  if (!corners.every((c) => pointInPolygon(c, polygon))) return false

  // For concave polygons, all corners can be inside while the polygon edge
  // cuts through the cell. If any polygon edge intersects a cell edge, the
  // cell is not fully inside.
  const boundsEdges: [[number, number], [number, number]][] = [
    [corners[0], corners[1]],
    [corners[1], corners[2]],
    [corners[2], corners[3]],
    [corners[3], corners[0]],
  ]
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    for (const be of boundsEdges) {
      if (segmentsIntersect(be[0], be[1], polygon[j], polygon[i])) return false
    }
  }
  return true
}

/**
 * Test whether a bounds rectangle overlaps a polygon at all.
 * Checks: (1) any bounds corner inside polygon, (2) any polygon vertex inside bounds,
 * (3) any edge intersection.
 */
export function boundsOverlapsPolygon(
  bounds: GeohashBounds,
  polygon: [number, number][],
): boolean {
  const corners: [number, number][] = [
    [bounds.minLon, bounds.minLat],
    [bounds.maxLon, bounds.minLat],
    [bounds.maxLon, bounds.maxLat],
    [bounds.minLon, bounds.maxLat],
  ]

  // Any bounds corner inside polygon?
  if (corners.some((c) => pointInPolygon(c, polygon))) return true

  // Any polygon vertex inside bounds?
  for (const [px, py] of polygon) {
    if (px >= bounds.minLon && px <= bounds.maxLon && py >= bounds.minLat && py <= bounds.maxLat) {
      return true
    }
  }

  // Check edge intersections between bounds edges and polygon edges
  const boundsEdges: [[number, number], [number, number]][] = [
    [corners[0], corners[1]],
    [corners[1], corners[2]],
    [corners[2], corners[3]],
    [corners[3], corners[0]],
  ]

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const polyEdge: [[number, number], [number, number]] = [polygon[j], polygon[i]]
    for (const boundsEdge of boundsEdges) {
      if (segmentsIntersect(boundsEdge[0], boundsEdge[1], polyEdge[0], polyEdge[1])) {
        return true
      }
    }
  }

  return false
}

/** Test whether two line segments (a1->a2) and (b1->b2) intersect. */
function segmentsIntersect(
  a1: [number, number], a2: [number, number],
  b1: [number, number], b2: [number, number],
): boolean {
  const d1 = cross(b1, b2, a1)
  const d2 = cross(b1, b2, a2)
  const d3 = cross(a1, a2, b1)
  const d4 = cross(a1, a2, b2)

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true
  }

  if (d1 === 0 && onSegment(b1, b2, a1)) return true
  if (d2 === 0 && onSegment(b1, b2, a2)) return true
  if (d3 === 0 && onSegment(a1, a2, b1)) return true
  if (d4 === 0 && onSegment(a1, a2, b2)) return true

  return false
}

function cross(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function onSegment(a: [number, number], b: [number, number], p: [number, number]): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
         Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
}

// --- polygonToGeohashes — recursive subdivision ---

export { coverRadius, type RadiusOptions } from './radius.js'
export type { Containment } from './subdivision.js'
export type { RegionOptions } from './regions.js'

export interface CoverageOptions extends RegionOptions {
  minPrecision?: number
  maxPrecision?: number
  maxCells?: number
  mergeThreshold?: number
}

function classify(cell: GeohashBounds, polygons: Region[]): Containment {
  let result: Containment = 'outside'
  for (const { outer, holes, box } of polygons) {
    if (cell.maxLon < box.minLon || cell.minLon > box.maxLon ||
        cell.maxLat < box.minLat || cell.minLat > box.maxLat) continue
    if (!boundsOverlapsPolygon(cell, outer) || holes.some(h => boundsFullyInsidePolygon(cell, h))) continue
    if (boundsFullyInsidePolygon(cell, outer) && !holes.some(h => boundsOverlapsPolygon(cell, h))) return 'inside'
    result = 'uncertain'
  }
  return result
}

/** Conservatively classify the entire cell. Boundary contact or partial overlap is uncertain. */
export function classifyContainment(hash: string, polygon: PolygonInput, options: RegionOptions = {}): Containment {
  if (!hash.length) throw new RangeError('A non-empty geohash is required')
  return classify(geohashBounds(hash), regions(polygon, options))
}

/** Compact a polygon or union of polygons under a global cell budget, preserving holes.
 * Set antimeridian to 'wrap' to interpret long edges as dateline crossings.
 */
export function polygonToGeohashes(
  input: PolygonInput,
  options: CoverageOptions = {},
): string[] {
  // Parse and validate options upfront (shared by single and multi paths)
  const { minPrecision: rawMin = 1, maxPrecision: rawMax = 9, maxCells = 500, mergeThreshold: rawThreshold = 1.0 } = options
  if (!Number.isFinite(rawMin)) throw new RangeError(`Invalid minPrecision: ${rawMin}`)
  if (!Number.isFinite(rawMax)) throw new RangeError(`Invalid maxPrecision: ${rawMax}`)
  if (!Number.isFinite(maxCells) || maxCells < 1) throw new RangeError(`Invalid maxCells: ${maxCells}`)
  if (!Number.isFinite(rawThreshold)) throw new RangeError(`Invalid mergeThreshold: ${rawThreshold}`)
  const minPrecision = Math.max(1, Math.min(9, Math.round(rawMin)))
  const maxPrecision = Math.max(minPrecision, Math.min(9, Math.round(rawMax)))
  const threshold = Math.max(0, Math.min(1, rawThreshold))

  const polygons = regions(input, options)
  return subdivide(cell => classify(cell, polygons), minPrecision, maxPrecision,
    Math.floor(maxCells), Math.round(24 + threshold * 8))
}

/**
 * Post-processing merge: bottom-up consolidation of sibling sets.
 * When at least `minSiblings` of 32 children of a parent are present,
 * replace them with the parent. With `minSiblings < 32` this trades a
 * tiny boundary overshoot for a significantly smaller result array.
 * Iterates from finest to coarsest so merges can cascade.
 */
function mergeCompleteSiblings(hashes: string[], minPrecision: number, minSiblings = 30): string[] {
  const set = new Set(hashes)
  let maxP = 0
  for (const h of set) {
    if (h.length > maxP) maxP = h.length
  }

  for (let p = maxP; p > minPrecision; p--) {
    const parentCounts = new Map<string, number>()
    for (const h of set) {
      if (h.length === p) {
        const parent = h.slice(0, -1)
        parentCounts.set(parent, (parentCounts.get(parent) ?? 0) + 1)
      }
    }

    for (const [parent, count] of parentCounts) {
      if (count >= minSiblings) {
        // Near-complete or complete — replace children with parent
        for (const ch of geohashChildren(parent)) {
          set.delete(ch)
        }
        set.add(parent)
      }
    }
  }

  return Array.from(set)
}

// --- geohashesToConvexHull — reconstruct editable polygon ---

/** 2D cross product of vectors OA and OB where O is the origin. */
function cross2D(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/**
 * Compute the convex hull of a set of `[x, y]` points using Andrew's
 * monotone chain algorithm. O(n log n).
 *
 * Returns the hull vertices in counter-clockwise winding order.
 * Handles edge cases: empty input, single point, two points, collinear
 * points, and duplicates (automatically deduplicated).
 */
export function convexHull(input: [number, number][]): [number, number][] {
  // Deduplicate
  const seen = new Set<string>()
  const points: [number, number][] = []
  for (const p of input) {
    const key = `${p[0]},${p[1]}`
    if (!seen.has(key)) {
      seen.add(key)
      points.push(p)
    }
  }

  if (points.length <= 2) return points

  // Sort by x then y
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])

  // Andrew's monotone chain — lower hull
  const lower: [number, number][] = []
  for (const p of points) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }

  // Upper hull
  const upper: [number, number][] = []
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }

  // Remove last point of each half because it's repeated
  lower.pop()
  upper.pop()

  return [...lower, ...upper]
}

/**
 * Compute a convex hull polygon from an array of geohash strings.
 * Collects all unique cell corners, then builds the hull using
 * Andrew's monotone chain algorithm.
 * Returns `[lon, lat][]`.
 *
 * **Antimeridian:** throws by default if the input hashes straddle ±180° longitude.
 * Set antimeridian to 'wrap' here and in polygonToGeohashes for dateline-crossing hulls.
 * Planar pointInPolygon still requires unwrapped longitudes.
 */
export function geohashesToConvexHull(hashes: string[], options: RegionOptions = {}): [number, number][] {
  if (hashes.length === 0) return []

  // Collect unique corners from all geohash bounding boxes
  const seen = new Set<string>()
  const points: [number, number][] = []

  for (const hash of hashes) {
    const b = geohashBounds(hash)
    const corners: [number, number][] = [
      [b.minLon, b.minLat],
      [b.maxLon, b.minLat],
      [b.maxLon, b.maxLat],
      [b.minLon, b.maxLat],
    ]
    for (const c of corners) {
      const key = `${c[0]},${c[1]}`
      if (!seen.has(key)) {
        seen.add(key)
        points.push(c)
      }
    }
  }

  if (points.length < 3) return points

  // Guard: antimeridian-straddling hashes produce hulls that break planar geometry
  let min = Infinity, max = -Infinity
  for (const [x] of points) { min = Math.min(min,x); max = Math.max(max,x) }
  if (max - min > 180) {
    if (options.antimeridian === 'wrap') {
      const shifted = points.map(([x,y]): [number,number] => [x < 0 ? x + 360 : x,y])
      const hull = convexHull(shifted)
      if (hull.some(([x]) => x - hull[0][0] > 180)) throw new RangeError('Hull is wider than a hemisphere')
      return hull.map(([x,y]) => [x > 180 ? x - 360 : x,y])
    }
    throw new Error(
      'Geohashes straddle the antimeridian (±180° longitude). ' +
      'Split into separate sets and compute hulls independently.',
    )
  }

  return convexHull(points)
}

// --- deduplicateGeohashes ---

export interface DeduplicateOptions {
  /**
   * Allow near-complete sibling merges (30/32) for a smaller result array.
   * Trades a tiny boundary overshoot for fewer cells. Default: `false` (exact).
   */
  lossy?: boolean
}

/**
 * Remove redundant geohashes and merge sibling groups.
 * 1. Remove any geohash whose ancestor (shorter prefix) is already in the set.
 * 2. Merge sibling sets bottom-up — exact (all 32) by default, or
 *    near-complete (≥30/32) when `lossy: true`.
 */
export function deduplicateGeohashes(hashes: string[], options: DeduplicateOptions = {}): string[] {
  // Validate all input hashes
  for (const h of hashes) validateGeohash(h)

  // Step 1: remove children when ancestor is present
  const set = new Set(hashes)
  const filtered = Array.from(set).filter((h) => {
    for (let len = 1; len < h.length; len++) {
      if (set.has(h.slice(0, len))) return false
    }
    return true
  })

  // Step 2: merge sibling groups bottom-up
  const minSiblings = options.lossy ? 30 : 32
  return mergeCompleteSiblings(filtered, 1, minSiblings).sort()
}

// --- geohashesToGeoJSON ---

export interface GeohashGeoJSON {
  type: 'FeatureCollection'
  features: {
    type: 'Feature'
    geometry: { type: 'Polygon'; coordinates: [number, number][][] }
    properties: { geohash: string; precision: number }
  }[]
}

/**
 * Convert an array of geohash strings to a GeoJSON FeatureCollection
 * of polygon rectangles, suitable for rendering on a MapLibre map.
 */
export function geohashesToGeoJSON(hashes: string[]): GeohashGeoJSON {
  return {
    type: 'FeatureCollection',
    features: hashes.map((hash) => {
      const b = geohashBounds(hash)
      return {
        type: 'Feature' as const,
        geometry: {
          type: 'Polygon' as const,
          coordinates: [[
            [b.minLon, b.minLat],
            [b.maxLon, b.minLat],
            [b.maxLon, b.maxLat],
            [b.minLon, b.maxLat],
            [b.minLon, b.minLat],
          ]],
        },
        properties: { geohash: hash, precision: hash.length },
      }
    }),
  }
}