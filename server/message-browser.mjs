import { db, mailQueue, STATUSES } from './db.mjs'
import { BUDGETS } from './budgets.mjs'

const pageSize = 25
const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
db.function('fold_text', { deterministic: true }, fold)

export function messageFilters(params) {
  const page = Number(params.get('page'))
  const status = params.get('status')
  const read = params.get('read')
  const budget = params.get('budget')
  return {
    q: (params.get('q') ?? '').trim().slice(0, 160),
    status: STATUSES.includes(status) ? status : '',
    read: ['read', 'unread'].includes(read) ? read : '',
    budget: BUDGETS.some(item => item.value === budget) ? budget : '',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  }
}

export function messageQuery(filters, page = filters.page) {
  const params = new URLSearchParams()
  for (const key of ['q', 'status', 'read', 'budget']) {
    if (filters[key]) params.set(key, filters[key])
  }
  if (page > 1) params.set('page', String(page))
  return params.size ? '?' + params : ''
}

export function browseMessages(params) {
  const filters = messageFilters(params)
  const conditions = []
  const args = []
  if (filters.status) {
    conditions.push('m.status = ?')
    args.push(filters.status)
  }
  if (filters.budget) {
    conditions.push('m.budget = ?')
    args.push(filters.budget)
  }
  if (filters.read) conditions.push(filters.read === 'read' ? 'm.read_at IS NOT NULL' : 'm.read_at IS NULL')
  if (filters.q) {
    // instr caută literal, inclusiv caracterele % și _ din adrese.
    conditions.push(`instr(fold_text(m.name || char(10) || m.email || char(10) || m.organisation
      || char(10) || m.topic || char(10) || m.message), ?) > 0`)
    args.push(fold(filters.q))
  }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
  const { total, unread } = db.prepare(`SELECT count(*) AS total, count(*) - count(m.read_at) AS unread
    FROM messages m ${where}`).get(...args)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  filters.page = Math.min(filters.page, pages)
  const offset = (filters.page - 1) * pageSize
  const rows = db.prepare(`SELECT m.*, u.email AS owner_email
    FROM messages m LEFT JOIN users u ON u.id = m.user_id ${where}
    ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, offset)
  const jobs = mailQueue.forMessages(rows.map(row => row.id))
  for (const row of rows) row.notifications = jobs.get(row.id) ?? []
  return { rows, filters, pages, total, unread, offset }
}

// Paginare după cheia primară. Inserările ulterioare nu deplasează loturile în curs.
export function* exportBatches() {
  const query = db.prepare(`SELECT id, created_at, name, email, organisation, topic, budget, message, read_at
    FROM messages WHERE id < ? ORDER BY id DESC LIMIT 200`)
  let before = Number.MAX_SAFE_INTEGER
  while (true) {
    const rows = query.all(before)
    if (!rows.length) return
    yield rows
    before = rows.at(-1).id
  }
}
