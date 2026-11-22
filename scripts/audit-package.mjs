import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { manifest, VERSION } from './project-meta.mjs'

export const privatePath = /(?:^|\/)(?:\.demo|node_modules|\.codegen|\.git|\.reference|artifacts|release)(?:\/|$)|(?:^|\/)\.env(?:\.|$)/
export function assertPublic(name, bytes) {
  if (name.startsWith('/') || name.includes('..') || name.includes('\\') || privatePath.test(name)) throw new Error('Private or unsafe archive entry: ' + name)
  if (/\.(?:[cm]?[jt]sx?|json|ya?ml|md|txt|ps1|svg|map)$|(?:^|\/)(?:LICENSE|NOTICE)$/.test(name)) {
    const text = bytes.toString('utf8')
    if (/sk-[A-Za-z0-9_-]{20,}/.test(text) || /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) throw new Error('Credential pattern in ' + name)
    if (/(?:npm_|gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/.test(text)) throw new Error('Publishing credential pattern in ' + name)
    if (/(?:https?:\/\/[^\s"'<>]*[?&]token=)[A-Za-z0-9_-]{16,}/.test(text)) throw new Error('Local authenticated URL in ' + name)
  }
}
export function tarEntries(data) {
  const tar = gunzipSync(data), files = new Map()
  for (let position = 0; position + 512 <= tar.length;) {
    const header = tar.subarray(position, position + 512), name = header.subarray(0, 100).toString().replace(/\0.*$/s, '')
    if (!name) break
    const size = parseInt(header.subarray(124, 136).toString().replace(/\0/g, '').trim(), 8) || 0
    const prefix = header.subarray(345, 500).toString().replace(/\0.*$/s, '')
    const path = prefix ? prefix + '/' + name : name
    if (header[156] !== 48 && header[156] !== 0) throw new Error('Unexpected tar entry type: ' + path)
    if (position + 512 + size > tar.length) throw new Error('Truncated tar entry: ' + path)
    const bytes = tar.subarray(position + 512, position + 512 + size)
    assertPublic(path, bytes); files.set(path, bytes)
    position += 512 + Math.ceil(size / 512) * 512
  }
  return files
}
export async function auditPackage(file = `release/${manifest.name}-${VERSION}.tgz`) {
  const data = await readFile(file), files = tarEntries(data)
  for (const name of ['lib/index.js', 'lib/client.js', 'lib/typert.host.js', 'lib/typert.host.d.ts', 'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/third-party/deepseek-harness.LICENSE', 'cordis.patch.yml', 'icon.svg', 'icon.ico', 'locale/zh.json', 'locale/en.json', 'docs/DETAIL.zh.md', 'docs/DETAIL.en.md', 'LICENSE', 'NOTICE']) {
    if (!files.has('package/' + name)) throw new Error('Missing ' + name)
  }
  const packed = JSON.parse(files.get('package/package.json').toString())
  if (packed.name !== manifest.name || packed.version !== VERSION || packed.engines?.dsh !== manifest.engines.dsh || packed.engines?.node !== manifest.engines.node) throw new Error('Package metadata mismatch')
  if (packed.license !== 'Apache-2.0' || !files.get('package/LICENSE').toString().includes('Version 2.0, January 2004')) throw new Error('Apache 2.0 license is required')
  if (!packed.dsh?.bundle?.patch || !packed.keywords?.includes('dsh-plugin')) throw new Error('Missing Harness plugin metadata')
  const description = JSON.parse(files.get('package/locale/zh.json').toString()).meta.description
  if (!description.includes('原生语音识别') || !description.includes('即插即用')) throw new Error('Missing release introduction')
  const result = { version: VERSION, file, files: files.size, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), noCredentials: true, requiredFilesPresent: true }
  await mkdir('artifacts', { recursive: true }); await writeFile('artifacts/package-audit.json', JSON.stringify(result, null, 2))
  return result
}
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/audit-package.mjs')) console.log(JSON.stringify(await auditPackage(process.argv[2]), null, 2))
