import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllEnvs()
})

it('ignoră răspunsul întârziat după schimbarea perioadei și ascunde totalurile la eroare', async () => {
  vi.stubEnv('DANEN_DB', ':memory:')
  const { claudeAnalyticsClient, claudeAnalyticsPage } = await import('./claude-analytics-page.mjs')
  document.body.innerHTML = new DOMParser().parseFromString(claudeAnalyticsPage(), 'text/html').body.innerHTML
  const get = id => document.getElementById(id)
  const pending = new Map()
  const fetch = (url, { signal }) => {
    if (url.endsWith('visitors')) return Promise.resolve(Response.json({ visitors: [] }))
    // Simulează un răspuns care sosește chiar dacă anularea a fost deja cerută.
    return new Promise(resolve => pending.set(url.split('=')[1], { resolve, signal }))
  }
  const choose = days => {
    get('days').value = days
    get('days').dispatchEvent(new Event('change'))
  }
  const finish = async (days, status = 200) => {
    pending.get(days).resolve(Response.json({
      days: Number(days), generatedAt: new Date().toISOString(), daily: [],
      summary: { paid: Number(days), conversionPercent: 1, checkouts: 10, open: 0, expired: 0,
        grossCents: 500, netCents: 500, refundedCents: 0 },
    }, { status }))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  new Function('document', 'fetch', claudeAnalyticsClient)(document, fetch)
  choose('365')
  choose('30')
  expect(pending.get('365').signal.aborted).toBe(true)
  await finish('90')
  expect(get('refresh').disabled).toBe(true)
  await finish('30')
  await finish('365')
  expect(get('range').textContent).toContain('Ultimele 30 de zile')
  expect(get('paid').textContent).toBe('30')
  expect(get('sales-report').hidden).toBe(false)
  expect(get('refresh').disabled).toBe(false)
  choose('90')
  expect(get('sales-report').hidden).toBe(true)
  await finish('90', 502)
  expect(get('sales-report').hidden).toBe(true)
  expect(get('error').hidden).toBe(false)
})
