import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { parts, trace } from '../docs/tile-paths.js'

// A 256-unit roads layer with MoveTo(5,6) then LineTo(+3,-2) and (-2,+1).
const feature = [24, 2, 34, 8, 9, 10, 12, 18, 6, 3, 3, 2]
const layer = [120, 2, 10, 5, ...Buffer.from('roads'), 18, feature.length, ...feature, 40, 128, 2]
const tile = Uint8Array.from([26, layer.length, ...layer])
const [roads] = parts(tile)
assert.equal(roads.name, 'roads')
assert.equal(roads.extent, 256)
assert.deepEqual(roads.raw, tile)
const path = []
const ctx = {
  moveTo: (x, y) => path.push(['M', x, y]),
  lineTo: (x, y) => path.push(['L', x, y]),
  closePath: () => path.push(['Z']),
}
trace(roads, ctx)
assert.deepEqual(path, [
  ['M', 5, 6],
  ['L', 8, 4],
  ['L', 6, 5],
])
// Filling an open river would draw a triangle between its endpoints.
path.length = 0
trace(roads, ctx, 3)
assert.deepEqual(path, [])
const polygon = [24, 3, 34, 9, 9, 10, 12, 18, 6, 3, 3, 2, 15]
trace({ bytes: Uint8Array.from([18, polygon.length, ...polygon]) }, ctx, 3)
assert.deepEqual(path.at(-1), ['Z'])
assert.throws(() => parts(tile.slice(0, -1)), RangeError)
assert.throws(() => parts(Uint8Array.of(26, 1, 128)), RangeError)
assert.throws(() => parts(new Uint8Array(3 * 1024 * 1024)), RangeError)
for (const bytes of [[0], [9, 1], [10, 1, 1], [8, 0, 1], [255, 255, 255, 255, 15]]) {
  const malformed = Uint8Array.from([18, bytes.length + 4, 24, 2, 34, bytes.length, ...bytes])
  assert.throws(() => trace({ bytes: malformed }, ctx), RangeError)
}
console.log('Tile layers, signed coordinates, truncation and invalid commands passed')

const sample = JSON.parse(gunzipSync(readFileSync('docs/london.json.gz')))
assert.equal(Object.keys(sample).length, 20)
for (const encoded of Object.values(sample)) {
  const layers = parts(Buffer.from(encoded, 'base64'))
  assert.ok(layers.some(({ name }) => name === 'roads'))
  for (const layer of layers) {
    assert.ok(['roads', 'water'].includes(layer.name))
    path.length = 0
    trace(layer, ctx, 2)
    trace(layer, ctx, 3)
    if (layer.name === 'roads') assert.ok(path.length)
  }
}
console.log('Decoded all 20 London tiles')
