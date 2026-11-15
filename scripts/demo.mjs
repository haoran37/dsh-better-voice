import { mkdir, readFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve, delimiter } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const qa = process.argv.includes('--qa'), showcase = process.argv.includes('--showcase'), dataRoot = showcase ? '.demo/showcase' : qa ? '.demo/qa' : '.demo'
const env = { ...process.env, DSH_HOME: resolve(`${dataRoot}/home`), DSH_AGENTS_HOME: resolve(`${dataRoot}/agents`), PATH: `${resolve('node_modules/.bin')}${delimiter}${process.env.PATH}` }
await mkdir(env.DSH_HOME, { recursive: true })
const bin = resolve('node_modules/@deepseek-ai/dsh/lib/bin.js')
const run = (args, quiet = false) => {
  const r = spawnSync(process.execPath, [bin, ...args], { env, stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
try { await readFile(resolve(env.DSH_HOME, 'profiles/better-voice/package.json')) }
catch { run(['--profile', 'better-voice', '--from-default-profile', 'web', '--dump-config'], true) }
if (process.argv.includes('--setup')) {
  const tarball = process.argv.find(arg => arg.endsWith('.tgz'))
  let source = root
  if (tarball) {
    const hash = createHash('sha256').update(await readFile(tarball)).digest('hex').slice(0, 12)
    await mkdir('.demo/packages', { recursive: true })
    source = resolve(`.demo/packages/better-voice-${hash}.tgz`)
    await copyFile(resolve(tarball), source)
  }
  run(['plugin', '--profile', 'better-voice', 'add', source])
  process.exit(0)
}
const child = spawn(process.execPath, [bin, '--profile', 'better-voice', '--port', showcase ? '3082' : qa ? '3081' : '3080', '--host', '127.0.0.1', '--no-open'], { env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', code => process.exit(code ?? 0))
