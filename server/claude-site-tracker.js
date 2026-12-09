(() => {
  const allowed = /^(start|ghid|manual|inscriere|skilluri|glosar|ajutor|test|diploma|m[1-7]|lectie-[1-9][0-9]{0,2})$/
  let last = ''

  const adminLink = document.querySelector('#analytics-admin-link')
  if (adminLink) {
    fetch('/admin/claude-analytics/link-state', { credentials:'same-origin', cache:'no-store' })
      .then(async response => {
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
        const data = await response.json().catch(() => null)
        if (data?.enabled === true) adminLink.hidden = false
      })
      .catch(() => {})
  }

  function report() {
    const route = location.hash.slice(1).split(/[|?=]/, 1)[0] || 'start'
    if (!allowed.test(route) || route === last) return
    last = route
    fetch('/analytics/visit', {
      method:'POST',
      headers:{ 'Content-Type':'application/json' },
      credentials:'same-origin',
      keepalive:true,
      body:JSON.stringify({ route }),
    }).catch(() => {})
  }

  document.addEventListener('DOMContentLoaded', report, { once:true })
  addEventListener('hashchange', report)
})()
