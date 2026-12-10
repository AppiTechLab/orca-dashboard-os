// The project page: where one project stands, and the live work on each feature of its wiki
// Features page (workspace, merge request, issue, agent). It shows only what Orca knows and can
// do; the wiki's own text stays on the wiki.
// Pure rendering; ui/app.ts supplies the data, the helpers and the actions.
import type { FeaturesResult } from '../lib/outline.mjs'
import type { AgentState, Row, RowGroup } from '../lib/features.mjs'

export type PageHelpers = {
  esc: (s: unknown) => string
  rel: (at: number | null | undefined) => string
  abs: (at: number) => string
  icon: (name: string, size?: number) => string
}

export type ProjectHeader = {
  id: string
  name: string
  spaceId: string | null
  spaceName: string
  status: string
  phase: string
  phases: string[]
  gitlabEpics?: { label: string; url: string | null; state?: string }[]
  goal: string
  done: number
  total: number
  next: string
  taskSummary: string
  /** Pre-rendered task button with escaped title and attributes. */
  nextTaskHtml: string
  touchedAt: number
  featuresPage: string | null
  gitlabUrl: string | null
  orcaProjectId: string | null
  /** The project links at least one Orca project present in Orca. */
  canPlan: boolean
  /** The agent of the most recent workspace among the linked Orca projects. */
  planAgent: AgentState
}

/** What the project links, which rows (keys) have an agent starting and which workspaces one resuming. */
export type WorkContext = { gitlab: boolean; orca: boolean; starting: ReadonlySet<string>; resuming: ReadonlySet<string> }

const AGENT_LABEL: Record<string, string> = { working: 'Working', 'needs-you': 'Needs you', done: 'Done' }

export function renderProjectHeader(p: ProjectHeader, features: FeaturesResult | null, loading: boolean, h: PageHelpers): string {
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0
  const status = p.status[0].toUpperCase() + p.status.slice(1)
  const epicUrls = new Map(p.gitlabEpics?.map((epic) => [epic.label, epic.url]))
  // Epics closed in GitLab fold away after the open ones. Local phases have no state: all open.
  const closed = new Set(p.gitlabEpics?.filter((epic) => epic.state === 'closed').map((epic) => epic.label))
  const phase = (name: string) =>
    `<li${name === p.phase ? ' aria-current="step"' : ''}>${epicUrls.get(name) ? `<a data-act="external-link" href="${h.esc(epicUrls.get(name))}">${h.esc(name)}</a>` : h.esc(name)}${name === p.phase ? ' <small>(current)</small>' : ''}</li>`
  const open = p.phases.filter((name) => !closed.has(name))
  const done = p.phases.filter((name) => closed.has(name))
  const links = [
    p.featuresPage ? `<a href="${h.esc(p.featuresPage)}" data-act="wiki-open">Open project wiki</a>` : '',
    p.gitlabUrl ? `<a href="${h.esc(p.gitlabUrl)}" data-act="external-link">GitLab</a>` : '',
    p.orcaProjectId ? `<button class="btn sm ghost" data-act="project-open" data-id="${h.esc(p.orcaProjectId)}">${h.icon('open', 14)}Open in Orca</button>` : ''
  ].filter(Boolean)
  const updated = loading ? 'Updating…' : features?.fetchedAt ? `Updated <span title="${h.esc(h.abs(features.fetchedAt))}">${h.esc(h.rel(features.fetchedAt))}</span>` : ''
  const agent = p.planAgent === 'working' ? '<span class="live">Agent working</span>' : p.planAgent === 'needs-you' ? '<span class="live needs-you">Agent needs you</span>' : ''
  return `<section class="project-head" aria-labelledby="project-title">
    <div class="title-row">
      <div>
        <div class="eyebrow"><span class="dot ${h.esc(p.spaceId || '')}"></span>${h.esc(p.spaceName)} · ${h.esc(status)}${p.phase ? ` · ${h.esc(p.phase)}` : ''}</div>
        <h1 id="project-title">${h.esc(p.name)}</h1>
        ${p.goal ? `<p class="goal">${h.esc(p.goal)}</p>` : ''}
      </div>
      <div class="tools">
        <span class="meta">${updated}</span>
        ${p.canPlan ? `<button class="btn sm" data-act="features-plan" data-key="features-plan">${h.icon('agent', 14)}Plan features from notes</button>` : ''}
        <button class="icon-btn" data-act="features-refresh" data-key="features-refresh" aria-label="Refresh" title="Refresh" ${loading ? 'disabled' : ''}>${h.icon('refresh')}</button>
      </div>
    </div>
    <div class="phase-plan">${open.length ? `<ol aria-label="Project phases">${open.map(phase).join('')}</ol>` : ''}
      ${done.length ? `<details class="closed-epics"><summary data-key="closed-epics-head">Closed (${done.length})</summary><ul aria-label="Epics closed in GitLab">${done.map(phase).join('')}</ul></details>` : ''}
      <button class="btn sm ghost" data-act="phases-edit" data-id="${h.esc(p.id)}">${p.gitlabEpics ? 'Choose current epic' : p.phases.length ? 'Edit phases' : 'Add phases'}</button></div>
    <div class="bar ${h.esc(p.spaceId || '')}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${h.esc(p.name)} progress"><i style="width:${pct}%"></i></div>
    <div class="meta"><span>${h.esc(p.taskSummary)}</span>${p.next ? `<span class="sep"></span><span><b>Milestone</b> ${h.esc(p.next)}</span>` : ''}${p.touchedAt ? `<span class="sep"></span><span title="${h.esc(h.abs(p.touchedAt))}">touched ${h.esc(h.rel(p.touchedAt))}</span>` : ''}${agent}</div>
    ${p.nextTaskHtml}
    ${links.length ? `<div class="links">${links.join('')}</div>` : ''}
  </section>`
}

function mergeRequestState(m: NonNullable<Row['mergeRequest']>): string {
  if (m.state === 'merged') return 'merged'
  if (m.state === 'opened') return m.draft ? 'draft' : 'open'
  return 'closed'
}

function workRow(r: Row, ctx: WorkContext, h: PageHelpers): string {
  const behind = r.wikiBehind ? ` <span class="wiki-behind" title="${h.esc(r.wikiBehind)}">wiki behind</span>` : ''
  const feature = r.kind === 'workspace' ? '—' : (r.url ? `<a href="${h.esc(r.url)}" data-act="wiki-open">${h.esc(r.name)}</a>` : h.esc(r.name)) + behind
  const work: string[] = []
  if (r.branch) work.push(`<code>${h.esc(r.branch)}</code>`)
  else if (r.workspace) work.push(h.esc(r.workspace.name))
  if (r.workspace) {
    const at = r.workspace.lastActivityAt
    if (at) work.push(`<span class="sub" title="${h.esc(h.abs(at))}">${h.esc(h.rel(at))}</span>`)
    if (r.repo) work.push(`<span class="sub">${h.esc(r.repo)}</span>`)
  } else work.push('<span class="sub">No workspace yet</span>')
  const mr = r.mergeRequest ? `<a href="${h.esc(r.mergeRequest.url)}" data-act="external-link">!${h.esc(r.mergeRequest.iid)} ${mergeRequestState(r.mergeRequest)}</a>` : '—'
  const issue = r.issue
    ? `<a href="${h.esc(r.issue.url)}" data-act="external-link">${h.esc(r.issue.label || 'Issue')}</a>${r.issue.state ? ` <span class="sub">${r.issue.state}</span>` : ''}`
    : '—'
  const label = r.agent ? AGENT_LABEL[r.agent] : ''
  const who = r.kind === 'workspace' ? r.workspace?.name ?? '' : r.name
  const actions = [
    r.workspace ? `<button class="btn sm" data-act="ws-open" data-id="${h.esc(r.workspace.id)}" data-key="wo-${h.esc(r.key)}" aria-label="Open the workspace of ${h.esc(who)}">Open</button>` : '',
    r.canResume && r.workspace ? `<button class="btn sm" data-act="agent-resume" data-id="${h.esc(r.workspace.id)}" data-key="ar-${h.esc(r.key)}" aria-label="Resume the agent on ${h.esc(who)}" ${ctx.resuming.has(r.workspace.id) ? 'disabled' : ''}>Resume</button>` : '',
    r.canStart ? `<button class="btn sm" data-act="feature-start" data-id="${h.esc(r.key)}" data-key="fs-${h.esc(r.key)}" aria-label="Start an agent on ${h.esc(who)}" ${ctx.starting.has(r.key) ? 'disabled' : ''}>Start agent</button>` : ''
  ].filter(Boolean)
  const classes = [r.done ? 'done' : '', r.agent === 'needs-you' ? 'needs-you' : ''].filter(Boolean).join(' ')
  return `<tr${classes ? ` class="${classes}"` : ''}>
    <td class="name">${feature}</td>
    <td class="work">${work.join(' ')}</td>
    ${ctx.gitlab ? `<td class="mr">${mr}</td>` : ''}
    <td class="issue">${issue}</td>
    <td class="agent${r.agent ? ` ${r.agent}` : ''}">${label || '—'}</td>
    <td class="actions">${actions.join('')}</td>
  </tr>`
}

function workTable(g: RowGroup, ctx: WorkContext, h: PageHelpers): string {
  const note = g.note ? ` <span class="group-note">${g.noteUrl ? `<a href="${h.esc(g.noteUrl)}" data-act="external-link">${h.esc(g.note)}</a>` : h.esc(g.note)}</span>` : ''
  return `<table class="features">
    <caption><span class="group-title">${h.esc(g.title || 'Features')}</span>${note}</caption>
    <thead><tr><th scope="col">Feature</th><th scope="col">Work</th>${ctx.gitlab ? '<th scope="col">Merge request</th>' : ''}<th scope="col">Issue</th><th scope="col">Agent</th><th scope="col"><span class="sr">Actions</span></th></tr></thead>
    <tbody>${g.rows.map((r) => workRow(r, ctx, h)).join('')}</tbody>
  </table>`
}

/** Notices, then one table per group of rows. Rows render even without a wiki copy. */
export function renderWork(
  groups: RowGroup[],
  result: FeaturesResult | null,
  work: { errors: string[] } | null,
  loading: boolean,
  h: PageHelpers,
  ctx: WorkContext = { gitlab: true, orca: true, starting: new Set(), resuming: new Set() }
): string {
  if (!result && loading) return '<div class="skeleton"></div>'
  const notices: string[] = []
  if (result && !result.page) {
    notices.push('<div class="banner">No Features page linked. Add its wiki link in the project editor (Wiki Features page).</div>')
  } else if (result) {
    const copy = result.stale ? `Showing the copy from ${h.esc(result.fetchedAt ? h.abs(result.fetchedAt) : 'earlier')}: ` : ''
    if (result.needsToken) {
      notices.push(`<div class="banner">${copy}${h.esc(result.error)} <a href="${h.esc(result.page)}" data-act="wiki-open">Open the Features page</a></div>`)
    } else if (result.stale && result.error) {
      notices.push(`<div class="banner">Showing the copy from ${h.esc(result.fetchedAt ? h.abs(result.fetchedAt) : 'earlier')}: ${h.esc(result.error)}</div>`)
    } else if (result.error) {
      notices.push(`<div class="banner">${h.esc(result.error)}</div>`)
    }
    if (!result.groups.length && !result.error) notices.push(`<div class="banner">No feature lines found on ${h.esc(result.title || 'the Features page')}.</div>`)
  }
  for (const error of work?.errors ?? []) notices.push(`<div class="banner">Merge requests: ${h.esc(error)}</div>`)
  if (!ctx.orca) notices.push('<div class="banner">Link this project to an Orca project to see workspaces and agents.</div>')
  return notices.join('') + groups.map((g) => workTable(g, ctx, h)).join('')
}
