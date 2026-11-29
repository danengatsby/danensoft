import { useLanguage } from '../hooks/useLanguage'
import { Link } from './LocalizedLink'
import { ArrowRight } from './Icons'
import { projects, type Project } from '../content/site'

const published = projects.filter((project): project is Project & { href: string; preview: string } =>
  project.kind === 'real' && Boolean(project.href && project.preview))

const nameOf = (project: Project) => project.title.split(' — ')[0]
const subtitleOf = (project: Project) => project.title.split(' — ').slice(1).join(' — ')

/**
 * Dovada de lângă titlul paginii principale: primul proiect publicat, cu captura
 * reală, urmat de celelalte proiecte. Pe telefon apare imediat după text, deci
 * vizitatorul vede o lucrare reală înainte de lista de servicii.
 */
export default function HeroShowcase() {
  const { t } = useLanguage()
  const [featured, ...others] = published
  if (!featured) return null
  const featuredName = nameOf(featured)

  return (
    <aside className="hero-showcase" aria-label={t('Proiecte realizate de Dan Enache')}>
      <Link
        to={`/proiecte/${featured.id}`}
        className="hero-showcase__feature"
        aria-label={t('Vezi studiul de caz: {name}', { name: featuredName })}
      >
        <div className="hero-showcase__window">
          <div className="hero-showcase__bar" aria-hidden="true">
            <i /><i /><i />
            <span>{new URL(featured.href).hostname}</span>
          </div>
          <img
            src={featured.preview}
            alt={t('Captură din {name}', { name: featuredName })}
            width="1200"
            height="780"
            fetchPriority="high"
          />
        </div>
        <div className="hero-showcase__caption">
          <span className="hero-showcase__label">{t('Proiect real')} · {t(featured.category)}</span>
          <strong>{t(featuredName)}</strong>
          <span className="hero-showcase__subtitle">{t(subtitleOf(featured))}</span>
          <span className="hero-showcase__action">{t('Studiu de caz')}<ArrowRight /></span>
        </div>
      </Link>

      {others.length > 0 && (
        <ul className="hero-showcase__more">
          {others.map((project) => {
            const name = nameOf(project)
            return (
              <li key={project.id}>
                <Link to={`/proiecte/${project.id}`} aria-label={t('Vezi studiul de caz: {name}', { name })}>
                  <img src={project.preview} alt="" width="1200" height="780" loading="lazy" />
                  <span><strong>{t(name)}</strong><small>{t(project.category)}</small></span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
