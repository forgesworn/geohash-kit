import { BASE32, BASE32_DECODE, isValidGeohash } from './base32.js'

/** Explicit opt-in. Accept bytes supplied by the application without fetching a URL. */
export async function createGeoWasm(bytes: BufferSource) {
  const { instance } = await WebAssembly.instantiate(bytes)
  const api = instance.exports as unknown as {
    geo_encode(lat: number, lon: number, p: number): bigint
    geo_axis(code: bigint, i: number): number
    geo_area(code: bigint): number
    geo_distance(a: number, b: number, c: number, d: number): number
    geo_bearing(a: number, b: number, c: number, d: number): number
    geo_turn(x: number, y: number, bx: number, by: number, cx: number, cy: number): number
    geo_journey(a: number, b: number, c: number, d: number, kmh: number): number
  }
  for (const key of [
    'geo_encode',
    'geo_axis',
    'geo_area',
    'geo_distance',
    'geo_bearing',
    'geo_turn',
    'geo_journey',
  ])
    if (typeof instance.exports[key] !== 'function') throw new RangeError('Missing geo export ' + key)
  function pack(hash: string) {
    if (!isValidGeohash(hash) || hash.length > 12) throw new RangeError('Invalid geohash')
    let code = 1n
    for (const c of hash) code = (code << 5n) + BigInt(BASE32_DECODE[c])
    return code
  }
  return {
    encode(lat: number, lon: number, precision = 5) {
      if (!Number.isFinite(precision) || Math.round(precision) < 1) throw new RangeError('Invalid precision')
      let n = api.geo_encode(lat, lon, Math.min(12, Math.round(precision)))
      if (!n) throw new RangeError('Invalid coordinate')
      let out = ''
      while (n > 1n) {
        out = BASE32[Number(n & 31n)] + out
        n >>= 5n
      }
      return out
    },
    decode(hash: string) {
      const code = pack(hash)
      return {
        lat: api.geo_axis(code, 0),
        lon: api.geo_axis(code, 1),
        error: { lat: api.geo_axis(code, 2), lon: api.geo_axis(code, 3) },
      }
    },
    area: (hash: string) => api.geo_area(pack(hash)),
    distance: api.geo_distance,
    bearing: api.geo_bearing,
    turn: api.geo_turn,
    journey: api.geo_journey,
  }
}
