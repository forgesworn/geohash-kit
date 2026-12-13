// Build independent ESM packages from the exact same files shipped by the parent.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
const { version, repository } = JSON.parse(readFileSync('package.json', 'utf8'))
const packages = [
  { name: 'geodesy-kit', main: 'geodesy', modules: ['geodesy', 'geojson'] },
  { name: 'geometry-kit', main: 'geometry', modules: ['geometry', 'geojson', 'planar'] },
  { name: 'geo-conformance' },
]
const target = resolve('artifacts')
mkdirSync(target, { recursive: true })
for (const { name, main, modules } of packages) {
  const dir = mkdtempSync(join(tmpdir(), name + '-'))
  try {
    const exports = main
      ? { '.': { types: './' + main + '.d.ts', default: './' + main + '.js' } }
      : { '.': './conformance/spatial.v1.json', './vectors/*': './vectors/*' }
    const pkg = {
      name: '@forgesworn/' + name,
      version,
      type: 'module',
      license: 'MIT',
      sideEffects: false,
      repository,
      exports,
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
    copyFileSync('LICENSE', join(dir, 'LICENSE'))
    if (!main) {
      for (const folder of ['conformance', 'vectors']) cpSync(folder, join(dir, folder), { recursive: true })
      copyFileSync('conformance/README.md', join(dir, 'README.md'))
    } else {
      for (const mod of modules)
        for (const ext of ['.js', '.d.ts']) {
          const file = mod + ext
          const content = readFileSync('dist/' + file, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm, '')
          writeFileSync(join(dir, file), content)
        }
      writeFileSync(
        join(dir, 'README.md'),
        '# ' +
          pkg.name +
          '\n\nSee [the standalone API](https://github.com/forgesworn/geohash-kit#standalone-libraries). Import from ' +
          pkg.name +
          ' when using this archive.\n',
      )
      const api = await import(pathToFileURL(join(dir, main + '.js')))
      if (main === 'geometry')
        assert.equal(
          api.convexHull([
            [0, 0],
            [1, 0],
            [0, 1],
          ]).length,
          3,
        )
      else assert.equal(api.initialBearing([0, 0], [1, 0]), 90)
    }
    console.log(
      execFileSync('npm', ['pack', '--silent', '--ignore-scripts', '--pack-destination', target], {
        cwd: dir,
        encoding: 'utf8',
      }).trim(),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
