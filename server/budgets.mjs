/**
 * Intervalele de buget din formularul de contact. `value` este stabil: îl trimite
 * browserul și îl salvează baza. `label` apare în notificare, în administrare și
 * în exportul CSV. Lista din `src/content/site.ts` trebuie să rămână identică;
 * un test verifică asta.
 */
export const BUDGETS = [
  { value: 'sub-1000', label: 'Sub 1.000 €' },
  { value: '1000-3000', label: '1.000–3.000 €' },
  { value: '3000-10000', label: '3.000–10.000 €' },
  { value: 'peste-10000', label: 'Peste 10.000 €' },
  { value: 'nestiut', label: 'Încă nu știu' },
]

export const budgetLabel = (value) => BUDGETS.find((budget) => budget.value === value)?.label ?? ''
