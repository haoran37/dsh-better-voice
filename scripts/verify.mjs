import { VERSION } from './project-meta.mjs'
import { spawnSync } from 'node:child_process'
import { writeFile, mkdir } from 'node:fs/promises'
if (!process.env.HARNESS_URL || new URL(process.env.HARNESS_URL).port !== '3081') throw new Error('Set HARNESS_URL for the isolated QA profile.')
await mkdir('artifacts', { recursive: true })
const selected = process.argv.slice(2), suites = selected.length ? selected : ['api-smoke', 'center-test', 'shortcut-browser-test', 'browser-test', 'recovery-test', 'animation-test', 'input-layout-test', 'long-recording-test']
const result = { version: VERSION, at: new Date().toISOString(), suites: [] }
for (const name of suites) {
  if (!/^[a-z-]+$/.test(name)) throw new Error('Invalid suite name')
  console.log('\nVerifying ' + name)
  const start = Date.now(), child = spawnSync(process.execPath, ['scripts/' + name + '.mjs'], { env: process.env, stdio: 'inherit' })
  result.suites.push({ name, ok: child.status === 0, elapsedMs: Date.now() - start })
  await writeFile('artifacts/verification-suites.json', JSON.stringify(result, null, 2))
  if (child.status !== 0) { process.exitCode = child.status ?? 1; break }
}
