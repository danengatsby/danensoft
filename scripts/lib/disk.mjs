import { statfs } from 'node:fs/promises'

const GB = 1024 ** 3

/**
 * Spațiul liber pe sistemele de fișiere în care scriu baza, copiile și jurnalele.
 * Raportează calea cu cel mai puțin spațiu și eșuează sub oricare dintre praguri:
 * procent liber sau octeți liberi. `bavail` este spațiul disponibil unui proces
 * obișnuit, fără rezerva sistemului de fișiere pentru root.
 */
export async function diskSpace(paths, { minFreeRatio = 0.1, minFreeBytes = 2 * GB, stat = statfs } = {}) {
  if (!paths.length) throw new Error('No paths to check')
  let worst
  for (const path of paths) {
    const info = await stat(path)
    const free = Number(info.bavail) * Number(info.bsize)
    const total = Number(info.blocks) * Number(info.bsize)
    if (!total) throw new Error('Unknown filesystem size for ' + path)
    if (!worst || free / total < worst.free / worst.total) worst = { path, free, total }
  }
  const ratio = worst.free / worst.total
  const detail = `${(worst.free / GB).toFixed(1)} GB free (${Math.round(ratio * 100)}%) on ${worst.path}`
  if (ratio < minFreeRatio || worst.free < minFreeBytes) throw new Error('Low disk space: ' + detail)
  return detail
}
