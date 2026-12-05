// Reads a project's wiki Features page (Outline) and turns its task lines into table rows.
// The API token comes from DASH_OUTLINE_TOKEN, is sent only to the Appitech wiki, and is never
// stored or returned.
import fs from 'node:fs'
import path from 'node:path'
import { resolveDir } from './store.mjs'
import { featuresPageFor, wikiDocumentUrl } from './wiki.mjs'

const origin = 'https://wiki.appitech.hevs.ch'
const FEATURE_LINE = /^\s*[-*] \[( |x|X)\]\s*(💡|🔧|🔀|🚀)?\s*(.*)$/u
const LINK = /\[([^\]]*)\]\(([^)\s]+)\)/g

/** Markdown inline text as plain text: links keep their label, code and emphasis lose their marks. */
function plain(text) {
  return text.replace(LINK, '$1').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\s+/g, ' ').trim()
}

function absolute(href) {
  if (href.startsWith('/')) return wikiDocumentUrl(origin + href)
  return /^https:\/\//.test(href) ? href : null
}

function parseFeatureLine(match) {
  const [, box, state, rest] = match
  let body = rest.replace(/(^|\s)#PM\/\S+/g, ' ').trim()
  let issueUrl = null
  let issueLabel = null
  const issue = /\s*·\s*\[(#\d+)\]\((https:\/\/[^)\s]+)\)\s*$/.exec(body)
  if (issue) {
    issueLabel = issue[1]
    issueUrl = issue[2]
    body = body.slice(0, issue.index).trim()
  }
  const dash = body.indexOf(' — ')
  const head = dash === -1 ? body : body.slice(0, dash)
  const detail = dash === -1 ? '' : body.slice(dash + 3)
  const description = plain(detail)
  // Taken from the raw text: `plain` strips the code marks that tell the branch from other words.
  const branch = /\bbranch\b[^`]*`([^`]+)`/i.exec(detail)?.[1].trim() || null
  const linked = /^\[\*\*(.+?)\*\*\]\(([^)\s]+)\)/.exec(head.trim())
  const bold = /\*\*(.+?)\*\*/.exec(head)
  const name = linked ? linked[1] : bold ? bold[1] : plain(head)
  return {
    state: state || null,
    name: plain(name),
    url: linked ? wikiDocumentUrl(absolute(linked[2])) : null,
    description,
    branch,
    issueUrl,
    issueLabel,
    done: box !== ' '
  }
}

/** Feature rows grouped by the page's headings, in page order; done rows last in each group. */
export function parseFeatures(markdown) {
  const groups = []
  let group = { title: '', note: null, noteUrl: null, features: [] }
  let fenced = false
  let awaitingNote = false
  const start = (title, withNote) => {
    groups.push(group)
    group = { title, note: null, noteUrl: null, features: [] }
    awaitingNote = withNote
  }
  for (const line of String(markdown || '').split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue }
    if (fenced) continue
    const heading = /^(#{2,3})\s+(.*)$/.exec(line)
    if (heading) { start(plain(heading[2]), heading[1] === '###'); continue }
    if (!line.trim()) continue
    if (awaitingNote) {
      awaitingNote = false
      const link = /^\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/.exec(line.trim())
      if (link) {
        group.note = plain(line)
        group.noteUrl = link[2]
        continue
      }
    }
    const match = FEATURE_LINE.exec(line)
    if (match && /(^|\s)#PM\/feature(\s|$)/.test(line)) group.features.push(parseFeatureLine(match))
  }
  groups.push(group)
  return groups
    .filter((g) => g.features.length)
    .map((g) => ({ ...g, features: [...g.features.filter((f) => !f.done), ...g.features.filter((f) => f.done)] }))
}

const CACHE_NAME = 'wiki-cache.json'

function cacheFile(dir) {
  return path.join(resolveDir(dir), CACHE_NAME)
}

function readCache(dir) {
  try {
    const value = JSON.parse(fs.readFileSync(cacheFile(dir), 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

function writeCache(dir, projectId, entry) {
  const file = cacheFile(dir)
  const cache = readCache(dir)
  cache[projectId] = entry
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(cache, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(temp, file)
}

const STATES = new Set(['💡', '🔧', '🔀', '🚀'])
const text = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const https = (v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : null)

/** Cached rows come from a file anyone can edit: keep only well-formed groups and safe values. */
function cleanGroups(groups) {
  if (!Array.isArray(groups)) return []
  return groups
    .filter((g) => g && typeof g === 'object' && Array.isArray(g.features))
    .map((g) => ({
      title: text(g.title),
      note: typeof g.note === 'string' ? g.note : null,
      noteUrl: https(g.noteUrl),
      features: g.features.filter((f) => f && typeof f === 'object').map((f) => ({
        state: STATES.has(f.state) ? f.state : null,
        name: text(f.name),
        url: wikiDocumentUrl(f.url),
        description: text(f.description),
        branch: typeof f.branch === 'string' && f.branch.trim() ? f.branch.trim() : null,
        issueUrl: https(f.issueUrl),
        issueLabel: typeof f.issueLabel === 'string' ? f.issueLabel : null,
        done: Boolean(f.done)
      }))
    }))
    .filter((g) => g.features.length)
}

class WikiError extends Error {}

async function fetchDocument(page, token, fetcher) {
  const urlId = /([A-Za-z0-9]{10})$/.exec(new URL(page).pathname)?.[1]
  if (!urlId) throw new WikiError('The Features page link has no wiki document id.')
  let response
  try {
    response = await fetcher(`${origin}/api/documents.info`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ id: urlId }),
      signal: AbortSignal.timeout(15_000)
    })
  } catch (error) {
    throw new WikiError(`Could not reach the wiki (${error?.name === 'TimeoutError' ? 'timed out' : error?.message || 'network error'}).`)
  }
  if (response.status === 401 || response.status === 403) throw new WikiError('The wiki refused the token: check DASH_OUTLINE_TOKEN.')
  if (response.status === 404) throw new WikiError("The Features page was not found or is not shared with the token's user.")
  if (!response.ok) throw new WikiError(`Could not reach the wiki (HTTP ${response.status}).`)
  const body = await response.json().catch(() => null)
  if (typeof body?.data?.text !== 'string') throw new WikiError('The wiki answered without the page text.')
  return { title: typeof body.data.title === 'string' ? body.data.title : null, text: body.data.text }
}

/** The project's feature rows, fresh from the wiki when possible, else the last copy marked stale. */
export async function loadFeatures(dir, project, { fetcher = fetch, env = process.env, now = Date.now } = {}) {
  const page = featuresPageFor(project)
  const empty = { page, title: null, groups: [], fetchedAt: null, stale: false, error: null, needsToken: false }
  if (!page) return empty
  const cached = readCache(dir)[project.id]
  const fallback = (error, needsToken = false) =>
    cached && cached.page === page
      ? { page, title: typeof cached.title === 'string' ? cached.title : null, groups: cleanGroups(cached.groups), fetchedAt: Number.isFinite(cached.fetchedAt) ? cached.fetchedAt : null, stale: true, error, needsToken }
      : { ...empty, error, needsToken }
  const token = env.DASH_OUTLINE_TOKEN
  if (!token) return fallback('Set DASH_OUTLINE_TOKEN to an Outline API key to read the Features page.', true)
  try {
    const doc = await fetchDocument(page, token, fetcher)
    const entry = { page, title: doc.title, groups: parseFeatures(doc.text), fetchedAt: now() }
    try {
      writeCache(dir, project.id, entry)
    } catch {
      // The cache only serves the page when the wiki is down; a fresh result still counts.
    }
    return { ...entry, stale: false, error: null, needsToken: false }
  } catch (error) {
    if (!(error instanceof WikiError)) throw error
    return fallback(error.message)
  }
}
