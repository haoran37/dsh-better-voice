import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { WorkspaceAnalyzer, FaceModelEmitter, writePackageArtifacts } from '@deepseek-ai/dsh-typert-generator'
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
for (const name of ['lib', '.codegen']) {
  const generated = resolve(root, name)
  if (dirname(generated) !== resolve(root)) throw new Error('Generated output must remain inside this project')
  await rm(generated, { recursive: true, force: true })
}
// Stage this package for the official workspace analyzer. No sibling checkout
// or handwritten wire metadata is required by this standalone build.
const staging = resolve('.codegen'), pkg = join(staging, 'packages/better-voice')
await mkdir(pkg, { recursive: true }); await mkdir('lib', { recursive: true })
await mkdir('lib/third-party', { recursive: true })
await cp('node_modules/@deepseek-ai/dsh-typert-protocol/LICENSE', 'lib/third-party/deepseek-harness.LICENSE')
await cp('src/host', join(pkg, 'src/host'), { recursive: true }); await cp('src/shared.ts', join(pkg, 'src/shared.ts'))
await cp('src/prompt.ts', join(pkg, 'src/prompt.ts'))
await cp('src/prompt-library.ts', join(pkg, 'src/prompt-library.ts'))
const exports = { '.': manifest.exports['.'], './types': manifest.exports['./types'], './typert': manifest.exports['./typert'], './remote': manifest.exports['./remote'] }
await writeFile(join(pkg, 'package.json'), JSON.stringify({ ...manifest, exports }))
const protocol = join(staging, 'packages/protocol')
await mkdir(protocol, { recursive: true })
await cp('node_modules/@deepseek-ai/dsh-typert-protocol/src', join(protocol, 'src'), { recursive: true })
await cp('node_modules/@deepseek-ai/dsh-typert-protocol/package.json', join(protocol, 'package.json'))
const options = { target: 'ES2023', lib: ['ES2023', 'DOM'], types: ['node'], module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true,
  paths: { '@deepseek-ai/dsh-typert-protocol': [join(protocol, 'src/index.ts')], '@deepseek-ai/dsh-typert-protocol/*': [join(protocol, 'src/*.ts')] } }
await writeFile(join(pkg, 'tsconfig.json'), JSON.stringify({ compilerOptions: options, include: ['src'] }))
await writeFile(join(protocol, 'tsconfig.json'), JSON.stringify({ compilerOptions: options, include: ['src'] }))
await writeFile(join(staging, 'tsconfig.host.json'), JSON.stringify({ files: [], references: [{ path: './packages/better-voice' }, { path: './packages/protocol' }], compilerOptions: options }))
const model = new WorkspaceAnalyzer({ root: staging, packages: [manifest.name], faces: ['host'] }).analyze()
const artifacts = model.faces.map(face => ({ ...new FaceModelEmitter(face).emit(manifest.name), packageRoot: 'packages/better-voice' }))
if (!artifacts.length || !artifacts[0].remote) throw new Error('Official Typert generator produced no Remote contribution')
writePackageArtifacts(root, artifacts)
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--emitDeclarationOnly'], { stdio: 'inherit' })
await build({ entryPoints: ['src/host/index.ts'], bundle: true, format: 'esm', platform: 'node', target: 'node22', outfile: 'lib/index.js', packages: 'external', sourcemap: true })
await build({ entryPoints: ['src/shared.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: 'lib/shared.js' })
await build({ entryPoints: ['src/client/index.tsx'], bundle: true, format: 'cjs', platform: 'browser', target: 'es2022', outfile: 'lib/client.js', loader: { '.css': 'text' }, external: ['react', 'react/jsx-runtime', 'zod'], minify: true,
  banner: { js: `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory:require=>{var module={exports:{}};var exports=module.exports;` }, footer: { js: 'return module.exports}});' } })
console.log('Built Host, generated typed Remote and Harness client factory.')
