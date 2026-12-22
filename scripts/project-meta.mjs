import { readFileSync } from 'node:fs'
export const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const VERSION = manifest.version
export const HARNESS_BUILD_VERSION = manifest.devDependencies['@deepseek-ai/dsh']
