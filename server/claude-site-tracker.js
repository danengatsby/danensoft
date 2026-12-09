(() => {
  const allowed = /^(start|ghid|manual|inscriere|skilluri|glosar|ajutor|test|diploma|m[1-7]|lectie-[1-9][0-9]{0,2})$/
  let last = ''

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
