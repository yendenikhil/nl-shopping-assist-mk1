import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

describe('compose.yaml, the file strangers use', () => {
  const compose = read('compose.yaml')
  const code = compose.replace(/^\s*#.*$/gm, '')

  it('runs the published major-version image and never builds', () => {
    expect(code).toContain('image: ghcr.io/yendenikhil/shopping-assist-nl:1\n')
    expect(code).not.toMatch(/^\s*build:/m)
  })

  it('has one service and one volume, with the optional port settings', () => {
    expect(code.match(/^ {2}[a-z]+:[ \t]*$/gm)).toEqual(['  app:', '  data:'])
    expect(code).toContain('${BIND_ADDRESS:-0.0.0.0}:${HOST_PORT:-3000}:3000')
  })
})

describe('release workflow', () => {
  it('publishes only on version tags, never on pushes to main', () => {
    expect(existsSync(resolve(root, '.github/workflows/release.yml'))).toBe(true)
    const wf = read('.github/workflows/release.yml')
    expect(wf).toMatch(/tags:\s*\n\s*- 'v\*\.\*\.\*'/)
    expect(wf).not.toMatch(/branches:/)
  })

  it('builds each architecture on its own native runner, running the tests in the build', () => {
    const wf = read('.github/workflows/release.yml')
    expect(wf).toContain('ubuntu-24.04-arm')
    expect(wf).toContain('ubuntu-latest')
    expect(wf).toMatch(/target:\s*check/)
  })

  it('tags X.Y.Z, X.Y, X and latest for releases, the exact tag for candidates, and marks candidates pre-release', () => {
    const wf = read('.github/workflows/release.yml')
    expect(wf).toContain('ghcr.io/yendenikhil/shopping-assist-nl')
    expect(wf).toMatch(/type=semver,pattern=\{\{version\}\}/)
    expect(wf).toMatch(/type=semver,pattern=\{\{major\}\}\.\{\{minor\}\}/)
    expect(wf).toMatch(/type=semver,pattern=\{\{major\}\}(?!\.)/)
    expect(wf).toContain('latest')
    expect(wf).toContain('--prerelease')
    expect(wf).toContain('--generate-notes')
  })
})
