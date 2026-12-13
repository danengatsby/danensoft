import { shell } from './pages.mjs'

export const claudeAnalyticsClient = `
const money = value => new Intl.NumberFormat('ro-RO', { style: 'currency', currency: 'EUR' }).format(value / 100)
const integer = value => new Intl.NumberFormat('ro-RO').format(value)
const dateLabel = value => new Intl.DateTimeFormat('ro-RO', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(value + 'T12:00:00Z'))

function showError(message) {
  document.querySelector('#error').textContent = message
  document.querySelector('#error').hidden = false
}

function renderVisitors(visitors = []) {
  const visitorRows = document.querySelector('#visitor-rows')
  visitorRows.replaceChildren()
  if (!visitors.length) {
    const row = document.createElement('tr')
    const cell = document.createElement('td')
    cell.colSpan = 6
    cell.textContent = 'Raportarea este activă, dar încă nu s-au înregistrat vizite pe paginile cursului. Pagina de administrare nu este contorizată.'
    row.append(cell)
    visitorRows.append(row)
  } else {
    const exactDate = value => new Intl.DateTimeFormat('ro-RO', { dateStyle:'short', timeStyle:'short', timeZone:'Europe/Bucharest' }).format(new Date(value))
    for (const visit of visitors) {
      const row = document.createElement('tr')
      const pages = Array.isArray(visit.pages) && visit.pages.length ? visit.pages.join(', ') : '—'
      const location = [visit.city, visit.region, visit.country].filter(Boolean).join(', ') || 'Indisponibil'
      for (const value of [visit.ip, location, pages, integer(visit.visits), exactDate(visit.lastVisit), visit.paidAt ? 'Da · ' + exactDate(visit.paidAt) : 'Nu']) {
        const cell = document.createElement('td')
        cell.textContent = value
        row.append(cell)
      }
      visitorRows.append(row)
    }
  }
}

function render(data) {
  const { summary, days, daily } = data
  document.querySelector('#paid').textContent = integer(summary.paid)
  document.querySelector('#paid-copy').textContent = integer(summary.paid)
  document.querySelector('#gross').textContent = money(summary.grossCents)
  document.querySelector('#refunds').textContent = money(summary.refundedCents)
  document.querySelector('#net').textContent = money(summary.netCents)
  document.querySelector('#conversion').textContent = summary.conversionPercent.toLocaleString('ro-RO', { maximumFractionDigits: 1 }) + '%'
  document.querySelector('#checkouts').textContent = integer(summary.checkouts)
  document.querySelector('#open').textContent = integer(summary.open)
  document.querySelector('#expired').textContent = integer(summary.expired)
  document.querySelector('#range').textContent = 'Ultimele ' + days + ' de zile · actualizat ' + new Intl.DateTimeFormat('ro-RO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Bucharest' }).format(new Date(data.generatedAt))

  const max = Math.max(1, ...daily.map(day => day.paid))
  const chart = document.querySelector('#chart')
  chart.replaceChildren()
  for (const day of daily) {
    const column = document.createElement('div')
    column.className = 'day'
    const bar = document.createElement('div')
    bar.className = 'bar'
    bar.style.height = Math.max(day.paid ? 5 : 1, Math.round(day.paid / max * 100)) + '%'
    bar.title = dateLabel(day.date) + ': ' + day.paid + ' plăți · ' + money(day.netCents) + ' net'
    const label = document.createElement('span')
    label.textContent = dateLabel(day.date)
    column.append(bar, label)
    chart.append(column)
  }

  const rows = document.querySelector('#daily-rows')
  rows.replaceChildren()
  const active = daily.filter(day => day.checkouts || day.paid || day.refundedCents).slice(-31).reverse()
  if (!active.length) {
    const row = document.createElement('tr')
    const cell = document.createElement('td')
    cell.colSpan = 5
    cell.textContent = 'Nu există checkout-uri în intervalul ales.'
    row.append(cell)
    rows.append(row)
  } else {
    for (const day of active) {
      const row = document.createElement('tr')
      for (const value of [dateLabel(day.date), integer(day.checkouts), integer(day.paid), money(day.refundedCents), money(day.netCents)]) {
        const cell = document.createElement('td')
        cell.textContent = value
        row.append(cell)
      }
      rows.append(row)
    }
  }

}

let activeLoad
async function load() {
  activeLoad?.abort()
  const controller = new AbortController()
  activeLoad = controller
  const options = { cache:'no-store', signal:controller.signal }
  const select = document.querySelector('#days')
  const button = document.querySelector('#refresh')
  const days = select.value
  const report = document.querySelector('#sales-report')
  report.hidden = true
  button.disabled = true
  document.querySelector('#error').hidden = true
  document.querySelector('#range').textContent = 'Se încarcă datele din Stripe…'
  document.querySelector('#visitor-error').hidden = true
  try {
    const [stripeResponse, visitorResponse] = await Promise.all([
      fetch('/admin/claude-analytics/data?days=' + encodeURIComponent(days), options),
      fetch('/admin/claude-analytics/visitors', options),
    ])
    const [data, visitorData] = await Promise.all([
      stripeResponse.json().catch(() => ({})),
      visitorResponse.json().catch(() => ({})),
    ])
    if (controller.signal.aborted) return
    if (stripeResponse.ok && Number(data?.days) === Number(days)) {
      render(data)
      report.hidden = false
    } else {
      showError(data.error || 'Nu am putut încărca datele din Stripe.')
      document.querySelector('#range').textContent = 'Datele din Stripe nu sunt disponibile.'
    }
    if (visitorResponse.ok) renderVisitors(visitorData.visitors)
    else {
      document.querySelector('#visitor-error').textContent = visitorData.error || 'Nu am putut încărca vizitele.'
      document.querySelector('#visitor-error').hidden = false
    }
  } catch (error) {
    if (controller.signal.aborted) return
    showError(error.message || 'Nu am putut încărca datele.')
    document.querySelector('#range').textContent = 'Datele nu sunt disponibile.'
  } finally {
    if (activeLoad === controller) {
      button.disabled = false
      activeLoad = undefined
    }
  }
}

document.querySelector('#refresh').addEventListener('click', load)
document.querySelector('#days').addEventListener('change', load)
load()
`

export function claudeAnalyticsPage() {
  return shell('Analytics · Curs Claude AI', `
    <main class="wrap analytics-page">
      <header class="analytics-head">
        <div><p class="muted">Moldovan Lux · administrare</p><h1>Analytics · <a href="https://claude.danenachesoft.space/">Curs Claude AI</a></h1><p class="muted">Vânzări agregate din Stripe și vizite pe site. Tabelul adminului afișează IP-ul și secțiunile vizitate, cu locație aproximativă; înregistrările active expiră după 30 de zile. Nu afișăm nume, adrese de e-mail sau identificatori de plată.</p></div>
        <nav class="actions" aria-label="Administrare"><a class="btn" href="/admin">Înapoi la administrare</a><a class="btn" href="/admin/health">Starea serviciilor</a></nav>
      </header>
      <section class="controls" aria-label="Perioada raportului"><label for="days">Perioadă</label><select id="days"><option value="30">30 de zile</option><option value="90" selected>90 de zile</option><option value="365">365 de zile</option></select><button class="primary" id="refresh" type="button">Reîncarcă</button><span id="range" class="muted" aria-live="polite">Se încarcă…</span></section>
      <p class="error" id="error" role="alert" hidden></p>
      <div id="sales-report" hidden>
      <section class="facts metrics" id="analytics" aria-label="Rezumatul vânzărilor">
        <div><span>Plăți reușite</span><strong id="paid">—</strong></div>
        <div><span>Încasări brute</span><strong id="gross">—</strong></div>
        <div><span>Rambursări</span><strong id="refunds">—</strong></div>
        <div><span>Net după rambursări</span><strong id="net">—</strong></div>
      </section>
      <section class="card">
        <h2>Conversia checkout-urilor</h2>
        <div class="facts funnel">
          <div><span>Checkout-uri</span><strong id="checkouts">—</strong></div>
          <div><span>Plăți reușite</span><strong id="paid-funnel"><span id="paid-copy">—</span></strong></div>
          <div><span>În așteptare</span><strong id="open">—</strong></div>
          <div><span>Expirate</span><strong id="expired">—</strong></div>
          <div><span>Conversie</span><strong id="conversion">—</strong></div>
        </div>
      </section>
      <section class="card">
        <h2>Plăți zilnice, net după rambursări</h2>
        <div id="chart" class="chart" role="img" aria-label="Grafic cu vânzările zilnice"></div>
        <p class="muted">Plățile sunt citite din Stripe. Confirmările asociate IP-ului apar după activarea raportării.</p>
      </section>
      <section class="card">
        <h2>Zile cu activitate</h2>
        <div class="table-wrap"><table><thead><tr><th>Data</th><th>Checkout-uri</th><th>Plăți</th><th>Rambursări</th><th>Net</th></tr></thead><tbody id="daily-rows"></tbody></table></div>
      </section>
      </div>
      <section class="card">
        <h2>Vizite și înscrieri · ultimele 30 de zile</h2>
        <p class="muted">Locația este aproximativă, obținută din baza GeoIP locală. Rândurile se grupează după IP; rețelele partajate pot include mai multe persoane. Înregistrările din baza activă se șterg după 30 de zile. Plățile istorice nu sunt asociate retroactiv.</p>
        <p class="error" id="visitor-error" role="alert" hidden></p>
        <div class="table-wrap"><table><thead><tr><th>IP</th><th>Locație aproximativă</th><th>Pagini accesate</th><th>Vizite</th><th>Ultima vizită</th><th>Plată confirmată</th></tr></thead><tbody id="visitor-rows"></tbody></table></div>
      </section>
    </main>
    <style>
      .analytics-page { max-width:76rem }
      .analytics-head { align-items:flex-start }
      .analytics-head h1 { margin:.25rem 0 .4rem }
      .analytics-head h1 a { color:inherit; text-decoration:none }
      .analytics-head h1 a:hover,.analytics-head h1 a:focus-visible { text-decoration:underline }
      .analytics-head .muted { max-width:48rem }
      .actions,.controls { display:flex; flex-wrap:wrap; align-items:center; gap:.6rem }
      .controls { margin:1.5rem 0 }
      .controls label { margin:0 }
      .controls select { min-width:9rem }
      .metrics { margin:1rem 0 }
      .metrics strong { font-size:1.4rem }
      .funnel { margin-top:1rem }
      .card { margin:1.25rem 0 }
      .card h2 { margin-bottom:.8rem }
      .chart { display:flex; align-items:flex-end; gap:3px; height:12rem; overflow-x:auto; padding:.5rem .3rem 0; border-bottom:1px solid var(--rule) }
      .day { flex:1 0 12px; min-width:12px; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; gap:.25rem }
      .bar { width:100%; min-height:1px; border-radius:4px 4px 0 0; background:var(--accent) }
      .day span { height:1rem; overflow:hidden; font-size:.55rem; color:var(--muted); white-space:nowrap; writing-mode:vertical-rl; }
      .table-wrap { overflow:auto }
      table { width:100%; border-collapse:collapse; font-size:.85rem }
      th,td { text-align:left; padding:.55rem .65rem; border-bottom:1px solid var(--rule); white-space:nowrap; vertical-align:top }
      #visitor-rows td:nth-child(3) { white-space:normal; min-width:13rem; max-width:24rem }
      th { color:var(--muted); font-size:.72rem }
      .error { padding:.8rem 1rem; border-radius:8px; color:var(--error-ink); background:var(--error-bg); border:1px solid var(--error-rule) }
      @media(max-width:600px) { body { padding:1rem .75rem 3rem } .analytics-head { display:block } .analytics-head .actions { margin-top:1rem } .funnel { grid-template-columns:repeat(2,minmax(0,1fr)) } }
    </style>
    <script src="/admin/claude-analytics.js" defer></script>
  `)
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char])
const CHECK_LABELS = {
  https_api:'Site și API', certificate:'Certificat HTTPS', local_backup:'Copie locală',
  offsite_backup:'Copie externă', offsite_schedule:'Programare copie externă',
  mail_queues:'Cozi de e-mail', disk:'Spațiu pe disc', course_geoip:'Bază locație GeoIP',
}

export function serviceStatusPage(report) {
  const checks = Object.entries(report?.checks ?? {})
  const rows = checks.map(([key, check]) => `<tr><th scope="row">${escapeHtml(CHECK_LABELS[key] ?? key)}</th><td><span class="status ${check?.ok ? 'ok' : 'bad'}">${check?.ok ? 'Funcționează' : 'Necesită atenție'}</span></td><td>${escapeHtml(check?.detail ?? 'Fără detalii')}</td></tr>`).join('')
  const checkedAt = report?.checkedAt ? new Intl.DateTimeFormat('ro-RO', { dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Bucharest' }).format(new Date(report.checkedAt)) : 'necunoscut'
  return shell('Starea serviciilor', `
    <main class="wrap health-page">
      <header class="analytics-head"><div><p class="muted">Moldovan Lux · administrare</p><h1>Starea serviciilor</h1><p class="muted">Verificare automată · ultima actualizare ${escapeHtml(checkedAt)}</p></div><nav class="actions" aria-label="Administrare"><a class="btn" href="/admin">Înapoi la administrare</a><a class="btn" href="/admin/claude-analytics">Analytics Claude AI</a></nav></header>
      <section class="card"><p><span class="status ${report?.ok ? 'ok' : 'bad'}">${report?.ok ? 'Toate verificările sunt bune' : 'Unele verificări necesită atenție'}</span></p><div class="table-wrap"><table><thead><tr><th>Serviciu</th><th>Stare</th><th>Detalii</th></tr></thead><tbody>${rows || '<tr><td colspan="3">Monitorul nu a furnizat verificări.</td></tr>'}</tbody></table></div></section>
    </main>
    <style>.health-page{max-width:76rem}.analytics-head{align-items:flex-start}.actions{display:flex;flex-wrap:wrap;gap:.6rem}.card{margin:1.25rem 0}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.9rem}th,td{text-align:left;padding:.7rem;border-bottom:1px solid var(--rule);vertical-align:top}th{width:16rem}.status{display:inline-block;padding:.3rem .6rem;border-radius:999px;font-weight:700;font-size:.8rem}.status.ok{color:#14532d;background:#dcfce7}.status.bad{color:#7f1d1d;background:#fee2e2}@media(max-width:600px){.health-page{padding:1rem .75rem 3rem}.analytics-head{display:block}.analytics-head .actions{margin-top:1rem}th{width:auto}}</style>
  `)
}
