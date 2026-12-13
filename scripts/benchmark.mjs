import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import { measure } from '../docs/bench.js'
import { distanceFromCoords } from '../dist/index.js'
import { createGeoWasm } from '../dist/wasm.js'
const bytes = readFileSync('docs/geo.wasm')
const wasm = await createGeoWasm(bytes)
const checksums = []
function report(name, rows) {
  const runs = rows.slice(1)
  if (runs.length !== 7) throw Error('Missing measurements')
  const times = runs
    .map(([time, sum]) => {
      checksums.push(sum)
      return time
    })
    .sort((a, b) => a - b)
  console.log(
    name,
    'median',
    times[3].toFixed(3),
    'ms, range',
    times[0].toFixed(3),
    '–',
    times[6].toFixed(3),
    'ms',
  )
}
console.log(
  cpus()[0].model,
  process.version,
  bytes.length,
  'bytes',
  createHash('sha256').update(bytes).digest('hex'),
)
report(
  'TypeScript',
  Array.from({ length: 8 }, () => measure(distanceFromCoords)),
)
report(
  'Rust/WASM',
  Array.from({ length: 8 }, () => measure(wasm.distance)),
)
report(
  'Rust/native',
  execFileSync('rust/target/release/examples/bench', { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.split(' ').map(Number)),
)
if (!checksums.every((x) => Math.abs(x - checksums[0]) < 0.01)) throw Error('Checksum mismatch')
console.log('Distance sum', checksums[0])
