// @vitest-environment node
import { beforeAll, expect, it, vi } from 'vitest'

let csv
let messagesPage

beforeAll(async () => {
  // pages.mjs importă db.mjs; testul nu trebuie să deschidă baza de producție.
  vi.stubEnv('DANEN_DB', ':memory:')
  ;({ csv, messagesPage } = await import('./pages.mjs'))
})

const row = (overrides = {}) => ({
  id: 7, created_at: '2026-11-29T10:00:00.000Z', name: 'Ana Test', email: 'ana@example.invalid',
  organisation: 'Exemplu SRL', topic: 'Altceva', budget: '1000-3000', message: 'Mesaj de test.',
  read_at: null, status: 'primit', owner_email: null, notifications: [], ...overrides,
})

it('arată bugetul în administrare cu eticheta, nu cu valoarea internă', () => {
  const html = messagesPage([row()])
  expect(html).toContain('buget: <strong>1.000–3.000 €</strong>')
  expect(messagesPage([row({ budget: '' })])).not.toContain('buget:')
})

it('exportă bugetul în CSV după subiect', () => {
  const [header, line] = csv([row()]).replace(/^﻿/, '').trim().split('\n')
  expect(header).toBe('"id","data","nume","email","organizatie","subiect","buget","mesaj","citit_la"')
  expect(line).toContain('"Altceva","1.000–3.000 €","Mesaj de test."')
  expect(csv([row({ budget: '' })])).toContain('"Altceva","","Mesaj de test."')
})
