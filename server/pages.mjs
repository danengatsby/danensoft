/** Paginile de administrare, randate pe server. Nu ajunge nimic din ele în bundle-ul public. */

import { createHash } from 'node:crypto'
import { STATUSES } from './db.mjs'
import { messageQuery } from './message-browser.mjs'
import { BUDGETS, budgetLabel } from './budgets.mjs'

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Aceleași culori și fonturi ca site-ul public. Tema implicită este cea întunecată,
 * ca pe site; `data-theme="light"` vine din preferința salvată de vizitator.
 */
const STYLE = `
  :root { color-scheme: dark; --paper:#082b33; --raised:#103940; --sunken:#06242c; --ink:#eff7f5;
    --muted:#bdd0d2; --rule:#2c535c; --rule-strong:#53777e; --accent:#9fddd0; --accent-ink:#062a31;
    --error-bg:#3d2222; --error-ink:#ffc1b8; --error-rule:#8d4a44; --warn-bg:#3a3118; --warn-ink:#f3d58f;
    --warn-rule:#8a7136; --ok-bg:#123a2c; --ok-ink:#b2ebcd; --ok-rule:#3f7d62; --danger:#ffb4ab; --danger-rule:#98625c;
    --font-sans: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace }
  :root[data-theme="light"] { color-scheme: light; --paper:#f8f5f0; --raised:#fffcf8; --sunken:#efeae3; --ink:#252825;
    --muted:#606158; --rule:#e1dcd3; --rule-strong:#c3bcb0; --accent:#a4452c; --accent-ink:#fffcf8;
    --error-bg:#f9e7e5; --error-ink:#7d2018; --error-rule:#d8b3ae; --warn-bg:#f7edd4; --warn-ink:#6e5527;
    --warn-rule:#d9b46a; --ok-bg:#e8f3ec; --ok-ink:#1f5e3d; --ok-rule:#9fc5ae; --danger:#a3221a; --danger-rule:#d8b3ae }
  * { box-sizing:border-box; margin:0 }
  body { background:var(--paper); color:var(--ink); font:15px/1.6 var(--font-sans); padding:2rem 1.25rem 4rem }
  .wrap { overflow-wrap:anywhere; max-width:70rem; margin-inline:auto }
  .topbar { display:flex; flex-wrap:wrap; gap:.75rem 1.25rem; justify-content:space-between; align-items:center; margin-bottom:2rem }
  .brand { display:inline-flex; align-items:center; gap:.6rem; padding:.45rem .8rem .45rem .5rem; border-radius:10px;
    background:#1f513d; color:#fff; font-weight:650; font-size:1.05rem; letter-spacing:-.02em; text-decoration:none }
  .brand:hover { background:#173f30; color:#fff }
  .brand span { display:grid; place-items:center; width:2rem; height:2rem; border-radius:50%; background:#d7e5c6;
    color:#174633; font-family:Georgia, serif; font-size:.85rem; font-weight:700 }
  .topbar nav { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:center; font-size:.85rem }
  header { display:flex; flex-wrap:wrap; gap:1rem; justify-content:space-between;
    align-items:center; padding-bottom:1rem; border-bottom:1px solid var(--rule); margin-bottom:2rem }
  h1 { font-size:1.5rem; letter-spacing:-.03em; line-height:1.2 }
  h2 { font-size:1.05rem; letter-spacing:-.02em; margin-bottom:.5rem }
  a { color:var(--accent) }
  a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
  .muted { color:var(--muted); font-size:.82rem }
  .mono { font-family:var(--font-mono); font-size:.75rem; color:var(--muted) }
  form.inline { display:inline }
  button, .btn { font:inherit; font-size:.85rem; font-weight:600; padding:.55rem .95rem;
    border:1px solid var(--rule-strong); border-radius:8px; background:var(--raised); color:var(--ink);
    cursor:pointer; text-decoration:none; display:inline-block }
  button:hover, .btn:hover { border-color:var(--ink) }
  button.danger { color:var(--danger); border-color:var(--danger-rule) }
  button.primary { background:var(--accent); border-color:var(--accent); color:var(--accent-ink) }
  button.primary:hover { filter:brightness(1.06) }
  .card { border:1px solid var(--rule); border-radius:12px; background:var(--raised);
    padding:1.25rem; margin-bottom:1rem }
  .card.unread { border-left:4px solid var(--accent) }
  .meta { display:flex; flex-wrap:wrap; gap:.35rem 1rem; margin:.35rem 0 .9rem }
  .body { white-space:pre-wrap; overflow-wrap:anywhere; padding:.9rem 1rem; border-radius:8px;
    background:var(--paper); border:1px solid var(--rule) }
  .actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-top:.9rem }
  .filters { display:flex; flex-wrap:wrap; gap:.75rem; align-items:flex-end; padding:1rem;
    margin-bottom:1rem; background:var(--raised); border:1px solid var(--rule); border-radius:12px }
  .filters label { flex:1 1 8rem; min-width:0; margin:0 }
  .filters .search { flex:3 1 18rem }
  .filters input, .filters select { display:block; width:100%; margin-top:.3rem; height:2.6rem; padding:.45rem }
  .filters input::placeholder { font-weight:400; color:var(--muted) }
  .filters .actions { margin:0 }
  .filters .actions > * { height:2.6rem }
  .pager { display:flex; gap:.65rem; flex-wrap:wrap; align-items:center; justify-content:space-between; margin-block:1rem }
  .pager .actions { margin:0 }
  .mail-status { margin-top:1rem; padding-top:.8rem; border-top:1px solid var(--rule) }
  .mail-status h3 { font-size:.85rem; margin-bottom:.4rem }
  .mail-status ul { padding-left:1.2rem; overflow-wrap:anywhere }
  .mail-status li + li { margin-top:.4rem }
  label { display:block; font-size:.82rem; font-weight:600; margin-bottom:.35rem }
  select { font:inherit; font-size:.82rem; padding:.45rem; border:1px solid var(--rule-strong);
    border-radius:8px; background:var(--sunken); color:var(--ink) }
  input { width:100%; padding:.7rem .8rem; font:inherit; border:1px solid var(--rule-strong);
    border-radius:8px; background:var(--sunken); color:var(--ink) }
  .login { max-width:22rem; margin:12vh auto 0 }
  .error { margin-block:1rem; padding:.7rem .9rem; border-radius:8px; font-size:.85rem;
    border:1px solid var(--error-rule); background:var(--error-bg); color:var(--error-ink) }
  .warn { margin-bottom:1.5rem; padding:.7rem .9rem; border-radius:8px; font-size:.82rem;
    border:1px solid var(--warn-rule); background:var(--warn-bg); color:var(--warn-ink) }
  .empty { padding:3rem 1rem; text-align:center; color:var(--muted) }
  .ok { margin-bottom:1rem; padding:.7rem .9rem; border-radius:8px; font-size:.85rem;
    border:1px solid var(--ok-rule); background:var(--ok-bg); color:var(--ok-ink) }
  .facts { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px;
    background:var(--rule); border:1px solid var(--rule); border-radius:12px; overflow:hidden }
  .facts > div { background:var(--raised); padding:1rem }
  .facts span { display:block; font-size:.68rem; letter-spacing:.08em; text-transform:uppercase;
    color:var(--muted); margin-bottom:.35rem }
  .facts strong { font-size:.95rem }
`

/** Aplică tema aleasă pe site înainte de prima randare, ca să nu apară o sclipire de temă greșită. */
const THEME_SCRIPT = `try{var t=localStorage.getItem('dan-enache-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`

/**
 * Confirmarea la ștergere. Stă într-un `<script>` cu hash, nu într-un atribut
 * `onsubmit`: atributele inline ar cere `script-src 'unsafe-inline'`, adică
 * exact permisiunea care face inutilă politica de securitate a conținutului.
 */
const SCRIPT = `
  document.addEventListener('submit', function (event) {
    var message = event.target.dataset.confirm
    if (message && !window.confirm(message)) event.preventDefault()
  })
`

const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`

/**
 * Sursele permise pe paginile randate aici. `style-src` păstrează
 * `'unsafe-inline'` fiindcă paginile folosesc atribute `style`; `script-src`
 * acceptă doar cele două scripturi de mai sus (tema și confirmarea), după hash.
 */
export const CSP = [
  "default-src 'self'",
  `script-src ${sha256(SCRIPT)} ${sha256(THEME_SCRIPT)}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ')

export function shell(title, body, lang = 'ro') {
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)}</title><script>${THEME_SCRIPT}</script><style>${STYLE}</style></head>
<body>${body}<script>${SCRIPT}</script></body></html>`
}

function formatDate(iso) {
  const date = new Date(iso)
  return new Intl.DateTimeFormat('ro-RO', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Bucharest',
  }).format(date)
}

function notificationStatus(job) {
  if (job.status === 'sent') return `Acceptat de SMTP · ${formatDate(job.sent_at)}`
  if (job.status === 'sending') return `În curs de expediere · încercarea ${job.attempts}`
  if (job.status === 'failed') return `Necesită intervenție · ${job.attempts} încercări`
  return job.attempts
    ? `Reîncercare programată: ${formatDate(job.next_attempt_at)} · ${job.attempts} încercări efectuate`
    : 'În așteptare'
}

function notificationsPanel(row, query) {
  const jobs = row.notifications ?? []
  if (!jobs.length) return '<p class="muted mail-status">Notificări e-mail: fără istoric de livrare pentru acest mesaj.</p>'
  return `<section class="mail-status" aria-label="Notificări pentru mesajul ${row.id}">
    <h3>Notificări e-mail</h3>
    <ul class="muted">${jobs.map((job) => `<li><strong>${job.kind === 'admin' ? 'Administrator' : 'Confirmare vizitator'}</strong>:
      ${escapeHtml(notificationStatus(job))}
      ${job.last_error ? `<br>${escapeHtml(job.last_error)}` : ''}</li>`).join('')}</ul>
    ${jobs.some((job) => job.status === 'failed') ? `<form method="post" action="/admin/messages/${row.id}/retry-mail${query}" style="margin-top:.7rem">
      <button type="submit">Reîncearcă notificările eșuate</button></form>` : ''}
  </section>`
}

function filterBar(filters) {
  const option = (value, label, selected) =>
    `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`
  return `<form class="filters" role="search" method="get" action="/admin">
    <label class="search">Caută în mesaje
      <input type="search" name="q" maxlength="160" placeholder="Nume, e-mail, firmă sau text" value="${escapeHtml(filters.q)}"></label>
    <label>Stare<select name="status"><option value="">Toate</option>
      ${STATUSES.map(value => option(value, value, filters.status)).join('')}</select></label>
    <label>Citire<select name="read"><option value="">Toate</option>
      ${option('unread', 'Necitite', filters.read)}${option('read', 'Citite', filters.read)}</select></label>
    <label>Buget<select name="budget"><option value="">Toate</option>
      ${BUDGETS.map(item => option(item.value, item.label, filters.budget)).join('')}</select></label>
    <div class="actions"><button class="primary" type="submit">Aplică</button><a class="btn" href="/admin">Resetează</a></div>
  </form>`
}

function pagination({ filters, pages, offset, total, rows }) {
  if (pages <= 1) return ''
  const link = (page, label) => `<a class="btn" href="/admin${escapeHtml(messageQuery(filters, page))}">${label}</a>`
  const { page } = filters
  return `<nav class="pager" aria-label="Paginarea mesajelor">
    <span>${offset + 1}–${offset + rows.length} din ${total} · Pagina ${page} din ${pages}</span>
    <div class="actions">
      ${page > 2 ? link(1, 'Prima') : ''}
      ${page > 1 ? link(page - 1, 'Înapoi') : ''}
      ${page < pages ? link(page + 1, 'Înainte') : ''}
      ${page < pages - 1 ? link(pages, 'Ultima') : ''}
    </div>
  </nav>`
}

export function messagesPage(rows, { insecure, mailConfigured = true, claudeAnalytics = false, listing } = {}) {
  const { total, unread, filters } = listing ?? {
    total: rows.length, unread: rows.filter(row => !row.read_at).length, filters: {},
  }
  const query = escapeHtml(messageQuery(filters))
  const filtered = Boolean(messageQuery(filters, 1))
  const pager = listing ? pagination(listing) : ''

  const cards = rows
    .map(
      (row) => `
      <article class="card${row.read_at ? '' : ' unread'}">
        <h2>${escapeHtml(row.name)}${row.organisation ? ` · ${escapeHtml(row.organisation)}` : ''}</h2>
        <div class="meta">
          <span class="mono">#${row.id}</span>
          <span class="mono">${escapeHtml(formatDate(row.created_at))}</span>
          <a href="mailto:${escapeHtml(row.email)}">${escapeHtml(row.email)}</a>
          ${row.topic ? `<span class="muted">${escapeHtml(row.topic)}</span>` : ''}
          ${row.budget ? `<span class="muted">buget: <strong>${escapeHtml(budgetLabel(row.budget) || row.budget)}</strong></span>` : ''}
          <span class="muted">stare: <strong>${escapeHtml(row.status ?? 'primit')}</strong></span>
          ${row.owner_email ? `<span class="muted">cont: ${escapeHtml(row.owner_email)}</span>` : '<span class="muted">fără cont</span>'}
          ${row.read_at ? '<span class="muted">citit</span>' : '<span class="muted"><strong>necitit</strong></span>'}
        </div>
        <div class="body">${escapeHtml(row.message)}</div>
        ${notificationsPanel(row, query)}
        <div class="actions">
          ${
            row.read_at
              ? ''
              : `<form class="inline" method="post" action="/admin/messages/${row.id}/read${query}">
                   <button type="submit">Marchează citit</button></form>`
          }
          <form class="inline" method="post" action="/admin/messages/${row.id}/status${query}">
            <select name="status" aria-label="Stare pentru mesajul ${row.id}">
              ${STATUSES.map((value) => `<option value="${value}"${(row.status ?? 'primit') === value ? ' selected' : ''}>${value}</option>`).join('')}
            </select>
            <button type="submit">Salvează starea</button></form>
          <form class="inline" method="post" action="/admin/messages/${row.id}/delete${query}"
                data-confirm="Ștergeți definitiv mesajul #${row.id}?">
            <button class="danger" type="submit">Șterge</button></form>
        </div>
      </article>`,
    )
    .join('')

  return shell(
    'Mesaje · Administrare',
    `<div class="wrap">
      <header>
        <div>
          <h1>Mesaje din formularul de contact</h1>
          <p class="muted">${total} ${filtered ? 'după filtrare' : 'în total'} · ${unread} necitite</p>
        </div>
        <div class="actions">
          <a class="btn" href="/cont">Contul meu</a><a class="btn" href="/admin/health">Starea serviciilor</a>
          ${claudeAnalytics ? '<a class="btn" href="/admin/claude-analytics">Analytics Claude AI</a>' : ''}
          <a class="btn" href="/admin/export.csv">Export CSV complet</a>
          <form class="inline" method="post" action="/admin/logout"><button type="submit">Ieși</button></form>
        </div>
      </header>
      ${insecure ? '<p class="warn"><strong>Conexiune necriptată.</strong> Datele de pe această pagină circulă în clar. Activați HTTPS pentru acces din afara serverului.</p>' : ''}
      ${!mailConfigured ? '<p class="warn"><strong>SMTP neconfigurat.</strong> Notificările sunt păstrate în coadă. Expedierea începe după configurarea SMTP și repornirea serviciului.</p>' : ''}
      <p class="muted" style="margin-bottom:1rem">Starea „Acceptat de SMTP” confirmă predarea către serverul de e-mail, nu sosirea în Inbox. Fiecare notificare are maximum 6 încercări automate de expediere.</p>
      ${filterBar(filters)}
      ${pager}
      ${rows.length ? cards : `<p class="empty">${filtered ? 'Niciun mesaj nu corespunde filtrelor.' : 'Niciun mesaj primit încă.'}</p>`}
      ${pager}
    </div>`,
  )
}

export function csv(rows, includeHeader = true) {
  /**
   * Ghilimelele se dublează, iar celulele care încep cu `= + - @` (sau cu tab /
   * retur de car, pe care Excel le ignoră înainte de a citi formula) primesc un
   * apostrof. Altfel un mesaj scris de un vizitator anonim, de forma
   * `=HYPERLINK(...)`, s-ar executa când administratorul deschide exportul.
   */
  const cell = (value) => {
    const text = String(value ?? '')
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return `"${safe.replaceAll('"', '""')}"`
  }
  const header = ['id', 'data', 'nume', 'email', 'organizatie', 'subiect', 'buget', 'mesaj', 'citit_la']
  const lines = rows.map((row) =>
    [
      row.id,
      row.created_at,
      row.name,
      row.email,
      row.organisation,
      row.topic,
      budgetLabel(row.budget) || row.budget || '',
      row.message,
      row.read_at ?? '',
    ]
      .map(cell)
      .join(','),
  )
  const prefix = includeHeader ? `\uFEFF${header.map(cell).join(',')}\n` : ''
  return prefix + (lines.length ? lines.join('\n') + '\n' : '')
}
