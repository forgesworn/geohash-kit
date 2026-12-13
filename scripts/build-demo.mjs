// Pages serves docs/ directly. Keep its ESM modules in sync with the compiled library.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

function emit(path, code) {
  if (process.argv.includes('--check')) {
    if (readFileSync(path, 'utf8') !== code) throw new Error(path + ' is stale. Run npm run build:demo.')
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, code)
  }
}

for (const file of readdirSync('src')) {
  if (!/^[^.]+\.ts$/.test(file)) continue
  const module = file.replace(/\.ts$/, '.js')
  const code = readFileSync(join('dist', module), 'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm, '')
  emit(join('docs/lib', module), code.trimEnd() + '\n')
}
