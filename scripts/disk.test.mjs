// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { diskSpace } from './lib/disk.mjs'

const GB = 1024 ** 3
const fs = (freeGb, totalGb) => ({ bsize: 4096, blocks: (totalGb * GB) / 4096, bavail: (freeGb * GB) / 4096 })
const fake = (table) => async (path) => {
  if (!(path in table)) throw new Error('ENOENT ' + path)
  return table[path]
}

describe('diskSpace', () => {
  it('raportează spațiul liber când pragurile sunt respectate', async () => {
    await expect(diskSpace(['/'], { stat: fake({ '/': fs(46, 77) }) }))
      .resolves.toBe('46.0 GB free (60%) on /')
  })

  it('raportează calea cu cel mai puțin spațiu', async () => {
    const stat = fake({ '/': fs(40, 80), '/var/backups/danen': fs(20, 80) })
    await expect(diskSpace(['/', '/var/backups/danen'], { stat }))
      .resolves.toBe('20.0 GB free (25%) on /var/backups/danen')
  })

  it('eșuează sub procentul minim', async () => {
    await expect(diskSpace(['/'], { stat: fake({ '/': fs(7, 77) }) }))
      .rejects.toThrow('Low disk space: 7.0 GB free (9%) on /')
  })

  it('eșuează sub minimul absolut chiar dacă procentul este mare', async () => {
    await expect(diskSpace(['/'], { stat: fake({ '/': fs(1.5, 10) }) }))
      .rejects.toThrow('Low disk space: 1.5 GB free (15%)')
  })

  it('eșuează când o cale nu poate fi verificată', async () => {
    await expect(diskSpace(['/', '/lipsa'], { stat: fake({ '/': fs(46, 77) }) })).rejects.toThrow('ENOENT')
    await expect(diskSpace([], { stat: fake({}) })).rejects.toThrow('No paths')
  })

  it('citește sistemul de fișiere real', async () => {
    await expect(diskSpace(['/'], { minFreeRatio: 0, minFreeBytes: 0 })).resolves.toMatch(/^\d+\.\d GB free \(\d+%\) on \/$/)
  })
})
