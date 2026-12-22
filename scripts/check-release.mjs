import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { resolve, dirname, relative } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import semver from 'semver'
import { HARNESS_BUILD_VERSION, manifest, VERSION } from './project-meta.mjs'
import { auditPackage, assertPublic } from './audit-package.mjs'

const root = resolve('.'), checks = []
const repository = manifest.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '')
const rawBase = repository?.replace('https://github.com/', 'https://raw.githubusercontent.com/') + '/main/'
const blobBase = repository + '/blob/main/'
function check(name, condition) { if (!condition) throw new Error(name); checks.push(name) }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? walk(resolve(dir, entry.name)) : [resolve(dir, entry.name)]))).flat()
}
const documents = ['README.md', 'README.en.md', 'CHANGELOG.md', ...(await walk('docs')), ...(await walk('media')).filter(f => f.endsWith('.md'))]
let links = 0
for (const file of documents) {
  const contents = await readFile(file, 'utf8')
  const targets = [...contents.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), ...contents.matchAll(/(?:src|srcset|href)="([^"]+)"/g)].map(m => m[1])
  for (let target of targets) {
    if (repository && target.startsWith(rawBase)) target = target.slice(rawBase.length)
    else if (repository && target.startsWith(blobBase)) target = target.slice(blobBase.length)
    else if (/^(?:https?:|data:|mailto:|#)/.test(target)) continue
    const path = resolve(dirname(resolve(file)), decodeURIComponent(target.split('#')[0]))
    check('Document target is inside project: ' + target, relative(root, path) !== '..' && !relative(root, path).startsWith('..' + (process.platform === 'win32' ? '\\' : '/')))
    if (!(await stat(path)).isFile()) throw new Error('Broken link in ' + file + ': ' + target)
    links++
  }
}
check('Current package name and version', manifest.name === 'dsh-better-voice' && /^\d+\.\d+\.\d+$/.test(VERSION))
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'))
check('Lockfile version and runtime requirements match', lock.version === VERSION && lock.packages[''].version === VERSION && lock.packages[''].engines.dsh === manifest.engines.dsh && lock.packages[''].engines.node === manifest.engines.node)
const isHarnessSdk = ([name]) => /^@deepseek-ai\/dsh(?:-|$)/.test(name)
const buildSdk = Object.entries(manifest.devDependencies).filter(isHarnessSdk)
const runtimeSdk = Object.entries(manifest.peerDependencies).filter(isHarnessSdk)
check('Build SDK packages are pinned and locked together', semver.valid(HARNESS_BUILD_VERSION) && buildSdk.every(([name, version]) =>
  version === HARNESS_BUILD_VERSION && lock.packages[`node_modules/${name}`]?.version === version))
check('The published host range includes the build SDK', semver.satisfies(HARNESS_BUILD_VERSION, manifest.engines.dsh))
check('Runtime SDK peers use the published host range', runtimeSdk.every(([name, range]) =>
  range === manifest.engines.dsh && lock.packages[''].peerDependencies[name] === range))
check('Apache license and plugin discovery metadata', manifest.license === 'Apache-2.0' && lock.packages[''].license === 'Apache-2.0' && manifest.dsh?.bundle?.patch === './cordis.patch.yml' && manifest.keywords.includes('dsh-plugin'))
const ico = await readFile('icon.ico')
check('ICO contains seven resolutions', ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1 && ico.readUInt16LE(4) === 7)
for (const file of ['social-preview.png', 'recording-dark.png', 'result-dark.png', 'result-light.png', 'insights.png', 'history.png', 'preferences.png', 'dictionary.png', 'install-entry.png', 'install-package.png', 'install-open.png']) {
  const image = await readFile('media/' + file)
  check('PNG is valid: ' + file, image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && image.readUInt32BE(16) >= 600)
}
const mp4 = await readFile('media/dictation.mp4'), gif = await readFile('media/dictation.gif')
check('Public MP4 and GIF exist', mp4.subarray(4, 8).toString() === 'ftyp' && gif.subarray(0, 6).toString() === 'GIF89a')
const packed = await auditPackage(), prefix = manifest.name + '-' + VERSION
const source = await readFile('release/' + prefix + '-source.zip'), entries = new Map()
let position = 0
while (position + 30 <= source.length && source.readUInt32LE(position) === 0x04034b50) {
  const flags = source.readUInt16LE(position + 6), method = source.readUInt16LE(position + 8)
  const compressed = source.readUInt32LE(position + 18), length = source.readUInt16LE(position + 26), extra = source.readUInt16LE(position + 28)
  if (flags & 9) throw new Error('Unsupported encrypted or streaming ZIP')
  const name = source.subarray(position + 30, position + 30 + length).toString('utf8')
  if (!name.startsWith(prefix + '/')) throw new Error('Unexpected ZIP root')
  const path = name.slice(prefix.length + 1), start = position + 30 + length + extra, bytes = source.subarray(start, start + compressed)
  const content = method === 8 ? inflateRawSync(bytes) : method === 0 ? bytes : null
  if (!content) throw new Error('Unsupported ZIP compression')
  assertPublic(path, content); entries.set(path, content)
  position = start + compressed
}
check('ZIP has a central directory', source.readUInt32LE(position) === 0x02014b50)
for (const file of ['package.json', 'package-lock.json', 'README.md', 'README.en.md', 'CHANGELOG.md', 'NOTICE', 'src/host/index.ts', 'scripts/build.mjs', 'scripts/prepare-release.ps1', 'scripts/check-release.mjs', '.github/workflows/ci.yml', '.github/workflows/release.yml', 'tests/fixtures/long-request.txt', 'media/dictation.mp4', 'media/dictation.gif', 'icon.ico']) check('Source includes ' + file, entries.has(file))
const allowedRoots = new Set(['src', 'scripts', 'tests', 'docs', 'locale', 'media', '.github'])
const expected = ['package.json', 'package-lock.json', 'tsconfig.json', 'README.md', 'README.en.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE', 'icon.svg', 'icon.ico', 'cordis.patch.yml', '.gitignore', '.gitattributes']
for (const dir of allowedRoots) expected.push(...(await walk(dir)).map(file => relative(root, file).replaceAll('\\', '/')))
check('Source file set matches whitelist', expected.length === entries.size && expected.every(file => entries.has(file)))
for (const file of expected) check('Source is current: ' + file, sha(entries.get(file)) === sha(await readFile(file)))
const checksums = await readFile('release/SHA256SUMS.txt', 'utf8')
check('Checksums match both archives', checksums.includes(packed.sha256 + '  ' + prefix + '.tgz') && checksums.includes(sha(source) + '  ' + prefix + '-source.zip'))
check('Release notes match', (await readFile('release/RELEASE_NOTES.md', 'utf8')) === (await readFile('docs/release-notes.md', 'utf8')))
check('Release directory only contains current deliverables', (await readdir('release')).sort().join('|') === [prefix + '.tgz', prefix + '-source.zip', 'SHA256SUMS.txt', 'RELEASE_NOTES.md'].sort().join('|'))
if (process.argv.includes('--qa')) {
  const unit = JSON.parse(await readFile('artifacts/unit-tests.json', 'utf8'))
  const api = JSON.parse(await readFile('artifacts/api-smoke.json', 'utf8'))
  const suites = JSON.parse(await readFile('artifacts/verification-suites.json', 'utf8'))
  const capture = JSON.parse(await readFile('artifacts/showcase/capture.json', 'utf8'))
  const demo = JSON.parse(await readFile('artifacts/demo-smoke.json', 'utf8'))
  check('Unit tests passed', unit.success && unit.numFailedTests === 0)
  check('Real API verification passed', api.version === VERSION && api.results.length === 19 && api.results.every(row => row.ok))
  const browserNames = ['center-test', 'shortcut-browser-test', 'browser-test', 'recovery-test', 'animation-test', 'input-layout-test', 'long-recording-test']
  check('Seven browser regressions passed', suites.version === VERSION && suites.suites.every(row => row.ok) && browserNames.every(name => suites.suites.some(row => row.name === name)))
  check('Real media and installed tarball passed', capture.ok && capture.realAsr && capture.realOptimization && demo.ok && demo.version === VERSION)
}
await mkdir('artifacts', { recursive: true })
const result = { version: VERSION, at: new Date().toISOString(), ok: true, checks: checks.length, documentLinks: links, package: packed, source: { entries: entries.size, bytes: source.length, sha256: sha(source) }, qa: process.argv.includes('--qa') }
await writeFile('artifacts/release-check.json', JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
