// @vitest-environment node
import { expect, it } from 'vitest'
import { BUDGETS, budgetLabel } from './budgets.mjs'
import { budgets } from '../src/content/site.ts'
import { english } from '../src/content/english.ts'

it('folosește aceleași intervale de buget în formular și pe server', () => {
  expect(budgets.map(({ value, label }) => ({ value, label }))).toEqual(BUDGETS)
  expect(new Set(BUDGETS.map((budget) => budget.value)).size).toBe(BUDGETS.length)
})

it('are traducere în engleză pentru fiecare interval', () => {
  for (const { label } of BUDGETS) expect(english[label], label).toBeTruthy()
})

it('dă eticheta numai pentru valorile cunoscute', () => {
  expect(budgetLabel('3000-10000')).toBe('3.000–10.000 €')
  expect(budgetLabel('')).toBe('')
  expect(budgetLabel('1 milion')).toBe('')
})
