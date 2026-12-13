import { useOutletContext } from 'react-router-dom'
import { useLanguage } from '../hooks/useLanguage'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
} from 'react'
import { Link } from './LocalizedLink'
import { budgets, company, services } from '../content/site'
import {
  mailtoHref,
  MESSAGE_MAX_LENGTH,
  MESSAGE_TOO_LONG,
  validate,
  type ContactDraft,
  type ContactErrors as Errors,
  type ContactValues as Values,
} from '../lib/contact'
import { CONTACT_TIMEOUT_MS, contactFailureMessages, sendContact, type ContactFailure } from '../lib/contact-request'

/**
 * Ținta formularului. Implicit `/api/contact`, serviciul propriu care salvează
 * mesajul în baza de date (vezi `server/`). Se poate schimba din `.env`.
 * Dacă valoarea este goală, formularul rulează demonstrativ și NU trimite nimic.
 */
function getEndpoint(): string | undefined {
  const value = import.meta.env.VITE_CONTACT_ENDPOINT
  return value ? String(value) : undefined
}

type Status =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'sent' }
  | { kind: 'demo'; payload: Values }
  | { kind: 'error'; reason: ContactFailure; fields?: Errors }

const EMPTY: Values = {
  name: '',
  email: '',
  organisation: '',
  topic: services[0].title,
  budget: '',
  message: '',
}

// HTML-ul static rămâne inactiv chiar dacă încărcarea bundle-ului eșuează.
const subscribe = () => () => {}

export default function ContactForm() {
  const { t, language } = useLanguage()
  const ready = useSyncExternalStore(subscribe, () => true, () => false)
  const localDraft = useState<ContactDraft>()
  const [draft, setDraft] = useOutletContext<typeof localDraft | null>() ?? localDraft
  const values = draft?.values ?? EMPTY
  const [errors, setErrors] = useState<Errors>({})
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const formRef = useRef<HTMLFormElement>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  const requestRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    requestRef.current?.abort()
    requestRef.current = null
  }, [])

  useEffect(() => {
    if (status.kind !== 'error') return
    const field = Object.keys(status.fields ?? {})[0]
    const target = field ? formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`) : null
    const focusTarget = target ?? statusRef.current
    focusTarget?.focus()
  }, [status])

  const update = (field: keyof Values) => (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const value = event.target.value
    setDraft({ values: { ...values, [field]: value } })
    if (status.kind === 'sent' || status.kind === 'demo') setStatus({ kind: 'idle' })
    setErrors((previous) => ({
      ...previous,
      [field]: field === 'message' && value.length > MESSAGE_MAX_LENGTH
        ? MESSAGE_TOO_LONG
        : undefined,
    }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || requestRef.current) return

    // Capcană pentru roboți: dacă este completată, ne oprim în tăcere.
    const honeypot = new FormData(event.currentTarget).get('website')
    if (typeof honeypot === 'string' && honeypot.length > 0) return

    const nextErrors = validate(values)
    setErrors(nextErrors)

    const firstInvalid = Object.keys(nextErrors)[0]
    if (firstInvalid) {
      setStatus({ kind: 'idle' })
      formRef.current
        ?.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)
        ?.focus()
      return
    }

    const endpoint = getEndpoint()
    if (!endpoint) {
      // Fără endpoint configurat nu pretindem că mesajul a fost trimis.
      setStatus({ kind: 'demo', payload: values })
      return
    }

    // O reîncercare fără editări folosește aceeași cheie, inclusiv după navigare.
    const requestId = draft?.requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('')
    setDraft({ values, requestId })
    const controller = new AbortController()
    requestRef.current = controller
    setStatus({ kind: 'pending' })
    try {
      const result = await sendContact(endpoint, { ...values, requestId, language }, controller.signal)
      if (requestRef.current !== controller || result.kind === 'cancelled') return
      setStatus(result)
      if (result.kind === 'sent') setDraft(undefined)
      else setErrors(result.fields ?? {})
    } finally {
      if (requestRef.current === controller) requestRef.current = null
    }
  }

  const pending = status.kind === 'pending'
  const endpoint = getEndpoint()

  return (
    <div className="stack" style={{ '--flow': 'var(--s-5)' } as CSSProperties}>
      {!endpoint && (
        <p className="notice">
          <strong>{t("Formular în mod demonstrativ.")}</strong>{t(" Nu este configurat niciun serviciu de trimitere, așa că mesajul nu pleacă nicăieri. Validarea funcționează, iar după completare primiți un link care deschide mesajul în clientul dumneavoastră de e-mail. Pentru trimitere reală, setați")}{' '}
          <code>{t("VITE_CONTACT_ENDPOINT")}</code>.
        </p>
      )}

      {!ready && (
        <p className="notice">
          {t('Dacă formularul nu se activează, scrieți direct la')}{' '}
          <a href={`mailto:${company.email}`}>{company.email}</a>.
        </p>
      )}
      <form className="form" method="post" onSubmit={handleSubmit} ref={formRef} aria-busy={pending} noValidate>
        <div className="field-row">
          <div className="field">
            <label className="field__label" htmlFor="name">{t("Nume și prenume")}</label>
            <input
              id="name"
              name="name"
              disabled={!ready || pending}
              autoComplete="name"
              value={values.name}
              onChange={update('name')}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'name-error' : undefined}
              required
            />
            {errors.name && (
              <p className="field__error" id="name-error">
                {t(errors.name)}
              </p>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="email">{t("E-mail")}</label>
            <input
              id="email"
              name="email"
              disabled={!ready || pending}
              type="email"
              autoComplete="email"
              value={values.email}
              onChange={update('email')}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'email-error' : undefined}
              required
            />
            {errors.email && (
              <p className="field__error" id="email-error">
                {t(errors.email)}
              </p>
            )}
          </div>
        </div>

        <div className="field-row">
          <div className="field">
            <label className="field__label" htmlFor="organisation">{t("Organizație ")}<span className="muted">{t("(opțional)")}</span>
            </label>
            <input
              id="organisation"
              name="organisation"
              disabled={!ready || pending}
              autoComplete="organization"
              value={values.organisation}
              onChange={update('organisation')}
              aria-invalid={Boolean(errors.organisation)}
              aria-describedby={errors.organisation ? 'organisation-error' : undefined}
            />
            {errors.organisation && <p className="field__error" id="organisation-error">{t(errors.organisation)}</p>}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="topic">{t("Subiect")}</label>
            <select
              id="topic"
              name="topic"
              disabled={!ready || pending}
              value={values.topic}
              onChange={update('topic')}
              aria-invalid={Boolean(errors.topic)}
              aria-describedby={errors.topic ? 'topic-error' : undefined}
            >
              {services.map((service) => (
                <option key={service.id} value={service.title}>
                  {t(service.title)}
                </option>
              ))}
              <option value="Altceva">{t("Altceva")}</option>
            </select>
            {errors.topic && <p className="field__error" id="topic-error">{t(errors.topic)}</p>}
          </div>
        </div>

        <div className="field field--half">
          <label className="field__label" htmlFor="budget">{t("Buget orientativ ")}<span className="muted">{t("(opțional)")}</span>
          </label>
          <select
            id="budget"
            name="budget"
            disabled={!ready || pending}
            value={values.budget}
            onChange={update('budget')}
            aria-invalid={Boolean(errors.budget)}
            aria-describedby={errors.budget ? 'budget-hint budget-error' : 'budget-hint'}
          >
            <option value="">{t("Nu precizez")}</option>
            {budgets.map((budget) => (
              <option key={budget.value} value={budget.value}>
                {t(budget.label)}
              </option>
            ))}
          </select>
          <p className="field__hint" id="budget-hint">{t("Ne ajută să propunem o soluție potrivită de la început.")}</p>
          {errors.budget && <p className="field__error" id="budget-error">{t(errors.budget)}</p>}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="message">{t("Despre ce este vorba")}</label>
          <p className="field__hint" id="message-hint">{t("Ce proces vă consumă timp astăzi, cine îl folosește și ce sisteme sunt implicate. Detaliile ajută la un răspuns concret. Minimum 20 și maximum 5.000 de caractere.")}</p>
          <textarea
            id="message"
            name="message"
            disabled={!ready || pending}
            value={values.message}
            onChange={update('message')}
            aria-invalid={Boolean(errors.message)}
            aria-describedby={
              errors.message
                ? 'message-hint message-count message-error'
                : 'message-hint message-count'
            }
            required
          />
          <p className="field__hint" id="message-count">
            {values.message.length} / {MESSAGE_MAX_LENGTH}{t(" caractere")}</p>
          {errors.message && (
            <p className="field__error" id="message-error">
              {t(errors.message)}
            </p>
          )}
        </div>

        <div className="honeypot" aria-hidden="true">
          <label htmlFor="website">{t("Nu completați acest câmp")}</label>
          <input id="website" name="website" disabled={!ready} tabIndex={-1} autoComplete="off" />
        </div>

        <div className="form__submit">
          <button type="submit" className="btn btn--primary" disabled={!ready || pending}>
            {t(pending ? 'Se trimite…' : 'Trimite mesajul')}
          </button>
          <span className="mono-sm" style={{ alignSelf: 'center' }}>{t("Răspundem în maximum două zile lucrătoare.")}</span>
        </div>
        <p className="field__hint">{t("Folosim datele doar pentru a răspunde solicitării. Detalii în")}{' '}
          <Link to="/confidentialitate">{t("nota de confidențialitate")}</Link>.
        </p>
      </form>

      <div role="status" aria-live="polite" aria-atomic="true" tabIndex={-1} ref={statusRef}>
        {pending && (
          <p className="notice">{t('Se trimite mesajul. Așteptăm confirmarea cel mult {seconds} secunde.', { seconds: CONTACT_TIMEOUT_MS / 1000 })}</p>
        )}
        {status.kind === 'sent' && (
          <p className="notice notice--ok">
            <strong>{t("Mesaj trimis.")}</strong>{t(" Vă răspundem pe adresa indicată.")}</p>
        )}

        {status.kind === 'demo' && (
          <p className="notice">
            <strong>{t("Datele sunt valide, dar mesajul nu a fost trimis")}</strong>{t(" — formularul rulează în mod demonstrativ.")}{' '}
            <a href={mailtoHref(status.payload, t)}>{t("Deschideți mesajul în clientul de e-mail")}</a>{' '}{t("sau scrieți direct la")}{' '}
            <a href={`mailto:${company.email}`}>{t(company.email)}</a>.
          </p>
        )}

        {status.kind === 'error' && (
          <p className="notice notice--error">
            <strong>{t('Trimiterea nu a fost confirmată.')}</strong>{' '}
            {t(contactFailureMessages[status.reason], { seconds: CONTACT_TIMEOUT_MS / 1000 })}{' '}
            {t('Datele completate au fost păstrate.')}{' '}
            <a href={mailtoHref(values, t)}>{t('Deschideți mesajul în clientul de e-mail')}</a>.
          </p>
        )}
      </div>
    </div>
  )
}
