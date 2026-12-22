import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join, dirname, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import semver from 'semver'
import { manifest } from '../scripts/project-meta.mjs'
import { releaseInfo, assertMainCommit, publishedState } from '../scripts/release.mjs'

describe('tag-driven package publishing', () => {
  it('routes a matching stable tag to latest', () => expect(releaseInfo('v1.0.0', '1.0.0')).toEqual({ tag: 'v1.0.0', version: '1.0.0', distTag: 'latest', prerelease: false }))
  it('keeps prereleases out of latest', () => expect(releaseInfo('v1.1.0-rc.1', '1.1.0-rc.1')).toMatchObject({ distTag: 'next', prerelease: true }))
  it.each(['main', 'v1.0.1', 'v01.0.0', 'v1.0.0;echo secret'])('rejects invalid or mismatched release tag %s', tag => expect(() => releaseInfo(tag, '1.0.0')).toThrow())
  it('rejects numeric prerelease identifiers with leading zeroes', () => expect(() => releaseInfo('v1.0.0-rc.01', '1.0.0-rc.01')).toThrow())
  it('allows only a registry 404 to mean not published', () => {
    expect(publishedState(404, null, 'sha512-local')).toBe(false)
    expect(() => publishedState(503, null, 'sha512-local')).toThrow(/503/)
    expect(() => publishedState(401, null, 'sha512-local')).toThrow(/401/)
  })
  it('permits a rerun only when published bytes match', () => {
    expect(publishedState(200, { dist: { integrity: 'sha512-same' } }, 'sha512-same')).toBe(true)
    expect(() => publishedState(200, { dist: { integrity: 'sha512-other' } }, 'sha512-same')).toThrow(/different bytes/)
  })
})

describe('published Harness compatibility', () => {
  const sdkPeers = Object.entries(manifest.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))

  // DSH includes prereleases in its range checks. npm also requires an explicit prerelease for each tuple in a peer range.
  it.each(['0.2.2-rc.3', '0.2.2-rc.5', '0.2.3-alpha.4', '0.3.0-rc.1', '0.3.0-rc.4', '0.3.0-rc.5'])('admits DSH %s through both the host and npm', version => {
    expect(semver.satisfies(version, manifest.engines.dsh, { includePrerelease: true })).toBe(true)
    for (const [name, range] of sdkPeers) {
      expect(semver.satisfies(version, range), `${name} must accept ${version}`).toBe(true)
    }
  })

  it.each(['0.2.2-rc.2', '0.3.0-alpha.1', '0.4.0-rc.1'])('keeps DSH %s outside the supported release lines', version => {
    expect(semver.satisfies(version, manifest.engines.dsh, { includePrerelease: true })).toBe(false)
  })
})

describe('release ancestry', () => {
  let directory
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.no-hooks', ...args], { cwd: directory, encoding: 'utf8', stdio: 'pipe' })
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'better-voice-release-'))
    git('init', '-b', 'main'); git('config', 'user.name', 'Release Test'); git('config', 'user.email', 'release-test@example.invalid')
    git('commit', '--allow-empty', '-m', 'main'); git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  })
  afterAll(() => {
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('better-voice-release-')) throw new Error('Unexpected fixture cleanup target')
    rmSync(directory, { recursive: true, force: true })
  })
  it('accepts a main commit but rejects an unmerged feature commit', () => {
    expect(assertMainCommit(directory)).toMatch(/^[a-f0-9]{40}$/)
    git('checkout', '-b', 'feature'); git('commit', '--allow-empty', '-m', 'unmerged')
    expect(() => assertMainCommit(directory)).toThrow(/origin\/main/)
  })
})
