// Fixed public example only. Never take a user's view as input.
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { parts } from '../docs/tile-paths.js'
const tiles = {}
const source = 'https://dl.forgesworn.dev/rendezvous/tiles/islands/11/'
for (let x = 1021; x <= 1025; x++) {
  for (let y = 679; y <= 682; y++) {
    const key = x + '/' + y
    const res = await fetch(source + key + '.mvt', { redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw Error('Tile unavailable ' + key)
    const selected = parts(new Uint8Array(await res.arrayBuffer())).filter(({ name }) =>
      ['roads', 'water'].includes(name),
    )
    if (!selected.some((layer) => layer.name === 'roads')) throw Error('Missing roads ' + key)
    tiles[key] = Buffer.concat(selected.map((layer) => layer.raw)).toString('base64')
  }
}
const archive = gzipSync(JSON.stringify(tiles), { level: 9 })
await writeFile('docs/london.json.gz', archive)
console.log(Object.keys(tiles).length, 'central London tiles in one file', archive.length, 'bytes')
