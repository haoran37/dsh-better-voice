import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifest, VERSION } from './project-meta.mjs'

export function releaseInfo(tag, version) {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(tag ?? '')
  if (!match || tag !== 'v' + version || match[4]?.split('.').some(part => /^\d+$/.test(part) && part.length > 1 && part[0] === '0')) throw new Error('Tag must be v' + version + ' and use a valid release version.')
  return { tag, version, prerelease: Boolean(match[4]), distTag: match[4] ? 'next' : 'latest' }
}
export function assertMainCommit(cwd = process.cwd(), mainRef = 'origin/main') {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', 'HEAD', mainRef], { cwd, stdio: 'pipe' })
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()
  } catch { throw new Error('Release commit must belong to ' + mainRef + '.') }
}
export function publishedState(status, metadata, integrity) {
  if (status === 404) return false
  if (status !== 200) throw new Error('npm registry lookup failed with HTTP ' + status + '; publishing was not attempted.')
  if (metadata?.dist?.integrity !== integrity) throw new Error('This npm version already exists with different bytes. Bump the version instead of replacing it.')
  return true
}
async function outputs(values) {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, Object.entries(values).map(([key, value]) => key + '=' + value).join('\n') + '\n')
}
const packageFile = () => `release/${manifest.name}-${VERSION}.tgz`
const sourceFile = () => `release/${manifest.name}-${VERSION}-source.zip`
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function run(command, args) {
  if (command === 'verify-tag') {
    if (process.env.GITHUB_REF_TYPE && process.env.GITHUB_REF_TYPE !== 'tag') throw new Error('Only a tag push can publish.')
    const info = releaseInfo(args[0] ?? process.env.RELEASE_TAG, VERSION)
    const repository = manifest.repository.url.replace(/^git\+https:\/\/github.com\//, '').replace(/\.git$/, '')
    if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_REPOSITORY !== repository) throw new Error('package.json repository does not match the workflow repository.')
    const commit = assertMainCommit(process.cwd(), args[1] ?? 'origin/main')
    await outputs({ version: VERSION, tag: info.tag, dist_tag: info.distTag, prerelease: info.prerelease, commit, package_file: packageFile() })
    console.log('Verified ' + info.tag + ' on main (' + commit.slice(0, 12) + ').')
  } else if (command === 'assets') {
    await mkdir('release', { recursive: true })
    const lines = []
    for (const file of [packageFile(), sourceFile()]) lines.push(sha256(await readFile(file)) + '  ' + file.slice('release/'.length))
    await writeFile('release/SHA256SUMS.txt', lines.join('\n') + '\n')
    await copyFile('docs/release-notes.md', 'release/RELEASE_NOTES.md')
    console.log('Prepared release notes and SHA256SUMS.txt.')
  } else if (command === 'verify-assets') {
    const expected = new Map((await readFile('release/SHA256SUMS.txt', 'utf8')).trim().split(/\r?\n/).map(line => {
      const match = /^([a-f0-9]{64})  ([a-z0-9][a-z0-9.-]+)$/.exec(line)
      if (!match) throw new Error('Invalid checksum entry')
      return [match[2], match[1]]
    }))
    if (expected.size !== 2) throw new Error('Expected exactly two release archives.')
    for (const file of [packageFile(), sourceFile()]) if (expected.get(file.slice('release/'.length)) !== sha256(await readFile(file))) throw new Error('Checksum mismatch: ' + file)
    console.log('Both release archive checksums match.')
  } else if (command === 'npm-status') {
    const info = releaseInfo(process.env.RELEASE_TAG, VERSION)
    const integrity = 'sha512-' + createHash('sha512').update(await readFile(packageFile())).digest('base64')
    const response = await fetch('https://registry.npmjs.org/' + encodeURIComponent(manifest.name) + '/' + encodeURIComponent(VERSION), { signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' } })
    const metadata = response.status === 200 ? await response.json() : null
    if (response.status !== 200) await response.body?.cancel()
    const exists = publishedState(response.status, metadata, integrity)
    await outputs({ exists, dist_tag: info.distTag })
    console.log(exists ? 'Identical npm version already published; the publish step can be skipped.' : 'npm version is not published yet.')
  } else { throw new Error('Use verify-tag, assets, verify-assets or npm-status.') }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run(process.argv[2], process.argv.slice(3))
