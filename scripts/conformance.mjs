import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { encode, decode, cellArea, distanceFromCoords } from '../dist/index.js'
import { initialBearing } from '../dist/geodesy.js'
import { cross2D } from '../dist/geometry.js'
import { createGeoWasm } from '../dist/wasm.js'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const corpus = json('conformance/spatial.v1.json')
assert.equal(corpus.version, 1)
const wasm = await createGeoWasm(readFileSync(process.env.GEO_WASM ?? 'docs/geo.wasm'))
const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz'
const pack = (h) => [...h].reduce((n, c) => n * 32n + BigInt(alphabet.indexOf(c)), 1n)
const lines = []
function check(op, args, expected, actual, portable = args) {
  const line = op + ' ' + portable.join(' ')
  for (const result of actual) compare(result, expected, line)
  lines.push({ op, line, expected })
}
function compare(result, expected, line) {
  if (typeof expected === 'string' || line.startsWith('axis ')) assert.equal(result, expected, line)
  else
    assert.ok(
      Number.isFinite(result) && Math.abs(result - expected) <= Math.max(1e-7, Math.abs(expected) * 1e-12),
      line + ' expected ' + expected + ' got ' + result,
    )
}
const attempt = (fn) => {
  try {
    return fn()
  } catch (e) {
    if (e instanceof RangeError) return ''
    throw e
  }
}
const inputs = [
  ...corpus.encode,
  ...json('vectors/core.encode.v1.json').cases.map(({ input, expected }) => [
    input.lat,
    input.lon,
    input.precision,
    expected,
  ]),
]
for (const [a, b, p, h] of inputs)
  check('encode', [a, b, p], h, [attempt(() => encode(a, b, p)), attempt(() => wasm.encode(a, b, p))])
function decoded(obj) {
  return [obj.lat, obj.lon, obj.error.lat, obj.error.lon]
}
for (const { input, expected } of json('vectors/core.decode.v1.json').cases) {
  const actual = [decoded(decode(input)), decoded(wasm.decode(input))]
  decoded(expected).forEach((val, i) =>
    check(
      'axis',
      [input, i],
      val,
      actual.map((a) => a[i]),
      [pack(input), i],
    ),
  )
}
for (const [h, area] of corpus.area) check('area', [h], area, [cellArea(h), wasm.area(h)], [pack(h)])
const ts = {
  distance: distanceFromCoords,
  bearing: (a, b, c, d) => initialBearing([b, a], [d, c]),
  journey: (a, b, c, d, s) => (distanceFromCoords(a, b, c, d) * 0.06) / s,
  turn: (x, y, a, b, c, d) => cross2D([x, y], [a, b], [c, d]),
}
for (const op of Object.keys(ts))
  for (const row of corpus[op]) {
    const args = row.slice(0, -1)
    check(op, args, row.at(-1), [ts[op](...args), wasm[op](...args)])
  }
// Reproducible differential corpus across all precisions, in addition to frozen answers.
let seed = 927
function next() {
  seed = (1664525 * seed + 1013904223) >>> 0
  return seed / 2 ** 32
}
for (let i = 0; i < 240; i++) {
  const args = [next() * 180 - 90, next() * 360 - 180, 1 + (i % 12)]
  const h = encode(...args)
  check('encode', args, h, [wasm.encode(...args)])
  const d = decoded(wasm.decode(h))
  decoded(decode(h)).forEach((v, j) => check('axis', [h, j], v, [d[j]], [pack(h), j]))
}
console.log('TypeScript and shipped WASM', lines.length, 'checks')
function verify(exe, args, tests) {
  const out = execFileSync(exe, args, { input: tests.map((t) => t.line + '\n').join(''), encoding: 'utf8' })
    .trimEnd()
    .split(/\r?\n/)
  assert.equal(out.length, tests.length)
  tests.forEach(({ op, line, expected }, i) => {
    if (op === 'planning') {
      const fields = out[i].split(' ').map(Number)
      expected.forEach((v, j) => compare(fields[j], v, line))
    } else {
      if (op !== 'encode') assert.notEqual(out[i].trim(), '')
      compare(op === 'encode' ? out[i] : Number(out[i]), expected, line)
    }
  })
  console.log(exe, tests.length, 'checks')
}
if (!process.argv.includes('--web'))
  verify(
    'rust/target/release/examples/check',
    [],
    [
      ...lines,
      ...corpus.planning.map(({ times, weights, max, total, spread }) => ({
        op: 'planning',
        line: 'planning ' + [...times, ...weights].join(' '),
        expected: [max, total, spread],
      })),
    ],
  )
if (process.argv.includes('--mobile')) {
  verify('java', ['-jar', 'rust/target/geo.jar'], lines)
  verify('rust/target/swift-check', [], lines)
}
