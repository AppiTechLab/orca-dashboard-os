// Reads a project's wiki Features page (Outline) and turns its task lines into table rows.
import { wikiDocumentUrl } from './wiki.mjs'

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
  const description = dash === -1 ? '' : plain(body.slice(dash + 3))
  const linked = /^\[\*\*(.+?)\*\*\]\(([^)\s]+)\)/.exec(head.trim())
  const bold = /\*\*(.+?)\*\*/.exec(head)
  const name = linked ? linked[1] : bold ? bold[1] : plain(head)
  return {
    state: state || null,
    name: plain(name),
    url: linked ? wikiDocumentUrl(absolute(linked[2])) : null,
    description,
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
