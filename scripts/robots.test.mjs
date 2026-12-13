// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { languages, localizedPagePath, pageDefinitions } from '../src/lib/routes'

it('permite toate paginile publice, inclusiv /contact/, păstrând excluderile pentru cont și administrare', () => {
  const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8')
  // Fișierul folosește un singur grup de reguli de tip prefix. Câștigă cel mai lung.
  const rules = [...robots.matchAll(/^(Allow|Disallow): (\S+)/gm)].sort((a, b) => b[2].length - a[2].length)
  const allowed = path => rules.find(rule => path.startsWith(rule[2]))?.[1] !== 'Disallow'
  for (const language of languages) {
    for (const page of pageDefinitions) {
      const path = localizedPagePath(page, language)
      expect(allowed(path), path).toBe(true)
    }
  }
  for (const path of ['/cont', '/cont?lang=en', '/cont/autentificare', '/admin', '/admin/export.csv']) {
    expect(allowed(path), path).toBe(false)
  }
})
