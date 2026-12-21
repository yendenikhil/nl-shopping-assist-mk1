import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

describe('the compose.yaml shown in the README', () => {
  it('is the root compose.yaml, byte for byte', () => {
    const blocks = [...read('README.md').matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1])
    expect(blocks).toContain(read('compose.yaml'))
  })

  it('is attached to every GitHub Release, so the quick start can download it', () => {
    expect(read('.github/workflows/release.yml')).toMatch(/gh release create .*compose\.yaml/)
  })
})

describe('the user guides', () => {
  const guides = ['install.md', 'reach-it.md', 'troubleshooting.md', 'update-and-restore.md', 'using.md']

  it('exist, and the README links each of them', () => {
    for (const guide of guides) {
      expect(existsSync(resolve(root, 'docs/guide', guide)), guide).toBe(true)
      expect(read('README.md'), guide).toContain(`docs/guide/${guide}`)
    }
  })

  const terms = [...read('GLOSSARY.md').matchAll(/^\*\*(.+?)\*\*:$/gm)].map((m) => m[1]!)
  for (const guide of guides) {
    it(`${guide} links each glossary term at its first use`, () => {
      const text = read(`docs/guide/${guide}`)
        .replace(/```[\s\S]*?```/g, '')
        .split('\n')
        .filter((line) => !line.startsWith('#'))
        .join('\n')
      const unlinked: string[] = []
      for (const term of terms) {
        const first = new RegExp(`(?<![\\w\`-])${term}s?(?![\\w\`-])`).exec(text)
        if (!first) continue
        const before = text.slice(0, first.index)
        const insideLink = before.lastIndexOf('[') > before.lastIndexOf(']') && text.slice(first.index).match(/^[^\]]*\]\([^)]*GLOSSARY\.md\)/)
        if (!insideLink) unlinked.push(term)
      }
      expect(unlinked).toEqual([])
    })
  }

  it('has no other guide left out of the test', () => {
    expect(readdirSync(resolve(root, 'docs/guide')).sort()).toEqual([...guides].sort())
  })
})
