import { readFile } from 'node:fs/promises'
import { timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { accountRoutes } from './account-routes.mjs'
import { pipeline } from 'node:stream/promises'
import { setImmediate } from 'node:timers/promises'
import { browseMessages, exportBatches, messageFilters, messageQuery } from './message-browser.mjs'
import { createServer } from 'node:http'
import { db, accountMailQueue, claudeSiteAnalytics, mailQueue, messages, sessions, users, STATUSES } from './db.mjs'
import {
  createRateLimiter,
  newSessionToken,
} from './auth.mjs'
import { contactEmailJobs, mailConfigured, sendMail } from './mail.mjs'
import { createMailWorker } from './mail-worker.mjs'
import { BUDGETS } from './budgets.mjs'
import { claudeAnalyticsClient, claudeAnalyticsPage, serviceStatusPage } from './claude-analytics-page.mjs'
import { openGeoIp } from './geoip.mjs'
import {
  CSP,
  csv,
  messagesPage,
} from './pages.mjs'

const PORT = Number(process.env.PORT ?? 8091)
const HOST = process.env.HOST ?? '127.0.0.1'
/** Setați DANEN_HTTPS=1 după activarea TLS: cookie-ul primește atunci și flagul Secure. */
const HTTPS = process.env.DANEN_HTTPS === '1'
const USER_COOKIE = 'danen_user'
const CLAUDE_ANALYTICS_ADMIN = 'moldovanlux@gmail.com'
const claudeGeoIp = openGeoIp(process.env.CLAUDE_GEOIP_DB ?? '/var/lib/danen/geoip/city.mmdb')
const claudeVisitLimit = createRateLimiter({ max:120, windowMs:5 * 60_000 })
const accountMailWorker = createMailWorker({ queue: accountMailQueue, sendMail, isConfigured: () => mailConfigured })
const mailWorker = createMailWorker({ queue: mailQueue, sendMail, isConfigured: () => mailConfigured })

if (users.adminCount() === 0) {
  console.warn('[danen-api] Nu există niciun cont de administrator. Rulați: npm run admin:set -- <email>')
}

const contactLimit = createRateLimiter({ max: 5, windowMs: 10 * 60_000 })

/**
 * Adresa clientului, pentru limitarea de rată.
 *
 * `X-Forwarded-For` NU este de încredere: nginx adaugă adresa reală la finalul
 * valorii trimise de client (`$proxy_add_x_forwarded_for`), deci începutul
 * listei este scris de vizitator. Cine citea primul element putea ocoli complet
 * limitarea schimbând antetul la fiecare cerere. `X-Real-IP` este setat de
 * nginx din `$remote_addr` și suprascrie orice trimite clientul.
 */
const clientIp = (req) =>
  String(req.headers['x-real-ip'] ?? '').trim() ||
  req.socket.remoteAddress ||
  'necunoscut'

/** Corp peste limită: semnalizat separat, ca să răspundem 413, nu 400 sau 500. */
class BodyTooLarge extends Error {}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        // Oprim citirea, dar lăsăm socketul viu cât să apuce răspunsul.
        req.pause()
        reject(new BodyTooLarge('corp prea mare'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...headers,
  })
  res.end(body)
}

/**
 * Paginile randate aici își poartă propria politică de securitate. nginx nu
 * adaugă una peste ele: două antete CSP înseamnă că browserul le aplică pe
 * amândouă, iar intersecția lor ar bloca administrarea.
 */
const html = (res, status, body, headers = {}) =>
  send(res, status, body, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CSP,
    ...headers,
  })

const json = (res, status, data, headers = {}) =>
  send(res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  })

const redirect = (res, location, headers = {}) => {
  res.writeHead(302, { Location: location, ...headers })
  res.end()
}

function cookies(req) {
  return Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim().split('='))
      .filter(([key]) => key)
      .flatMap(([key, ...rest]) => {
        try {
          return [[key, decodeURIComponent(rest.join('='))]]
        } catch {
          // Un cookie deteriorat este ignorat, fără a invalida celelalte cookie-uri.
          return []
        }
      }),
  )
}

const cookieFor = (name, token, maxAge, path) =>
  `${name}=${token}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}` +
  (HTTPS ? '; Secure' : '')

const userCookie = (token, maxAge) => cookieFor(USER_COOKIE, token, maxAge, '/')

/** Contul autentificat, dacă sesiunea este validă. */
function currentUser(req) {
  const session = sessions.get(cookies(req)[USER_COOKIE])
  if (session?.kind !== 'user' || !session.user_id) return null
  const user = users.byId(session.user_id)
  return user?.email_verified_at ? user : null
}

/** Administrarea e o permisiune a contului, nu o autentificare separată. */
const isAdmin = (req) => currentUser(req)?.role === 'admin'

/** Sesiunile de administrator sunt scurte; cele de client, lungi. */
function startSession(res, account, target) {
  sessions.prune()
  const token = newSessionToken()
  const admin = account.role === 'admin'
  const hours = admin ? 12 : 720
  sessions.create(token, { kind: 'user', userId: account.id, hours })
  return redirect(res, target ?? (admin ? '/admin' : '/cont'), {
    'Set-Cookie': userCookie(token, hours * 3600),
  })
}

/**
 * Cererile care schimbă starea trebuie să vină din propria origine.
 * Împreună cu SameSite=Strict, acoperă CSRF fără token separat.
 *
 * Ordinea verificărilor: `Origin` când există, altfel `Sec-Fetch-Site`, pe care
 * browserele îl trimit chiar și când omit `Origin`. Cererile fără niciunul
 * (curl, scripturi) sunt acceptate: nu au cookie-uri de furat, deci nu sunt CSRF.
 *
 * `Origin: null` apare la formularele de pe paginile de cont: ele trimit
 * `Referrer-Policy: no-referrer`, ca tokenurile din adresă să nu ajungă în jurnale,
 * iar cu această politică browserele trimit `null` chiar și pentru propria origine.
 * Valoarea `null` vine însă și din iframe-uri izolate sau din redirecționări străine,
 * deci este acceptată numai când browserul confirmă separat `Sec-Fetch-Site: same-origin`.
 */
function sameOrigin(req) {
  const origin = req.headers.origin
  if (origin === 'null') return req.headers['sec-fetch-site'] === 'same-origin'
  if (origin) {
    try {
      return new URL(origin).origin === (HTTPS ? 'https://' : 'http://') + req.headers.host
    } catch {
      return false
    }
  }

  const site = req.headers['sec-fetch-site']
  if (site) return site === 'same-origin' || site === 'none'

  return true
}

const clean = (value, max) => String(value ?? '').trim().slice(0, max)
const MESSAGE_MAX_LENGTH = 5000

function validate(payload) {
  const values = {
    name: clean(payload.name, 120),
    email: clean(payload.email, 200),
    organisation: clean(payload.organisation, 160),
    topic: clean(payload.topic, 120),
    // Opțional; acceptat doar dintr-o listă fixă, ca în notificare să nu ajungă text liber.
    budget: clean(payload.budget, 40),
    // Mesajul se păstrează integral; depășirea limitei este o eroare de validare.
    message: String(payload.message ?? ''),
  }

  const errors = []
  if (values.name.length < 2) errors.push('name')
  if (!/^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]{2,}$/.test(values.email)) errors.push('email')
  if (values.message.trim().length < 20 || values.message.length > MESSAGE_MAX_LENGTH) {
    errors.push('message')
  }
  if (values.budget && !BUDGETS.some((budget) => budget.value === values.budget)) errors.push('budget')

  return { values, errors }
}

async function* exportCsv() {
  yield csv([])
  for (const batch of exportBatches()) {
    yield csv(batch, false)
    await setImmediate()
  }
}

const server = createServer(async (req, res) => {
  // ServerResponse already suppresses the body for an original HEAD request.
  const head = req.method === 'HEAD'
  if (head) req.method = 'GET'
  try {
    let url
    try {
      url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`)
    } catch {
      return send(res, 400, 'Adresă invalidă.')
    }
    const path = url.pathname
    const ip = clientIp(req)

    if (path === '/api/health' && req.method === 'GET') {
      db.prepare('SELECT 1').get()
      return send(res, 200, JSON.stringify({ status:'ok', release:process.env.DANEN_RELEASE_ID ?? 'working-tree' }), {
        'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' })
    }

    // ── API public ───────────────────────────────────────────────────────────
    if (path === '/api/contact' && req.method === 'POST') {
      if (!contactLimit(ip)) {
        return json(res, 429, { error: 'Prea multe mesaje. Reîncercați mai târziu.' })
      }

      // Citit în afara try-ului de mai jos: un corp prea mare trebuie să ajungă
      // la tratarea generală (413), nu să fie raportat ca JSON invalid.
      const raw = await readBody(req)

      let payload
      try {
        payload = JSON.parse(raw)
      } catch {
        return json(res, 400, { error: 'Corp invalid.' })
      }

      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        return json(res, 400, { error: 'Corp invalid.' })
      }

      const invalidTypes = ['name', 'email', 'organisation', 'topic', 'budget', 'message', 'website', 'language', 'requestId']
        .filter((field) => payload[field] !== undefined && typeof payload[field] !== 'string')
      if (invalidTypes.length) {
        return json(res, 422, { error: 'Câmpurile trebuie să conțină text.', fields: invalidTypes })
      }

      // Capcana pentru roboți: răspundem cu succes, dar nu salvăm nimic.
      if (clean(payload.website, 10)) return json(res, 200, { ok: true })

      const { values, errors } = validate(payload)
      if (payload.requestId !== undefined && !/^[0-9a-f]{32}$/.test(payload.requestId)) errors.push('requestId')
      if (payload.language !== undefined && !['ro', 'en'].includes(payload.language)) errors.push('language')
      if (errors.length) {
        return json(res, 422, {
          error: values.message.length > MESSAGE_MAX_LENGTH
            ? 'Mesajul poate avea cel mult 5.000 de caractere.'
            : 'Date invalide.',
          fields: errors,
        })
      }

      const account = currentUser(req)
      const result = messages.addWithNotifications({ ...values, requestId: payload.requestId }, account?.id ?? null,
        contactEmailJobs(values, { fromAccount: account?.email, language: payload.language }))
      if (result.conflict) return json(res, 409, { error: 'Identificatorul aparține altei cereri.' })
      if (result.duplicate) return json(res, 200, { ok: true })
      // Mesajul și cele două notificări sunt deja persistate înainte de răspuns.
      mailWorker.wake()

      return json(res, 201, { ok: true })
    }

    if (path === '/analytics/visit' && req.method === 'POST') {
      res.setHeader('Cache-Control', 'no-store')
      if (!sameOrigin(req)) return send(res, 403, 'Origine respinsă.')
      if (!claudeVisitLimit(ip)) return send(res, 429, 'Prea multe cereri.')
      let payload
      try { payload = JSON.parse(await readBody(req, 2048)) } catch { return send(res, 400, 'Corp invalid.') }
      const route = typeof payload?.route === 'string' ? payload.route : ''
      if (!/^(start|ghid|manual|inscriere|skilluri|glosar|ajutor|test|diploma|m[1-7]|lectie-[1-9][0-9]{0,2})$/.test(route) || isIP(ip) === 0) {
        return send(res, 400, 'Vizită invalidă.')
      }
      claudeSiteAnalytics.recordVisit(ip, route)
      return send(res, 204, '')
    }

    if (path === '/internal/claude-analytics/payment' && req.method === 'POST') {
      res.setHeader('Cache-Control', 'no-store')
      const local = req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::ffff:127.0.0.1'
      const supplied = Buffer.from(String(req.headers['x-analytics-secret'] ?? ''))
      const expected = Buffer.from(process.env.CLAUDE_ANALYTICS_SHARED_SECRET ?? '')
      if (!local || expected.length < 48 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return send(res, 403, 'Interzis.')
      }
      let payload
      try { payload = JSON.parse(await readBody(req, 1024)) } catch { return send(res, 400, 'Corp invalid.') }
      if (typeof payload?.ip !== 'string' || isIP(payload.ip) === 0) return send(res, 400, 'IP invalid.')
      claudeSiteAnalytics.recordPayment(payload.ip)
      return send(res, 204, '')
    }

    // ── Administrare (necesită un cont cu rol de administrator) ──────────────
    if (path === '/admin/logout' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Origine respinsă.')
      sessions.destroy(cookies(req)[USER_COOKIE])
      return redirect(res, '/', { 'Set-Cookie': userCookie('', 0) })
    }

    if (path.startsWith('/admin')) {
      if (!isAdmin(req)) {
        if (req.method !== 'GET') return send(res, 403, 'Nu aveți dreptul.')
        // Autentificat, dar fără rolul necesar: îl trimitem în contul lui.
        // A-l trimite la autentificare ar produce o buclă.
        if (currentUser(req)) return redirect(res, '/cont')
        const next = path === '/admin/claude-analytics' ? path : '/admin'
        return redirect(res, '/cont/autentificare?catre=' + encodeURIComponent(next))
      }

      if (path === '/admin/health' && req.method === 'GET') {
        try {
          const report = JSON.parse(await readFile('/var/lib/danen-monitor/status.json', 'utf8'))
          return html(res, 200, serviceStatusPage(report), { 'Cache-Control':'no-store' })
        } catch { return html(res, 503, serviceStatusPage({ ok:false, checks:{}, checkedAt:null }), { 'Cache-Control':'no-store' }) }
      }
      if (path.startsWith('/admin/claude-analytics')) {
        const user = currentUser(req)
        if (user?.email?.toLowerCase() !== CLAUDE_ANALYTICS_ADMIN) return send(res, 403, 'Nu aveți dreptul.')
        if (path === '/admin/claude-analytics/link-state' && req.method === 'GET') {
          return json(res, 200, { enabled:true }, { 'Cache-Control':'private, no-store' })
        }
        if (path === '/admin/claude-analytics' && req.method === 'GET') {
          return html(res, 200, claudeAnalyticsPage(), {
            'Cache-Control':'no-store',
            'Content-Security-Policy':CSP.replace('script-src ', "script-src 'self' "),
          })
        }
        if (path === '/admin/claude-analytics.js' && req.method === 'GET') {
          return send(res, 200, claudeAnalyticsClient, {
            'Content-Type':'application/javascript; charset=utf-8',
            'Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff',
          })
        }
        if (path === '/admin/claude-analytics/visitors' && req.method === 'GET') {
          const visitors = claudeSiteAnalytics.visitors().map(visit => ({
            ...visit,
            ...((claudeGeoIp.lookup(visit.ip)) ?? {}),
          }))
          return json(res, 200, { visitors }, { 'Cache-Control':'private, no-store' })
        }
        if (path === '/admin/claude-analytics/data' && req.method === 'GET') {
          const days = Number(url.searchParams.get('days') || 90)
          if (![30, 90, 365].includes(days)) return json(res, 400, { error:'Perioadă invalidă.' })
          const secret = process.env.CLAUDE_ANALYTICS_SHARED_SECRET || ''
          if (secret.length < 48) return json(res, 503, { error:'Analytics nu este configurat.' })
          try {
            const response = await fetch(`http://127.0.0.1:3420/api/manual/analytics?days=${days}`, {
              headers:{ 'x-analytics-secret':secret },
              cache:'no-store',
              signal:AbortSignal.timeout(25000),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok || !data) return json(res, 502, { error:'Nu am putut citi datele din Stripe.' })
            return json(res, 200, data, { 'Cache-Control':'private, no-store' })
          } catch (error) {
            console.error('[danen-api] claude analytics:', error.message)
            return json(res, 502, { error:'Nu am putut citi datele din Stripe.' })
          }
        }
        return send(res, 404, 'Nu există.')
      }
      if (path === '/admin' && req.method === 'GET') {
        const user = currentUser(req)
        const listing = browseMessages(url.searchParams)
        return html(res, 200, messagesPage(listing.rows, {
          listing,
          insecure: !HTTPS,
          mailConfigured,
          claudeAnalytics:user?.email?.toLowerCase() === CLAUDE_ANALYTICS_ADMIN,
        }), {
          'Cache-Control': 'no-store',
        })
      }

      if (path === '/admin/export.csv' && req.method === 'GET') {
        res.writeHead(200, {
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="mesaje.csv"',
          'Cache-Control': 'no-store',
        })
        if (head) return res.end()
        await pipeline(exportCsv(), res)
        return
      }

      const action = path.match(/^\/admin\/messages\/(\d+)\/(read|delete|status|retry-mail)$/)
      if (action && req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, 'Origine respinsă.')
        const id = Number(action[1])

        if (action[2] === 'read') messages.markRead(id)
        else if (action[2] === 'delete') messages.remove(id)
        else if (action[2] === 'retry-mail') {
          mailQueue.retryFailed(id)
          mailWorker.wake()
        }
        else {
          const status = new URLSearchParams(await readBody(req)).get('status')
          if (STATUSES.includes(status)) messages.setStatus(id, status)
        }
        return redirect(res, '/admin' + messageQuery(messageFilters(url.searchParams)))
      }
    }

    if (await accountRoutes(req, res, { url, ip, readBody, sameOrigin, html, redirect, send,
      startSession, currentUser, userCookie, cookies, messages, wake: () => accountMailWorker.wake() })) return

    return send(res, 404, 'Nu există.')
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      send(res, 413, 'Corp prea mare.')
      // Restul corpului nu ne interesează; închidem după ce pleacă răspunsul.
      res.on('finish', () => req.destroy())
      return
    }
    if (res.headersSent) {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[danen-api]', error)
      return res.destroy()
    }
    console.error('[danen-api]', error)
    return send(res, 500, 'Eroare internă.')
  }
})

server.listen(PORT, HOST, () => {
  mailWorker.start()
  accountMailWorker.start()
  console.log(`[danen-api] ascult pe http://${HOST}:${PORT} · TLS declarat: ${HTTPS}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    // O expediere întreruptă va fi recuperată la expirarea rezervării din coadă.
    const deadline = setTimeout(() => process.exit(1), 45_000)
    deadline.unref()
    try {
      await Promise.all([new Promise((resolve) => server.close(resolve)), mailWorker.stop(), accountMailWorker.stop()])
      process.exit(0)
    } catch { process.exit(1) }
  })
}
