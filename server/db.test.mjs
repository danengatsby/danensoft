// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let db
let sessions
let tokenDigest

beforeAll(async () => {
  // Niciun test nu trebuie să deschidă baza de producție.
  vi.stubEnv('DANEN_DB', ':memory:')
  ;({ db, sessions, tokenDigest } = await import('./db.mjs'))
})

beforeEach(() => {
  db.exec('DELETE FROM sessions')
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => vi.useRealTimers())

afterAll(() => {
  db?.close()
  vi.unstubAllEnvs()
})

function seedSessions(now) {
  const insert = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)')
  for (const [token, offset] of [
    ['previous-day', -86_400_000],
    ['previous-minute', -60_000],
    ['previous-millisecond', -1],
    ['exact-expiry', 0],
    ['next-millisecond', 1],
    ['next-minute', 60_000],
  ]) {
    insert.run(
      tokenDigest(token), 'user', null,
      new Date(now.getTime() - 86_400_000).toISOString(),
      new Date(now.getTime() + offset).toISOString(),
    )
  }
}

describe.each(['2030-06-15T12:00:00.123Z', '2030-06-16T00:00:00.000Z'])(
  'expirarea sesiunilor la %s',
  (timestamp) => {
    beforeEach(() => {
      const now = new Date(timestamp)
      vi.setSystemTime(now)
      seedSessions(now)
    })

    it('respinge sesiunile expirate inclusiv la limita exactă și păstrează sesiunile valide', () => {
      for (const token of ['previous-day', 'previous-minute', 'previous-millisecond', 'exact-expiry']) {
        expect(sessions.get(token), token).toBeUndefined()
      }
      for (const token of ['next-millisecond', 'next-minute']) {
        expect(sessions.get(token), token).toMatchObject({ kind: 'user' })
      }
    })

    it('curăță numai sesiunile expirate, folosind aceeași limită ca autentificarea', () => {
      sessions.prune()
      expect(db.prepare('SELECT token FROM sessions ORDER BY token').all().map(row => row.token))
        .toEqual(['next-millisecond', 'next-minute'].map(tokenDigest).sort())
    })
  },
)

it.each([12, 720])('respectă durata de %i ore a unei sesiuni create', (hours) => {
  const now = new Date('2030-06-15T12:00:00.123Z')
  vi.setSystemTime(now)
  sessions.create('new-session', { kind: 'user', hours })
  vi.setSystemTime(new Date(now.getTime() + hours * 3_600_000 - 1))
  expect(sessions.get('new-session')).toBeDefined()
  vi.setSystemTime(new Date(now.getTime() + hours * 3_600_000))
  expect(sessions.get('new-session')).toBeUndefined()
  sessions.prune()
  expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n).toBe(0)
})

it('respinge tokenurile lipsă sau necunoscute', () => {
  expect(sessions.get(undefined)).toBeUndefined()
  expect(sessions.get('')).toBeUndefined()
  expect(sessions.get('unknown')).toBeUndefined()
})

it('păstrează în bază doar hash-ul tokenului, iar hash-ul nu poate fi folosit drept cookie', () => {
  vi.setSystemTime(new Date('2030-06-15T12:00:00.000Z'))
  const token = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5'
  sessions.create(token, { kind: 'user', hours: 1 })
  const stored = db.prepare('SELECT token FROM sessions').all().map((row) => row.token)
  expect(stored).toEqual([tokenDigest(token)])
  expect(stored[0]).toMatch(/^[0-9a-f]{64}$/)
  expect(sessions.get(token)).toMatchObject({ kind: 'user' })
  // Cine a citit baza (de exemplu dintr-un backup) are doar hash-ul.
  expect(sessions.get(stored[0])).toBeUndefined()
  sessions.destroy(token)
  expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n).toBe(0)
})

it('șterge la pornire sesiunile vechi, cu tokenul în clar, și le păstrează pe cele ca hash', async () => {
  vi.useRealTimers()
  const directory = await mkdtemp(join(tmpdir(), 'danen-sessions-test-'))
  const path = join(directory, 'messages.db')
  const legacyToken = 'cHJpbWEtc2VzaXVuZS1pbi1jbGFyLWRpbi12ZXJzaXVuZWE'
  const future = new Date(Date.now() + 3_600_000).toISOString()
  const seed = new DatabaseSync(path)
  seed.exec(`CREATE TABLE sessions (token TEXT PRIMARY KEY, kind TEXT NOT NULL,
    user_id INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`)
  const insert = seed.prepare('INSERT INTO sessions VALUES (?, ?, NULL, ?, ?)')
  insert.run(legacyToken, 'user', future, future)
  insert.run(tokenDigest('sesiune-noua'), 'user', future, future)
  insert.run('A'.repeat(64), 'user', future, future) // 64 de caractere, dar nu hex mic
  seed.close()

  vi.resetModules()
  vi.stubEnv('DANEN_DB', path)
  const fresh = await import('./db.mjs')
  try {
    expect(fresh.db.prepare('SELECT token FROM sessions').all().map((row) => row.token))
      .toEqual([tokenDigest('sesiune-noua')])
    expect(fresh.sessions.get(legacyToken)).toBeUndefined()
    expect(fresh.sessions.get('sesiune-noua')).toMatchObject({ kind: 'user' })
  } finally {
    fresh.db.close()
    vi.stubEnv('DANEN_DB', ':memory:')
    await rm(directory, { recursive: true, force: true })
  }
})
