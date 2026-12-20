import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? markdownFiles(path) : path.endsWith('.md') ? [path] : []
  })
}

function brokenLinks(file: string): string[] {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '')
  const broken: string[] = []
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1]!
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) continue
    const path = target.split('#')[0]!
    if (path === '') continue
    if (!existsSync(resolve(dirname(file), decodeURI(path)))) broken.push(target)
  }
  return broken
}

describe('relative links in the README and docs', () => {
  const files = [join(root, 'README.md'), ...markdownFiles(join(root, 'docs'))]
  it('finds the guide that holds the code description', () => {
    expect(existsSync(join(root, 'docs/dev/how-it-works.md'))).toBe(true)
  })
  for (const file of files) {
    it(`all resolve in ${file.slice(root.length + 1)}`, () => {
      expect(brokenLinks(file)).toEqual([])
    })
  }
})
