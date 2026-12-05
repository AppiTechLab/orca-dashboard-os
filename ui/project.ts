// The project page: where one project stands, and its features from the wiki Features page.
// Pure rendering; ui/app.ts supplies the data, the helpers and the actions.
import type { Feature, FeatureGroup, FeaturesResult } from '../lib/outline.mjs'

export type PageHelpers = {
  esc: (s: unknown) => string
  rel: (at: number | null | undefined) => string
  abs: (at: number) => string
  icon: (name: string, size?: number) => string
}

export type ProjectHeader = {
  name: string
  spaceId: string | null
  spaceName: string
  status: string
  phase: string
  goal: string
  done: number
  total: number
  next: string
  touchedAt: number
  featuresPage: string | null
  gitlabUrl: string | null
  orcaProjectId: string | null
  running: boolean
}

const STATE_LABEL: Record<string, string> = { '💡': 'Idea', '🔧': 'On a branch', '🔀': 'Merged', '🚀': 'In a release' }

export function renderProjectHeader(p: ProjectHeader, features: FeaturesResult | null, loading: boolean, h: PageHelpers): string {
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0
  const status = p.status[0].toUpperCase() + p.status.slice(1)
  const links = [
    p.featuresPage ? `<a href="${h.esc(p.featuresPage)}" data-act="wiki-open">Features page</a>` : '',
    p.gitlabUrl ? `<a href="${h.esc(p.gitlabUrl)}" data-act="external-link">GitLab</a>` : '',
    p.orcaProjectId ? `<button class="btn sm ghost" data-act="project-open" data-id="${h.esc(p.orcaProjectId)}">${h.icon('open', 14)}Open in Orca</button>` : ''
  ].filter(Boolean)
  const updated = loading ? 'Updating…' : features?.fetchedAt ? `Updated <span title="${h.esc(h.abs(features.fetchedAt))}">${h.esc(h.rel(features.fetchedAt))}</span>` : ''
  return `<section class="project-head" aria-labelledby="project-title">
    <div class="title-row">
      <div>
        <div class="eyebrow"><span class="dot ${h.esc(p.spaceId || '')}"></span>${h.esc(p.spaceName)} · ${h.esc(status)}${p.phase ? ` · ${h.esc(p.phase)}` : ''}</div>
        <h1 id="project-title">${h.esc(p.name)}</h1>
        ${p.goal ? `<p class="goal">${h.esc(p.goal)}</p>` : ''}
      </div>
      <div class="tools">
        <span class="meta">${updated}</span>
        <button class="icon-btn" data-act="features-refresh" data-key="features-refresh" aria-label="Refresh" title="Refresh" ${loading ? 'disabled' : ''}>${h.icon('refresh')}</button>
      </div>
    </div>
    <div class="bar ${h.esc(p.spaceId || '')}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${h.esc(p.name)} progress"><i style="width:${pct}%"></i></div>
    <div class="meta"><span>${p.done}/${p.total} tasks done</span>${p.next ? `<span class="sep"></span><span><b>Next</b> ${h.esc(p.next)}</span>` : ''}${p.touchedAt ? `<span class="sep"></span><span title="${h.esc(h.abs(p.touchedAt))}">touched ${h.esc(h.rel(p.touchedAt))}</span>` : ''}${p.running ? '<span class="live">Agent working</span>' : ''}</div>
    ${links.length ? `<div class="links">${links.join('')}</div>` : ''}
  </section>`
}

function featureRow(f: Feature, h: PageHelpers): string {
  const label = f.state ? STATE_LABEL[f.state] : undefined
  const state = f.state && label ? `<span title="${h.esc(label)}" aria-label="${h.esc(label)}">${h.esc(f.state)}</span>` : '—'
  const name = f.url ? `<a href="${h.esc(f.url)}" data-act="wiki-open">${h.esc(f.name)}</a>` : h.esc(f.name)
  const issue = f.issueUrl ? `<a href="${h.esc(f.issueUrl)}" data-act="external-link">${h.esc(f.issueLabel || 'Issue')}</a>` : ''
  return `<tr${f.done ? ' class="done"' : ''}><td class="state">${state}</td><td class="name">${name}</td><td class="desc">${h.esc(f.description)}</td><td class="issue">${issue}</td></tr>`
}

function featureTable(g: FeatureGroup, h: PageHelpers): string {
  const note = g.note ? ` <span class="group-note">${g.noteUrl ? `<a href="${h.esc(g.noteUrl)}" data-act="external-link">${h.esc(g.note)}</a>` : h.esc(g.note)}</span>` : ''
  return `<table class="features">
    <caption><span class="group-title">${h.esc(g.title || 'Features')}</span>${note}</caption>
    <thead><tr><th scope="col">State</th><th scope="col">Feature</th><th scope="col">Description</th><th scope="col">Issue</th></tr></thead>
    <tbody>${g.features.map((f) => featureRow(f, h)).join('')}</tbody>
  </table>`
}

export function renderFeatures(result: FeaturesResult | null, loading: boolean, h: PageHelpers): string {
  if (!result) return loading ? '<div class="skeleton"></div>' : ''
  if (!result.page) return '<div class="banner">No Features page linked. Add its wiki link in the project editor (Wiki Features page).</div>'
  const notices: string[] = []
  const copy = result.stale ? `Showing the copy from ${h.esc(result.fetchedAt ? h.abs(result.fetchedAt) : 'earlier')}: ` : ''
  if (result.needsToken) {
    notices.push(`<div class="banner">${copy}${h.esc(result.error)} <a href="${h.esc(result.page)}" data-act="wiki-open">Open the Features page</a></div>`)
  } else if (result.stale && result.error) {
    notices.push(`<div class="banner">Showing the copy from ${h.esc(result.fetchedAt ? h.abs(result.fetchedAt) : 'earlier')}: ${h.esc(result.error)}</div>`)
  } else if (result.error) {
    notices.push(`<div class="banner">${h.esc(result.error)}</div>`)
  }
  if (!result.groups.length && !result.error) notices.push(`<div class="banner">No feature lines found on ${h.esc(result.title || 'the Features page')}.</div>`)
  return notices.join('') + result.groups.map((g) => featureTable(g, h)).join('')
}
