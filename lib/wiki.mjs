const origin = 'https://wiki.appitech.hevs.ch'

export function wikiPageUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const url = new URL(value)
  if (url.origin !== origin || url.username || url.password || !/^\/(?:doc|collection|s|share)\/[^/]+/.test(url.pathname)) return null
  return url.href
}

/** A wiki document (`/doc/…`) URL without query or hash; null for collections, shares and other hosts. */
export function wikiDocumentUrl(value) {
  const url = wikiPageUrl(value)
  if (!url) return null
  const parsed = new URL(url)
  return /^\/doc\/[^/]+$/.test(parsed.pathname) ? parsed.origin + parsed.pathname : null
}

/** The project's Features page: its explicit link, else a pinned page whose slug starts with `features-`. */
export function featuresPageFor(project) {
  if (project?.featuresPage) return wikiDocumentUrl(project.featuresPage)
  for (const page of Array.isArray(project?.wikiPages) ? project.wikiPages : []) {
    const url = wikiDocumentUrl(page)
    if (url && /^\/doc\/features-/i.test(new URL(url).pathname)) return url
  }
  return null
}

export function wikiSearchUrl(name) {
  const url = new URL('/search', origin)
  url.searchParams.set('q', name)
  return url.href
}

export function pinnedWikiPages(values) {
  if (!Array.isArray(values)) throw new Error('Enter one wiki page URL per line.')
  const links = new Set()
  for (const value of values) {
    const url = wikiPageUrl(value)
    if (!url) throw new Error('Use an HTTPS Appitech wiki document, collection or shared-page URL for each entry.')
    links.add(url)
  }
  return [...links]
}

export function projectWikiPages(pins, tasks) {
  const links = new Set((Array.isArray(pins) ? pins : []).map(wikiPageUrl).filter(Boolean))
  for (const task of tasks) {
    for (const text of [task.gitlab?.description, task.notes]) {
      if (typeof text !== 'string') continue
      for (const [match] of text.matchAll(/https:\/\/wiki\.appitech\.hevs\.ch\/[^\s<>"'`\])]+/gi)) {
        const url = wikiPageUrl(match.replace(/[.,;:!?]+$/, ''))
        if (url) links.add(url)
      }
    }
  }
  return [...links].map((url) => {
    const path = new URL(url).pathname.split('/').filter(Boolean)
    let slug = path.at(-1)
    try { slug = decodeURIComponent(slug) } catch { /* Keep a malformed escape readable as-is. */ }
    const title = slug.replace(/-[a-zA-Z0-9]{10,15}$/, '').replace(/[-_]+/g, ' ')
    return { url, title: title.charAt(0).toUpperCase() + title.slice(1) }
  })
}
