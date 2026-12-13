import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createMailQueue } from './mail-queue.mjs'

/** Calea bazei de date. În producție este setată din unitatea systemd. */
export const DB_PATH = process.env.DANEN_DB ?? '/var/lib/danen/messages.db'

mkdirSync(dirname(DB_PATH), { recursive: true })

export const db = new DatabaseSync(DB_PATH)

db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA foreign_keys = ON')
db.exec('PRAGMA busy_timeout = 5000')

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at    TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'user'
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at   TEXT NOT NULL,
    name         TEXT NOT NULL,
    email        TEXT NOT NULL,
    organisation TEXT NOT NULL DEFAULT '',
    topic        TEXT NOT NULL DEFAULT '',
    message      TEXT NOT NULL,
    read_at      TEXT,
    status       TEXT NOT NULL DEFAULT 'primit',
    user_id      INTEGER REFERENCES users (id) ON DELETE SET NULL
  )
`)

/** Migrări pentru bazele create înainte de introducerea conturilor. */
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
for (const [column, definition] of [
  ['status', "TEXT NOT NULL DEFAULT 'primit'"],
  ['user_id', 'INTEGER REFERENCES users (id) ON DELETE SET NULL'],
  // Aditivă: o versiune precedentă ignoră coloana, iar inserările ei primesc valoarea implicită.
  ['budget', "TEXT NOT NULL DEFAULT ''"],
  ['request_id', 'TEXT'],
]) {
  if (!columns('messages').includes(column)) {
    db.exec(`ALTER TABLE messages ADD COLUMN ${column} ${definition}`)
  }
}

// Cererile vechi și clienții fără identificator continuă să folosească NULL.
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_request ON messages (request_id)')

if (!columns('users').includes('role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")
}

if (!columns('users').includes('email_verified_at')) {
  db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT')
}

// Sesiunile au acum două feluri (admin / cont de client); tabelul vechi se reface.
if (columns('sessions').length && !columns('sessions').includes('kind')) {
  db.exec('DROP TABLE sessions')
}

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    user_id    INTEGER REFERENCES users (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )
`)

/**
 * Tokenurile de sesiune și de cont se păstrează doar ca SHA-256: o copie a bazei
 * (backup, export) nu conține sesiuni sau linkuri utilizabile.
 */
export const tokenDigest = (token) => createHash('sha256').update(String(token)).digest('hex')

// Coloana `token` păstrează numele, ca o versiune precedentă să pornească după
// rollback. Rândurile care nu sunt un hash (tokenuri în clar din versiunile vechi
// sau create după un rollback) nu mai pot fi validate și se șterg la pornire;
// utilizatorii lor se autentifică din nou o singură dată.
db.exec("DELETE FROM sessions WHERE length(token) <> 64 OR token GLOB '*[^0-9a-f]*'")

db.exec('CREATE INDEX IF NOT EXISTS idx_messages_created ON messages (created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id)')

// Telemetria proprie pentru raportul privat al cursului Claude. IP-urile sunt
// eliminate la citire după 30 de zile; nu stocăm agentul de utilizator sau URL-uri.
db.exec(`
  CREATE TABLE IF NOT EXISTS claude_site_visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    route TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_claude_site_visits_created ON claude_site_visits(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_claude_site_visits_ip_created ON claude_site_visits(ip, created_at DESC);
  CREATE TABLE IF NOT EXISTS claude_site_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_claude_site_payments_created ON claude_site_payments(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_claude_site_payments_ip_created ON claude_site_payments(ip, created_at DESC);
`)

const insertClaudeVisit = db.prepare('INSERT INTO claude_site_visits (ip, route, created_at) VALUES (?, ?, ?)')
const insertClaudePayment = db.prepare('INSERT INTO claude_site_payments (ip, created_at) VALUES (?, ?)')
const deleteOldClaudeAnalytics = db.prepare('DELETE FROM claude_site_visits WHERE created_at < ?')
const deleteOldClaudePayments = db.prepare('DELETE FROM claude_site_payments WHERE created_at < ?')
const listClaudeVisits = db.prepare('SELECT ip, route, created_at FROM claude_site_visits WHERE created_at >= ? ORDER BY created_at DESC LIMIT 5000')
const listClaudePayments = db.prepare('SELECT ip, created_at FROM claude_site_payments WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1000')

export const claudeSiteAnalytics = {
  recordVisit(ip, route, at = new Date()) {
    insertClaudeVisit.run(ip, route, at.toISOString())
  },
  recordPayment(ip, at = new Date()) {
    insertClaudePayment.run(ip, at.toISOString())
  },
  visitors(now = new Date()) {
    const cutoff = new Date(now.getTime() - 30 * 86400_000).toISOString()
    deleteOldClaudeAnalytics.run(cutoff)
    deleteOldClaudePayments.run(cutoff)
    const grouped = new Map()
    for (const row of listClaudeVisits.all(cutoff)) {
      let item = grouped.get(row.ip)
      if (!item) {
        item = { ip:row.ip, visits:0, lastVisit:row.created_at, pages:[], pageSet:new Set(), paidAt:null }
        grouped.set(row.ip, item)
      }
      item.visits++
      if (!item.pageSet.has(row.route)) {
        item.pageSet.add(row.route)
        item.pages.push(row.route)
      }
    }
    for (const row of listClaudePayments.all(cutoff)) {
      const item = grouped.get(row.ip)
      if (item && !item.paidAt) item.paidAt = row.created_at
    }
    return [...grouped.values()].sort((a, b) => b.lastVisit.localeCompare(a.lastVisit)).slice(0, 250)
      .map(({ pageSet, ...item }) => item)
  },
}

export const STATUSES = ['primit', 'în lucru', 'ofertat', 'închis']
export const mailQueue = createMailQueue(db)
export const accountMailQueue = createMailQueue(db, { account: true })

const q = {
  insertMessage: db.prepare(`
    INSERT INTO messages (created_at, name, email, organisation, topic, budget, message, user_id, request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  byRequest: db.prepare('SELECT * FROM messages WHERE request_id = ?'),
  listMessages: db.prepare(`
    SELECT m.*, u.email AS owner_email
    FROM messages m LEFT JOIN users u ON u.id = m.user_id
    ORDER BY m.created_at DESC LIMIT ?
  `),
  listForUser: db.prepare(`
    SELECT id, created_at, topic, message, status
    FROM messages WHERE user_id = ? ORDER BY created_at DESC
  `),
  markRead: db.prepare('UPDATE messages SET read_at = ? WHERE id = ?'),
  setStatus: db.prepare('UPDATE messages SET status = ? WHERE id = ?'),
  removeMessage: db.prepare('DELETE FROM messages WHERE id = ?'),
  insertUser: db.prepare(
    'INSERT INTO users (created_at, email, name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
  ),
  updateCredentials: db.prepare(
    'UPDATE users SET password_hash = ?, name = ?, role = ? WHERE id = ?',
  ),
  countAdmins: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
  userById: db.prepare('SELECT id, email, name, role, created_at, email_verified_at FROM users WHERE id = ?'),
  insertSession: db.prepare(
    'INSERT INTO sessions (token, kind, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  ),
  session: db.prepare(
    'SELECT kind, user_id FROM sessions WHERE token = ? AND expires_at > ?',
  ),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  pruneSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
}

export const messages = {
  add: (m, userId = null) =>
    q.insertMessage.run(
      new Date().toISOString(),
      m.name,
      m.email,
      m.organisation ?? '',
      m.topic ?? '',
      m.budget ?? '',
      m.message,
      userId,
      m.requestId ?? null,
    ),
  addWithNotifications(m, userId, jobs) {
    db.exec('BEGIN IMMEDIATE')
    try {
      // BEGIN IMMEDIATE serializează verificarea și inserarea între procese.
      const existing = m.requestId && q.byRequest.get(m.requestId)
      if (existing) {
        const same = existing.user_id === userId &&
          ['name', 'email', 'organisation', 'topic', 'budget', 'message']
            .every(field => existing[field] === (m[field] ?? ''))
        db.exec('COMMIT')
        return { duplicate: same, conflict: !same }
      }
      const result = messages.add(m, userId)
      mailQueue.enqueue(result.lastInsertRowid, jobs)
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  },
  list(limit = 500) {
    const rows = q.listMessages.all(limit)
    const notifications = mailQueue.forMessages(rows.map((row) => row.id))
    return rows.map((row) => ({ ...row, notifications: notifications.get(row.id) ?? [] }))
  },
  listForUser: (userId) => q.listForUser.all(userId),
  markRead: (id) => q.markRead.run(new Date().toISOString(), id),
  setStatus: (id, status) => q.setStatus.run(status, id),
  remove: (id) => q.removeMessage.run(id),
}

export const users = {
  /** Rolul nu vine niciodată din formular: înregistrarea publică creează doar 'user'. */
  create: (email, name, passwordHash, role = 'user') =>
    q.insertUser.run(new Date().toISOString(), email, name, passwordHash, role),
  update: (id, { passwordHash, name, role }) =>
    q.updateCredentials.run(passwordHash, name, role, id),
  byEmail: (email) => q.userByEmail.get(email),
  byId: (id) => q.userById.get(id),
  adminCount: () => q.countAdmins.get().n,
}

export const sessions = {
  create(token, { kind, userId = null, hours = 12 }) {
    const now = new Date()
    q.insertSession.run(
      tokenDigest(token),
      kind,
      userId,
      now.toISOString(),
      new Date(now.getTime() + hours * 3600_000).toISOString(),
    )
  },
  // Comparăm același format ISO UTC cu milisecunde ca la creare;
  // datetime('now') folosește spațiu în loc de T și ar prelungi sesiunile expirate.
  get: (token) => (token ? q.session.get(tokenDigest(token), new Date().toISOString()) : undefined),
  // Deconectarea rămâne validă și când cookie-ul lipsește sau a fost deja șters.
  destroy: (token) => (token ? q.deleteSession.run(tokenDigest(token)) : undefined),
  /** Toate sesiunile unui cont — folosită la schimbarea parolei. */
  destroyForUser: (userId) => q.deleteUserSessions.run(userId),
  prune: () => q.pruneSessions.run(new Date().toISOString()),
}
