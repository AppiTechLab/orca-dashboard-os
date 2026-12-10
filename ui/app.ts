// Dashboard OS UI. One app, two homes: the narrow sidebar panel ("panel") and the full-width
// dashboard Orca opens in its main area ("full"). Every read and write goes through the worker,
// which owns dashboard.json, so the CLI, bots and agents see the same thing.
import '../src/protocol'
import type { OrcaSnapshot, View } from '../src/protocol'
import { icon } from './icons'
import { css } from './styles'
import { featuresPageFor, projectWikiPages, wikiPageUrl, wikiSearchUrl } from '../lib/wiki.mjs'
import type { FeaturesResult } from '../lib/outline.mjs'
import type { MergeRequest } from '../lib/gitlab.mjs'
import { joinFeatures } from '../lib/features.mjs'
import type { AgentState, Row, RowGroup } from '../lib/features.mjs'
import { projectRepos } from '../lib/repos.mjs'
import { renderProjectHeader, renderWork } from './project'

type Data = any
type WidgetId = 'focus' | 'recent' | 'projects' | 'outstanding' | 'inbox'

const WIDGETS: Record<WidgetId, { title: string; icon: string }> = {
  focus: { title: 'Focus', icon: 'star' },
  recent: { title: 'Last worked on', icon: 'clock' },
  projects: { title: 'Projects', icon: 'layers' },
  outstanding: { title: 'Outstanding', icon: 'flag' },
  inbox: { title: 'Idea inbox', icon: 'bulb' }
}
const NEXT_STATUS: Record<string, string> = { todo: 'doing', doing: 'blocked', blocked: 'todo', done: 'todo' }
const STATUS_LABEL: Record<string, string> = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done' }
const syncingProjects = new Set<string>()

const state = {
  view: 'panel' as View,
  data: null as Data,
  orca: { projects: [], workspaces: [], sessions: [], errors: [] } as OrcaSnapshot,
  file: '',
  customize: false,
  filter: 'all' as 'all' | 'mine' | 'bots' | 'blocked',
  projectFilter: null as string | null,
  kind: 'idea' as 'idea' | 'task' | 'log',
  error: '' as string,
  pendingRender: false,
  /** Project page only: which project, its features and merge requests as last fetched. */
  projectId: null as string | null,
  features: null as FeaturesResult | null,
  work: null as { mergeRequests: MergeRequest[]; errors: string[] } | null,
  featuresLoading: false
}
/** Project page rows (feature keys) whose agent is being started. */
const startingFeatures = new Set<string>()
/** Project page workspaces whose agent is being resumed. */
const resumingWorkspaces = new Set<string>()

// ---------------------------------------------------------------------------------------------
// helpers

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

function rel(at: number | null | undefined): string {
  if (!at) return ''
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 7) return `${d}d ago`
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const abs = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

const space = () => state.data.prefs.space[state.view] || 'all'
const spaceName = (id: string | null) => state.data.spaces.find((s: any) => s.id === id)?.name || 'Unsorted'
const project = (id: string | null) => (id ? state.data.projects.find((p: any) => p.id === id) : null)

function spaceOf(item: any): string | null {
  if (item.space) return item.space
  const p = project(item.projectId)
  return p ? p.space || null : null
}
const inSpace = (item: any) => space() === 'all' || spaceOf(item) === space()

function person(id: string) {
  id = typeof id === 'string' ? id : 'me'
  const p = state.data.people.find((x: any) => x.id === id)
  const kind = p?.kind || (id.startsWith('bot:') ? 'bot' : id.startsWith('agent:') ? 'agent' : 'human')
  const name = p?.name || id.replace(/^(bot|agent):/, '')
  return { id, name: id === 'me' ? 'You' : name, kind }
}
function whoHtml(id: string, withName = true) {
  const p = person(id)
  const glyph = p.kind === 'bot' ? icon('bot', 11) : p.kind === 'agent' ? icon('agent', 11) : esc(p.name.slice(0, 1).toUpperCase())
  return `<span class="who ${esc(p.kind)}" title="${esc(p.kind === 'human' ? p.name : `${p.name} (${p.kind})`)}"><span class="avatar ${esc(p.kind)}">${glyph}</span>${withName ? `<span>${esc(p.name)}</span>` : ''}</span>`
}

function orcaProjectFor(dashProject: any) {
  return dashProject?.orcaProjectId ? state.orca.projects.find((p) => p.id === dashProject.orcaProjectId) : null
}
function linkedOrcaIds(p: any): Set<string> {
  return new Set(projectRepos(p).map((r) => r.orcaProjectId).filter((id): id is string => Boolean(id)))
}
function dashProjectForOrca(orcaProjectId: string | null) {
  return orcaProjectId ? state.data.projects.find((p: any) => linkedOrcaIds(p).has(orcaProjectId)) : null
}
function lastActivity(p: any): number {
  if (state.data.gitlabReadOnly) return p.touchedAt
  const ids = linkedOrcaIds(p)
  const ws = state.orca.workspaces.filter((w) => w.projectId && ids.has(w.projectId))
  return Math.max(p.touchedAt || 0, ...ws.map((w) => w.lastActivityAt || 0))
}

// ---------------------------------------------------------------------------------------------
// worker calls

/** Orca only accepts plain JSON: drop `undefined` fields (e.g. "No project") before sending. */
export function toJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? {}))
}

async function request<T = any>(name: string, input: unknown): Promise<T> {
  return (await (orca.plugin.request as any)(name, toJson(input))) as T
}

async function load(): Promise<void> {
  const sequence = ++loadSequence
  try {
    const r = await request('dash.get', { view: state.view, gitlabOnly: true })
    if (sequence !== loadSequence) return
    if (state.file === r.file && state.data && r.data.rev < state.data.rev) return
    state.data = r.data
    state.orca = r.orca
    state.file = r.file
    state.error = ''
  } catch (e) {
    if (sequence !== loadSequence) return
    state.error = (e as Error).message
  }
  render()
}

async function op(name: string, args: Record<string, unknown>, ok?: string) {
  try {
    const r = await request('dash.op', { op: name, args })
    ++loadSequence
    if (state.data?.gitlabReadOnly || (r.file && state.file && r.file !== state.file)) await load()
    else {
      if (!state.data || r.data.rev >= state.data.rev) state.data = r.data
      render()
    }
    if (ok) toast(ok)
    return r.result
  } catch (e) {
    dialogSaveFailed = true
    const error = document.querySelector('#dialog-error')
    if (error) error.textContent = (e as Error).message
    toast((e as Error).message)
    return null
  }
}

let dialogSaveFailed = false
let loadSequence = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined
function toast(msg: string) {
  const el = $('#toast')
  el.innerHTML = `<div class="toast">${esc(msg)}</div>`
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.innerHTML = ''), 3500)
}

// ---------------------------------------------------------------------------------------------
// derived

let gitlabQuery = ''
function matchesQuery(title: string) { return title.toLowerCase().includes(gitlabQuery.toLowerCase()) }
function openTasks() {
  return state.data.tasks.filter((t: any) => t.status !== 'done' && inSpace(t) && matchesQuery(t.title))
}
function rankTasks(list: any[]) {
  if (state.data.gitlabReadOnly) return [...list].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || b.updatedAt - a.updatedAt)
  const pr: any = { high: 0, normal: 1, low: 2 }
  const st: any = { doing: 0, blocked: 1, todo: 2, done: 3 }
  return [...list].sort(
    (a, b) => Number(b.focus) - Number(a.focus) || st[a.status] - st[b.status] || pr[a.priority] - pr[b.priority] || b.updatedAt - a.updatedAt
  )
}
function projectTaskOverview(tasks: any[]) {
  const counts = { todo: 0, doing: 0, blocked: 0, done: 0 }
  for (const t of tasks) counts[t.status as keyof typeof counts]++
  const open = rankTasks(tasks.filter((t) => t.status !== 'done'))
  const next = open.find((t) => t.status === 'doing' || t.status === 'todo')
  const summary = tasks.length
    ? `${counts.todo} to do · ${counts.doing} in progress · ${counts.blocked} blocked · ${counts.done}/${tasks.length} done`
    : 'No tasks yet'
  const nextLink = next
    ? `<div class="next"><b>Next task</b> <button class="t" data-act="task-edit" data-id="${esc(next.id)}" data-key="next-${esc(next.id)}">${esc(next.title)}</button></div>`
    : ''
  return { done: counts.done, open, summary: state.data.gitlabReadOnly ? (tasks.length - counts.done) + ' open \u00b7 ' + counts.done + ' closed' : summary, nextLink }
}
function inboxIdeas() {
  return state.data.ideas.filter((i: any) => i.status === 'inbox' && matchesQuery(i.text) && (space() === 'all' || !spaceOf(i) || spaceOf(i) === space()))
}

type Moment = { at: number; text: string; who: string; kind: string; projectId: string | null; workspaceId?: string | null; running?: boolean; sub?: string }

function moments(): Moment[] {
  const out: Moment[] = []
  const wsById = new Map(state.orca.workspaces.map((w) => [w.id, w]))
  for (const s of state.orca.sessions) {
    const ws = s.workspaceId ? wsById.get(s.workspaceId) : undefined
    const dp = dashProjectForOrca(ws?.projectId ?? null)
    out.push({
      at: s.updatedAt,
      text: s.title || 'Untitled session',
      who: `agent:${s.agent}`,
      kind: 'session',
      projectId: dp?.id ?? null,
      workspaceId: s.workspaceId,
      running: s.running,
      sub: ws ? ws.name : s.branch || ''
    })
  }
  for (const l of state.data.log) {
    if (l.kind === 'done' && l.text.startsWith('Done: ')) continue
    out.push({ at: l.at, text: l.text, who: l.by, kind: l.kind, projectId: l.projectId, sub: l.space ? spaceName(l.space) : '' })
  }
  for (const t of state.data.tasks) {
    if (t.status === 'done' && t.doneAt) out.push({ at: t.doneAt, text: t.title, who: t.assignee || t.by, kind: 'done', projectId: t.projectId })
  }
  const sorted = out
    .filter((m) => space() === 'all' || (m.projectId ? project(m.projectId)?.space === space() : false))
    .sort((a, b) => b.at - a.at)
  // Bots often run many sessions with the same title ("Home"); show one line for the batch.
  const merged: Moment[] = []
  const seen = new Map<string, Moment & { extra: number }>()
  for (const m of sorted) {
    if (m.kind !== 'session') {
      merged.push(m)
      continue
    }
    const key = `${m.who}|${m.text}`
    const first = seen.get(key)
    if (first) {
      first.extra += 1
      first.running = first.running || m.running
      first.sub = `${first.sub?.split(' +')[0] || ''} +${first.extra} more`
      continue
    }
    const copy = { ...m, extra: 0 }
    seen.set(key, copy)
    merged.push(copy)
  }
  return merged
}

// ---------------------------------------------------------------------------------------------
// render

function render(): void {
  // Never yank the DOM out from under someone typing in the dashboard; render on blur instead.
  const active = document.activeElement as HTMLElement | null
  if (active && $('#root').contains(active) && active.matches('input:not([type=checkbox]), textarea, select, [contenteditable=true]')) {
    state.pendingRender = true
    return
  }
  state.pendingRender = false
  const focusKey = active?.getAttribute?.('data-key')
  const widget = active?.closest('.widget')?.getAttribute('aria-labelledby')
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('#capture input, #capture button, #capture select')) el.disabled = !state.data
  if (!state.data) {
    $('#top').innerHTML = ''
    $('#root').innerHTML = state.error
      ? `<div class="banner">Could not load the dashboard: ${esc(state.error)}</div>`
      : `<div class="skeleton"></div><div class="skeleton"></div>`
    return
  }
  document.body.classList.toggle('gitlab-readonly', Boolean(state.data.gitlabReadOnly))
  if (state.view === 'project') return renderProjectPage()
  $('#top').innerHTML = renderTop()
  if (state.data.gitlabReadOnly) {
    if (!document.querySelector('#gitlab-search')) {
      $('#capture').innerHTML = '<div class="capture"><div class="capture-row"><label for="gitlab-search">Search GitLab</label><input id="gitlab-search" type="search" placeholder="Filter issues and activity"></div></div>'
      const input = $<HTMLInputElement>('#gitlab-search')
      input.oninput = () => { gitlabQuery = input.value; render() }
    }
  } else renderCaptureOptions()
  const layout = state.data.prefs.layout[state.view]
  const visible = layout.order.filter((w: WidgetId) => !layout.hidden.includes(w))
  const hidden = layout.order.filter((w: WidgetId) => layout.hidden.includes(w))
  const firstPaint = !$('#root').dataset.painted
  $('#root').className = `grid${state.customize ? ' customizing' : ''}`
  $('#root').innerHTML =
    (state.orca.errors.length && state.customize ? `<div class="banner" style="grid-column:1/-1">Some Orca data is unavailable: ${esc(state.orca.errors.join('; '))}</div>` : '') +
    visible.map((w: WidgetId, i: number) => renderWidget(w, i, visible.length)).join('') +
    (state.customize
      ? `<div class="hidden-bar" style="grid-column:1/-1">${hidden.length ? 'Hidden:' : 'All sections are showing.'} ${hidden
          .map((w: WidgetId) => `<button class="btn sm" data-act="widget-show" data-id="${w}">${icon('plus', 14)}${WIDGETS[w].title}</button>`)
          .join('')}<span style="flex:1"></span><button class="btn sm" data-act="spaces-edit">${icon('edit', 14)}Rename spaces</button></div>`
      : '')
  if (!firstPaint) for (const el of document.querySelectorAll<HTMLElement>('.widget')) el.style.animation = 'none'
  $('#root').dataset.painted = '1'
  if (focusKey) {
    const scope = widget ? document.querySelector(`[aria-labelledby="${CSS.escape(widget)}"]`) : document
    const next = scope?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)
    ;(next || $('#root')).focus({ preventScroll: true })
  }
}

function projectOpenTasks(p: any, open: any[], expanded: boolean | undefined, i: number): string {
  const phases: string[] = p.phases || []
  if (!phases.length && !open.length) return ''
  const list = (tasks: any[]) => `<ul class="list">${tasks.map((t) => taskRow(t, { showProject: false, showPhase: false })).join('')}</ul>`
  const groups = new Map<string, any[]>([...phases, ''].map((name) => [name, []]))
  for (const t of open) (groups.get(t.phase) || groups.get('')!).push(t)
  // Epics closed in GitLab fold away, unless they still hold open issues: open work stays in view.
  const epics = new Map<string, any>((p.gitlabEpics || []).map((epic: any) => [epic.label, epic]))
  const isClosed = (phase: string) => epics.get(phase)?.state === 'closed'
  const folded = [...groups].filter(([phase, tasks]) => phase && isClosed(phase) && !tasks.length).map(([phase]) => phase)
  const section = ([phase, tasks]: [string, any[]]) =>
    `<section class="group"><div class="group-head"><span>${esc(phase || 'Unassigned')}</span> <span class="n">${tasks.length}</span>${isClosed(phase) ? ' <span class="closed-tag">closed in GitLab</span>' : ''}<span style="flex:1"></span>
       <button class="btn sm ghost" data-act="task-new" data-id="${esc(p.id)}" data-phase="${esc(phase)}" aria-label="Add a task to ${esc(phase || 'Unassigned')}">${icon('plus', 14)}Add task</button></div>
       ${tasks.length ? list(tasks) : ''}</section>`
  const closedGroup = folded.length
    ? `<details class="group closed-epics"><summary data-key="closed-epics-card">Closed (${folded.length})</summary><ul class="list">${folded.map((phase) => {
        const url = epics.get(phase)?.url
        return `<li class="row">${url ? `<a data-act="external-link" href="${esc(url)}">${esc(phase)}</a>` : esc(phase)}</li>`
      }).join('')}</ul></details>`
    : ''
  const body = phases.length
    ? [...groups].filter(([phase]) => !folded.includes(phase)).map(section).join('') + closedGroup
    : list(open)
  // A card like the dashboard's widgets, which folds away like before.
  return `<details id="project-tasks" class="widget w-tasks" style="--i:${i}"${expanded ? ' open' : ''}><summary class="w-head"><h2 class="w-title">${icon('flag', 14)}Open tasks <span class="n">${open.length}</span></h2><span class="chev" aria-hidden="true">${icon('down', 16)}</span></summary>${body}</details>`
}

/** A full-width card on the project page, built like the dashboard's widgets. */
function pageWidget(id: string, title: string, iconName: string, i: number, count: number | null, body: string): string {
  return `<section class="widget w-${id}" style="--i:${i}" aria-labelledby="h-${id}">
    <div class="w-head"><h2 class="w-title" id="h-${id}">${icon(iconName, 14)}${esc(title)}${count !== null ? ` <span class="n">${count}</span>` : ''}</h2></div>
    ${body}
  </section>`
}

const DAY = 24 * 60 * 60 * 1000

type RecentWork = { at: number; title: string; url: string; ref: string; who: string; kind: 'issue' | 'merge' }

/** Issues of the project closed and its merge requests merged in the 24 hours before `now`, newest first. */
function recentWork(p: any, now: number): RecentWork[] {
  const inWindow = (at: unknown): at is number => typeof at === 'number' && at > now - DAY && at <= now
  const issues = state.data.tasks
    .filter((t: any) => t.projectId === p.id && t.status === 'done' && t.gitlab?.url && inWindow(t.doneAt))
    .map((t: any): RecentWork => ({ at: t.doneAt, title: t.title, url: t.gitlab.url, ref: '#' + t.gitlab.iid, who: t.closedBy ? 'closed by @' + t.closedBy : 'closed', kind: 'issue' }))
  const merged = (p.mergeRequests || [])
    .filter((m: any) => m.state === 'merged' && inWindow(m.mergedAt))
    .map((m: any): RecentWork => ({ at: m.mergedAt, title: m.title, url: m.url, ref: '!' + m.iid, who: m.mergedBy ? 'merged by @' + m.mergedBy : 'merged', kind: 'merge' }))
  return [...issues, ...merged].sort((a, b) => b.at - a.at)
}

/** The project page's Focus card: the project's open tasks the dashboard's Focus would show. */
function projectFocusCard(p: any, i: number): string {
  const focus = rankTasks(state.data.tasks.filter((t: any) => t.projectId === p.id && t.status !== 'done' && (t.focus || t.status === 'doing')))
  const body = focus.length
    ? `<ul class="list focus-list">${focus.map((t: any) => taskRow(t, { showProject: false })).join('')}</ul>`
    : '<div class="empty"><span>No open GitLab issues assigned to you in this project.</span></div>'
  return pageWidget('focus', 'Focus', 'star', i, focus.length, body)
}

/** The project page's Last worked on card: what to check from the last 24 hours. */
function recentWorkCard(p: any, i: number): string {
  const items = recentWork(p, Date.now())
  const synced = p.gitlabLastSyncedAt ? ` <span title="${esc(abs(p.gitlabLastSyncedAt))}">Last synced ${esc(rel(p.gitlabLastSyncedAt))}.</span>` : ''
  const body = items.length
    ? `<ul class="timeline">${items.map((w) =>
      `<li class="tl"><span class="ico done">${icon(w.kind === 'issue' ? 'check' : 'pulse', 15)}</span>
        <div><a class="t" data-act="gitlab-open" href="${esc(w.url)}">${esc(w.title)}</a><div class="meta"><span>${esc(w.ref)}</span><span class="sep"></span><span>${esc(w.who)}</span></div></div>
        <time title="${esc(abs(w.at))}">${esc(rel(w.at))}</time></li>`).join('')}</ul>`
    : `<div class="empty"><span>Nothing closed or merged in the last 24 hours.${synced}</span></div>`
  return pageWidget('recent', 'Last worked on', 'clock', i, items.length, body)
}

function mergeRequestList(p: any): string {
  const list: any[] = p.mergeRequests || []
  if (!list.length) return '<div class="empty">No synced merge requests.</div>'
  return `<ul class="list">${list.map((m) =>
    `<li class="row"><span class="dot"></span><div class="main"><a class="t" data-act="gitlab-open" href="${esc(m.url)}">!${esc(m.iid)} ${esc(m.title)}</a><div class="meta">${esc(m.state)}</div></div></li>`).join('')}</ul>`
}

function renderProjectPage(): void {
  const p = project(state.projectId)
  // Same frame as the dashboard: a header above a grid of cards.
  $('#root').className = 'grid project-page'
  if (!p) {
    $('#top').innerHTML = ''
    $('#root').innerHTML = '<div class="banner">This project no longer exists.</div>'
    return
  }
  const firstPaint = !$('#root').dataset.painted
  const tasks = state.data.tasks.filter((t: any) => t.projectId === p.id)
  const overview = projectTaskOverview(tasks)
  const tasksExpanded = document.querySelector<HTMLDetailsElement>('#project-tasks')?.open
  // The folded Closed epic groups keep their state across redraws, like Open tasks.
  const closedOpen = ['.phase-plan details.closed-epics', '#project-tasks details.closed-epics']
    .map((sel) => document.querySelector<HTMLDetailsElement>(sel)?.open === true)
  const helpers = { esc, rel, abs, icon }
  const active = document.activeElement as HTMLElement | null
  const focusKey = active?.getAttribute?.('data-key')
  const repos = projectRepos(p)
  const linkedIds = new Set(repos.map((r) => r.orcaProjectId).filter(Boolean))
  const latest = state.orca.workspaces
    .filter((w) => w.projectId && linkedIds.has(w.projectId))
    .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]
  $('#top').innerHTML =
    renderProjectHeader({
      id: p.id,
      name: p.name,
      spaceId: p.space || null,
      spaceName: spaceName(p.space),
      status: p.status,
      phase: p.phase || '',
      phases: p.phases || (p.phase ? [p.phase] : []),
      gitlabEpics: repos.some((r) => r.gitlabUrl) ? p.gitlabEpics || [] : undefined,
      goal: state.data.gitlabReadOnly ? '' : p.goal || '',
      done: overview.done,
      total: tasks.length,
      next: state.data.gitlabReadOnly ? '' : p.next || '',
      taskSummary: overview.summary,
      nextTaskHtml: overview.nextLink,
      touchedAt: lastActivity(p),
      featuresPage: featuresPageFor(p),
      gitlabUrl: p.gitlabUrl || null,
      orcaProjectId: orcaProjectFor(p) ? p.orcaProjectId : null,
      canPlan: state.orca.projects.some((o) => linkedIds.has(o.id)),
      planAgent: state.data.gitlabReadOnly ? null : agentOf(latest?.state ?? null)
    }, state.features, state.featuresLoading, helpers)
  const rows = projectRows(p)
  $('#root').innerHTML =
    projectFocusCard(p, 0) +
    recentWorkCard(p, 1) +
    projectOpenTasks(p, overview.open, tasksExpanded, 2) +
    (state.data.gitlabReadOnly
      ? pageWidget('merge-requests', 'Merge requests', 'pulse', 3, (p.mergeRequests || []).length, mergeRequestList(p))
      : pageWidget('features', 'Features', 'layers', 3, rows.reduce((n, g) => n + g.rows.length, 0),
        `<div class="project-features">${renderWork(rows, state.features, state.work, state.featuresLoading, helpers, {
          gitlab: repos.some((r) => r.gitlabUrl),
          orca: linkedIds.size > 0,
          starting: startingFeatures,
          resuming: resumingWorkspaces
        })}</div>`))
  ;['.phase-plan details.closed-epics', '#project-tasks details.closed-epics'].forEach((sel, i) => {
    const el = document.querySelector<HTMLDetailsElement>(sel)
    if (el && closedOpen[i]) el.open = true
  })
  // Cards rise in once, as on the dashboard, not on every refresh.
  if (!firstPaint) for (const el of document.querySelectorAll<HTMLElement>('.widget')) el.style.animation = 'none'
  $('#root').dataset.painted = '1'
  if (focusKey) document.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true })
}

const AGENT_OF: Record<string, AgentState> = { working: 'working', permission: 'needs-you', done: 'done' }
const agentOf = (workspaceState: string | null): AgentState => (workspaceState && AGENT_OF[workspaceState]) || null

/** The project page rows, derived on every render from the wiki copy, Orca, GitLab and tasks. */
function projectRows(p: any): RowGroup[] {
  return joinFeatures({
    project: p,
    groups: state.features?.groups ?? [],
    orca: state.orca,
    mergeRequests: state.work?.mergeRequests ?? [],
    tasks: state.data.tasks
  })
}

async function loadFeatures(): Promise<void> {
  const projectId = state.projectId
  if (!projectId || state.featuresLoading) return
  state.featuresLoading = true
  render()
  try {
    const [features, work] = await Promise.allSettled([
      request<FeaturesResult>('dash.projectFeatures', { projectId }),
      request('dash.projectWork', { projectId })
    ])
    if (features.status === 'fulfilled') state.features = features.value
    else toast((features.reason as Error).message)
    // A failing GitLab call must not hide the rows: it becomes a notice above them.
    state.work = work.status === 'fulfilled'
      ? { mergeRequests: Array.isArray(work.value?.mergeRequests) ? work.value.mergeRequests : [], errors: Array.isArray(work.value?.errors) ? work.value.errors : [] }
      : { mergeRequests: [], errors: [(work.reason as Error).message] }
  } finally {
    state.featuresLoading = false
    render()
  }
}

function findRow(p: any, key: string): Row | undefined {
  return projectRows(p).flatMap((g) => g.rows).find((r) => r.key === key)
}

/**
 * Asks which linked repository a new workspace goes in, the suggested one checked. `then` runs
 * after the dialog has closed, outside it, so its failures reach the toast.
 */
function chooseRepository(row: Row, then: (orcaProjectId: string) => Promise<void>) {
  const checked = row.suggested ?? row.startIn[0]?.orcaProjectId
  openDialog(
    `<h2>Where should the agent work?</h2>
     <fieldset class="choices"><legend>A new workspace for “${esc(row.name)}” in</legend>
       ${row.startIn.map((c) => `<label><input type="radio" name="repo" value="${esc(c.orcaProjectId)}" ${c.orcaProjectId === checked ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
     </fieldset>
     <div class="dialog-foot"><div class="right"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Continue</button></div></div>`,
    async (f) => {
      const choice = String(f.get('repo') || '')
      if (!row.startIn.some((c) => c.orcaProjectId === choice)) return true
      $<HTMLDialogElement>('#dlg').close()
      void then(choice).catch((error) => toast((error as Error).message))
    }
  )
}

/** After the repository dialog: the rows may have changed while it was open, so look again. */
async function startChosen(projectId: string, key: string, choice: string) {
  const p = project(projectId)
  const row = p ? findRow(p, key) : undefined
  if (!row?.canStart || startingFeatures.has(key) || (!row.workspace && !row.startIn.some((c) => c.orcaProjectId === choice))) {
    toast('This feature can no longer be started here. Check its row.')
    return
  }
  // A workspace that appeared meanwhile wins: the agent starts there, not in a new one.
  return startFeature(projectId, row, row.workspace ? null : choice)
}

/** Confirms, then asks the worker to start an agent on a feature; `choice` is the repository picked for a new workspace. */
async function startFeature(projectId: string, row: Row, choice: string | null) {
  const target = row.startIn.find((c) => c.orcaProjectId === (choice ?? row.suggested))
  const place = row.workspace ? row.workspace.name : `a new workspace in ${target?.name ?? 'this project'}`
  if (!(await ask(`Start an agent on “${row.name}” in ${place}? It will read the feature’s wiki page to plan and work in GitLab.`, 'Start agent'))) return
  if (startingFeatures.has(row.key)) return
  startingFeatures.add(row.key)
  render()
  try {
    const r = await request('dash.startFeatureAgent', { projectId, feature: row.key, orcaProjectId: choice ?? undefined })
    // The worker posts orca.changed once the workspace exists: the row updates from the snapshot.
    toast(r.message || (r.started ? `Agent started on “${row.name}”.` : 'Could not start an agent'))
  } finally {
    startingFeatures.delete(row.key)
    render()
  }
}

function renderTop(): string {
  const open = state.data.tasks.filter((t: any) => t.status !== 'done')
  const countIn = (s: string) => open.filter((t: any) => s === 'all' || spaceOf(t) === s).length
  const scoped = openTasks()
  const focus = scoped.filter((t: any) => t.focus || t.status === 'doing').length
  const blocked = scoped.filter((t: any) => t.status === 'blocked').length
  const ideas = inboxIdeas().length
  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  const spaces = [{ id: 'all', name: 'All' }, ...state.data.spaces]
  const full = state.view === 'full'
  return `
    <div class="title-row">
      <div>
        <div class="eyebrow">${esc(date)}</div>
        <h1>${full ? esc(greet) : 'Dashboard'}</h1>
        <div class="summary"><b>${focus}</b> in focus · <b>${scoped.length}</b> outstanding${blocked ? ` · <b>${blocked}</b> blocked` : ''} · <b>${ideas}</b> idea${ideas === 1 ? '' : 's'} waiting</div>
      </div>
      <div class="tools">
        <button class="icon-btn" data-act="refresh" data-key="refresh" aria-label="Refresh" title="Refresh">${icon('refresh')}</button>
        <button class="icon-btn${state.customize ? ' on' : ''}" data-act="customize" data-key="customize" aria-pressed="${state.customize}" aria-label="Customize layout" title="Customize layout">${icon('sliders')}</button>
        ${full ? '' : `<button class="icon-btn" data-act="open-full" data-key="open-full" aria-label="Open full dashboard" title="Open full dashboard">${icon('expand')}</button>`}
      </div>
    </div>
    <div class="seg${full ? '' : ' fill'}" role="group" aria-label="Space">
      ${spaces
        .map(
          (s: any) =>
            `<button data-act="space" data-id="${esc(s.id)}" data-key="space-${esc(s.id)}" aria-pressed="${space() === s.id}">${s.id === 'all' ? '' : `<span class="dot ${esc(s.id)}"></span>`}<span class="label">${esc(s.name)}</span><span class="count">${countIn(s.id)}</span></button>`
        )
        .join('')}
    </div>`
}

function widgetShell(w: WidgetId, i: number, total: number, count: number | null, body: string, actions = ''): string {
  const order = state.customize
    ? `<button class="icon-btn" data-act="widget-up" data-id="${w}" data-key="up-${w}" aria-label="Move ${WIDGETS[w].title} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
       <button class="icon-btn" data-act="widget-down" data-id="${w}" data-key="down-${w}" aria-label="Move ${WIDGETS[w].title} down" ${i === total - 1 ? 'disabled' : ''}>${icon('down')}</button>
       <button class="icon-btn" data-act="widget-hide" data-id="${w}" data-key="hide-${w}" aria-label="Hide ${WIDGETS[w].title}">${icon('eyeOff')}</button>`
    : actions
  return `<section class="widget w-${w}" style="--i:${i}" aria-labelledby="h-${w}">
    <div class="w-head"><h2 class="w-title" id="h-${w}">${icon(WIDGETS[w].icon, 14)}${WIDGETS[w].title}${count !== null ? ` <span class="n">${count}</span>` : ''}</h2><div class="w-actions">${order}</div></div>
    ${body}
  </section>`
}

function renderWidget(w: WidgetId, i: number, total: number): string {
  switch (w) {
    case 'focus':
      return renderFocus(i, total)
    case 'recent':
      return renderRecent(i, total)
    case 'projects':
      return renderProjects(i, total)
    case 'outstanding':
      return renderOutstanding(i, total)
    case 'inbox':
      return renderInbox(i, total)
  }
}

function taskRow(t: any, opts: { showProject?: boolean; showPhase?: boolean } = {}): string {
  const p = project(t.projectId)
  const bits: string[] = []
  if (opts.showProject !== false && p) bits.push(`<span class="chip"><span class="dot ${esc(p.space || '')}"></span><span>${esc(p.name)}</span></span>`)
  if (t.priority === 'high') bits.push(`<span class="pill high">High</span>`)
  if (t.phase && opts.showPhase !== false) bits.push(`<span class="chip" title="Project phase">${esc(t.phase)}</span>`)
  if (t.gitlab) bits.push(`<span class="chip">GitLab #${esc(t.gitlab.iid)}</span>`)
  if (t.assignee && t.assignee !== 'me') bits.push(whoHtml(t.assignee))
  if (t.notes) bits.push(`<span title="${esc(t.notes)}">${esc(clip(t.notes, 60))}</span>`)
  const done = t.status === 'done'
  if (state.data.gitlabReadOnly) return `<li class="row"><span class="dot"></span><div class="main"><a class="t" href="${esc(t.gitlab.url)}" data-act="gitlab-open">${esc(t.title)}</a><div class="meta">${bits.join('')}${t.due ? ' &middot; Due ' + esc(t.due) : ''}</div></div></li>`
  const canAgent = Boolean(p?.orcaProjectId) && !done
  return `<li class="row${done ? ' done' : ''}">
    <input type="checkbox" class="check" data-act="task-toggle" data-id="${esc(t.id)}" data-key="chk-${esc(t.id)}" ${done ? 'checked' : ''} aria-label="Mark “${esc(t.title)}” ${done ? 'not done' : 'done'}">
    <div class="main">
      <button class="t" data-act="task-edit" data-id="${esc(t.id)}" data-key="t-${esc(t.id)}">${esc(t.title)}</button>
      <div class="meta">
        ${done ? '' : `<button class="pill ${esc(t.status)}" data-act="task-status" data-id="${esc(t.id)}" data-key="st-${esc(t.id)}" title="Change status (now ${STATUS_LABEL[t.status]})">${STATUS_LABEL[t.status]}</button>`}
        ${bits.join('')}
      </div>
    </div>
    <div class="acts">
      ${canAgent ? `<button class="icon-btn hov" data-act="task-agent" data-id="${esc(t.id)}" data-key="ag-${esc(t.id)}" aria-label="Hand “${esc(t.title)}” to an agent" title="Hand to an agent">${icon('agent')}</button>` : ''}
      ${done ? '' : `<button class="icon-btn${t.focus ? ' on' : ' hov'}" data-act="task-focus" data-id="${esc(t.id)}" data-key="fo-${esc(t.id)}" aria-pressed="${t.focus}" aria-label="${t.focus ? 'Unpin from' : 'Pin to'} Focus" title="${t.focus ? 'Unpin from' : 'Pin to'} Focus">${icon('star')}</button>`}
    </div>
  </li>`
}

function renderFocus(i: number, total: number): string {
  const open = rankTasks(openTasks())
  const focus = open.filter((t: any) => t.focus || t.status === 'doing')
  let body = ''
  if (focus.length) {
    body = `<ul class="list focus-list">${focus.map((t: any) => taskRow(t)).join('')}</ul>`
  } else {
    body = `<div class="empty"><strong>Nothing pinned yet.</strong><span>Star up to three tasks to keep them in front of you.</span></div>`
  }
  if (state.data.gitlabReadOnly) return widgetShell('focus', i, total, focus.length, focus.length ? body : '<div class="empty">No open GitLab issues assigned to you.</div>')
  const suggestions = open.filter((t: any) => !t.focus && t.status === 'todo').slice(0, focus.length >= 3 ? 0 : 3 - Math.min(focus.length, 3))
  if (suggestions.length)
    body += `<div class="suggest"><div class="eyebrow">Up next</div><ul class="list">${suggestions.map((t: any) => taskRow(t)).join('')}</ul></div>`
  return widgetShell('focus', i, total, focus.length, body)
}

function renderRecent(i: number, total: number): string {
  if (state.data.gitlabReadOnly) {
    const items = [...state.data.tasks.map((t: any) => ({...t, ref: '#' + t.gitlab.iid, url: t.gitlab.url, who: t.gitlab.updatedBy})),
      ...state.data.projects.flatMap((p: any) => p.mergeRequests.map((m: any) => ({...m, projectId: p.id, ref: '!' + m.iid, who: m.author ? 'Author @' + m.author : ''})))]
      .filter(inSpace).filter(t => matchesQuery(t.title)).sort((a: any,b: any) => b.updatedAt - a.updatedAt).slice(0, state.view === 'full' ? 8 : 6)
    return widgetShell('recent', i, total, null, items.length ? '<ul class="timeline">' + items.map((t: any) =>
      `<li class="tl">${icon('pulse',15)}<div><a class="t" data-act="gitlab-open" href="${esc(t.url)}">${esc(t.title)}</a><div class="meta">${esc(project(t.projectId)?.name)} ${esc(t.ref)} ${esc(t.who || '')}</div></div><time title="${esc(abs(t.updatedAt))}">${esc(rel(t.updatedAt))}</time></li>`).join('') + '</ul>' : '<div class="empty">No synced GitLab activity.</div>')
  }
  const all = moments()
  const limit = state.view === 'full' ? 8 : 6
  const resume = all.find((m) => m.kind === 'session')
  const iconFor = (m: Moment) =>
    m.kind === 'session' ? 'agent' : m.kind === 'done' ? 'check' : m.kind === 'blocker' ? 'flag' : m.kind === 'decision' ? 'bulb' : person(m.who).kind === 'bot' ? 'bot' : 'pulse'
  let body = ''
  if (resume) {
    const p = project(resume.projectId)
    body += `<div class="resume">
      <div><div class="eyebrow">Pick up where you left off</div><div class="t">${esc(clip(resume.text, 110))}</div>
      <div class="meta">${resume.running ? '<span class="live">Running</span>' : ''}<span>${esc(person(resume.who).name)}</span>${resume.sub ? `<span class="sep"></span><span>${esc(resume.sub)}</span>` : ''}${p ? `<span class="sep"></span><span>${esc(p.name)}</span>` : ''}<span class="sep"></span><time title="${esc(abs(resume.at))}">${esc(rel(resume.at))}</time></div></div>
      ${resume.workspaceId ? `<button class="btn sm" data-act="ws-open" data-id="${esc(resume.workspaceId)}" data-key="resume">${icon('open', 14)}Open</button>` : ''}
    </div>`
  }
  const rest = all.filter((m) => m !== resume).slice(0, limit)
  if (!all.length) {
    body += `<div class="empty"><strong>No activity yet.</strong><span>Agent sessions in Orca show up here, plus anything logged with <code>dash log</code>.</span></div>`
  } else {
    body += `<ul class="timeline">${rest
      .map((m) => {
        const p = project(m.projectId)
        const k = person(m.who).kind
        return `<li class="tl"><span class="ico ${esc(m.kind === 'session' ? 'agent' : m.kind === 'done' ? 'done' : m.kind === 'blocker' ? 'blocker' : k)}">${icon(iconFor(m), 15)}</span>
          <div><div class="txt">${m.kind === 'done' ? 'Finished: ' : ''}${esc(clip(m.text, 120))}</div>
          <div class="meta">${m.running ? '<span class="live">Running</span>' : ''}<span>${esc(person(m.who).name)}</span>${p ? `<span class="sep"></span><span>${esc(p.name)}</span>` : m.sub ? `<span class="sep"></span><span>${esc(m.sub)}</span>` : ''}</div></div>
          <time title="${esc(abs(m.at))}">${esc(rel(m.at))}</time></li>`
      })
      .join('')}</ul>`
  }
  return widgetShell('recent', i, total, null, body)
}

function renderProjects(i: number, total: number): string {
  const list = state.data.projects
    .filter((p: any) => space() === 'all' || p.space === space())
    .map((p: any) => ({ p, at: lastActivity(p) }))
    .sort((a: any, b: any) => (a.p.status === 'done' ? 1 : 0) - (b.p.status === 'done' ? 1 : 0) || b.at - a.at)
  const cards = list
    .map(({ p, at }: any) => {
      const tasks = state.data.tasks.filter((t: any) => t.projectId === p.id)
      const overview = projectTaskOverview(tasks)
      const pct = tasks.length ? Math.round((overview.done / tasks.length) * 100) : 0
      const wiki = featuresPageFor(p)
      const linked = orcaProjectFor(p)
      const repoIds = linkedOrcaIds(p)
      const running = !state.data.gitlabReadOnly && state.orca.workspaces.some((w) => w.projectId && repoIds.has(w.projectId) && w.state === 'working')
      const count = p.phases?.length || 0
      const phaseLabel = count > 1 && p.phase ? `Phase ${p.phases.indexOf(p.phase) + 1} of ${count} · ${p.phase}` : p.phase
      return `<article class="card ${esc(p.status)}${state.projectFilter === p.id ? ' selected' : ''}">
        <div class="card-head">
          <div><h3><button class="title-link" data-act="project-page" data-id="${esc(p.id)}" data-key="pp-${esc(p.id)}" title="Open the project page">${esc(p.name)}</button></h3><div class="phase">${phaseLabel ? esc(phaseLabel) : p.status === 'active' ? 'No phase set' : esc(p.status[0].toUpperCase() + p.status.slice(1))}${p.status !== 'active' && p.phase ? ` · ${esc(p.status)}` : ''}</div></div>
          <button class="space-tag" data-act="project-space" data-id="${esc(p.id)}" data-key="ps-${esc(p.id)}" title="Move to the other space"><span class="dot ${esc(p.space || '')}"></span>${esc(spaceName(p.space))}</button>
        </div>
        <div><div class="bar ${esc(p.space || '')}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(p.name)} progress"><i style="width:${pct}%"></i></div>
          <div class="meta" style="margin-top:4px"><span>${overview.summary}</span>${running ? '<span class="live">Agent working</span>' : ''}</div></div>
        ${p.next && !state.data.gitlabReadOnly ? `<div class="next"><b>Milestone</b>${esc(clip(p.next, 90))}</div>` : ''}
        ${overview.nextLink}
        ${wiki ? `<div><a class="btn sm" data-act="wiki-open" data-key="features-${esc(p.id)}" href="${esc(wiki)}">Open project wiki</a></div>` : ''}
        ${projectRepos(p).some((r) => r.gitlabUrl) ? `<div><button class="btn sm" data-act="gitlab-sync" data-id="${esc(p.id)}" data-key="gs-${esc(p.id)}" ${syncingProjects.has(p.id) ? 'disabled' : ''}>${icon('refresh', 14)}${syncingProjects.has(p.id) ? 'Syncing…' : 'Sync GitLab issues'}</button>
          ${p.gitlabLastSyncedAt ? `<span class="meta" title="${esc(abs(p.gitlabLastSyncedAt))}">Last synced ${esc(rel(p.gitlabLastSyncedAt))}</span>` : ''}
          ${(p.gitlabSyncFailed ?? []).map((f: any) => `<div class="meta sync-failed">Could not sync ${esc(f.url)}: ${esc(f.message)}</div>`).join('')}</div>` : ''}
        <div class="card-foot">
          <span title="${esc(at ? abs(at) : '')}">${at ? `Touched ${rel(at)}` : ''}</span>
          <span class="w-actions">
            <button class="btn sm ghost" data-act="project-wiki" data-id="${esc(p.id)}" data-key="wiki-${esc(p.id)}" aria-label="Wiki pages for ${esc(p.name)}">Wiki pages</button>
            <button class="icon-btn" data-act="project-filter" data-id="${esc(p.id)}" data-key="pf-${esc(p.id)}" aria-pressed="${state.projectFilter === p.id}" aria-label="Show ${esc(p.name)} tasks" title="Show its tasks">${icon('flag')}</button>
            <button class="icon-btn" data-act="task-new" data-id="${esc(p.id)}" data-key="pn-${esc(p.id)}" aria-label="Add a task to ${esc(p.name)}" title="Add task">${icon('plus')}</button>
            ${linked ? `<button class="icon-btn" data-act="project-open" data-id="${esc(p.orcaProjectId)}" data-key="po-${esc(p.id)}" aria-label="Open ${esc(p.name)} in Orca" title="Open in Orca">${icon('open')}</button>` : ''}
            <button class="icon-btn" data-act="project-edit" data-id="${esc(p.id)}" data-key="pe-${esc(p.id)}" aria-label="Edit ${esc(p.name)}" title="Edit project">${icon('edit')}</button>
          </span>
        </div>
      </article>`
    })
    .join('')
  const linkedIds = new Set(state.data.projects.flatMap((p: any) => [...linkedOrcaIds(p)]))
  const fresh = state.data.gitlabReadOnly ? [] : state.orca.projects.filter((o) => !o.hidden && !linkedIds.has(o.id) && !state.data.ignoredOrcaProjects.includes(o.id))
  const discover = fresh.length
    ? `<div class="discover"><div class="eyebrow">New in Orca: sort into a space</div><ul class="list">${fresh
        .map(
          (o) => `<li class="row"><span class="dot"></span><div class="main"><span>${esc(o.name)}</span><span class="meta">${esc(o.kind)} · ${esc(o.path || '')}</span></div>
            <div class="acts">${state.data.spaces
              .map((s: any) => `<button class="btn sm" data-act="discover-add" data-id="${esc(o.id)}" data-space="${esc(s.id)}" data-key="da-${esc(o.id)}-${esc(s.id)}"><span class="dot ${esc(s.id)}"></span>${esc(s.name)}</button>`)
              .join('')}<button class="icon-btn" data-act="discover-ignore" data-id="${esc(o.id)}" data-key="di-${esc(o.id)}" aria-label="Ignore ${esc(o.name)}" title="Ignore">${icon('eyeOff')}</button></div></li>`
        )
        .join('')}</ul></div>`
    : ''
  const body =
    (cards ? `<div class="cards">${cards}</div>` : `<div class="empty"><strong>No projects in this space.</strong><span>Add one, or sort your Orca projects below.</span></div>`) + discover
  return widgetShell(
    'projects',
    i,
    total,
    list.length,
    body,
    `<button class="btn sm ghost" data-act="project-new" data-key="project-new">${icon('plus', 14)}Project</button>`
  )
}

function renderOutstanding(i: number, total: number): string {
  let tasks = rankTasks(openTasks())
  if (state.filter === 'mine') tasks = tasks.filter((t: any) => !t.assignee || t.assignee === 'me')
  if (state.filter === 'bots') tasks = tasks.filter((t: any) => state.data.gitlabReadOnly ? t.assignee !== 'me' && t.assignee !== 'Unassigned' : t.assignee && t.assignee !== 'me')
  if (state.filter === 'blocked') tasks = tasks.filter((t: any) => t.status === 'blocked')
  if (state.projectFilter) tasks = tasks.filter((t: any) => t.projectId === state.projectFilter)
  const groups = new Map<string, any[]>()
  for (const t of tasks) {
    const k = t.projectId || ''
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(t)
  }
  const filters = (['all', 'mine', 'bots', 'blocked'] as const)
    .map(
      (f) =>
        `<button class="btn sm ${state.filter === f ? '' : 'ghost'}" aria-pressed="${state.filter === f}" data-act="filter" data-id="${f}" data-key="f-${f}">${
          { all: 'All', mine: 'Mine', bots: state.data.gitlabReadOnly ? 'Assigned to others' : 'Bots & agents', blocked: 'Blocked' }[f]
        }</button>`
    )
    .join('')
  const pf = project(state.projectFilter)
  const expansion = new Map(Array.from(document.querySelectorAll<HTMLDetailsElement>('details[data-group-key]'), el => [el.dataset.groupKey, el.open]))
  const groupAttrs = (key: string, initial: boolean) => `data-group-key="${esc(key)}" ${(expansion.get(key) ?? initial) ? 'open' : ''}`
  const head = `<div class="filters">${filters}${pf ? `<button class="btn sm" data-act="project-filter" data-id="${esc(pf.id)}" data-key="pf-clear">${esc(pf.name)} <span aria-hidden="true">✕</span><span class="sr">(clear project filter)</span></button>` : ''}</div>`
  const groupHtml = [...groups.entries()]
    .map(([pid, list]) => {
      const p = project(pid)
      if (state.data.gitlabReadOnly) {
        const epics = new Map<string, any[]>()
        for (const task of list) { const group = epics.get(task.phase) || []; group.push(task); epics.set(task.phase, group) }
        return `<details class="group" ${groupAttrs(pid, true)}><summary>${esc(p.name)} (${list.length})</summary>${[...epics].map(([name, members]) =>
          `<details class="group" ${groupAttrs(JSON.stringify([pid, name]), false)}><summary>${esc(name || 'No epic')} (${members.length})</summary><ul class="list">${members.map(t => taskRow(t, { showProject: false, showPhase: false })).join('')}</ul></details>`).join('')}</details>`
      }
      return `<div class="group"><div class="group-head"><span class="dot ${esc(p?.space || '')}"></span>${esc(p ? p.name : 'No project')} <span class="n">${list.length}</span></div>
        <ul class="list">${list.map((t) => taskRow(t, { showProject: false })).join('')}</ul></div>`
    })
    .join('')
  const add = `<div class="add-inline">${icon('plus', 16)}<label class="sr" for="quick-task">Add a task</label><input id="quick-task" type="text" data-key="quick-task" placeholder="Add a task${pf ? ` to ${esc(pf.name)}` : ''}… (Enter)" data-act-enter="quick-task"></div>`
  const body = head + (groupHtml || `<div class="empty"><strong>All clear.</strong><span>Nothing outstanding here.</span></div>`) + add
  return widgetShell('outstanding', i, total, tasks.length, body)
}

function renderInbox(i: number, total: number): string {
  const ideas = inboxIdeas()
  if (state.data.gitlabReadOnly) return widgetShell('inbox', i, total, ideas.length, ideas.length ? '<ul class="list">' + ideas.map((idea: any) => taskRow(idea)).join('') + '</ul>' : '<div class="empty">No open GitLab issues labeled idea or proposal.</div>')
  const body = ideas.length
    ? `<ul class="list">${ideas
        .map((idea: any) => {
          const p = project(idea.projectId)
          return `<li class="row">
            <span style="color:var(--muted-fg)">${icon('bulb', 15)}</span>
            <div class="main"><button class="t" data-act="idea-edit" data-id="${esc(idea.id)}" data-key="i-${esc(idea.id)}">${esc(idea.text)}</button>
              <div class="meta">${whoHtml(idea.by)}<span class="sep"></span><time title="${esc(abs(idea.createdAt))}">${esc(rel(idea.createdAt))}</time>${p ? `<span class="sep"></span><span>${esc(p.name)}</span>` : idea.space ? `<span class="sep"></span><span>${esc(spaceName(idea.space))}</span>` : ''}</div></div>
            <div class="acts">
              <button class="icon-btn" data-act="idea-promote" data-id="${esc(idea.id)}" data-key="ip-${esc(idea.id)}" aria-label="Make “${esc(clip(idea.text, 40))}” a task" title="Make it a task">${icon('arrowRight')}</button>
              <button class="icon-btn hov" data-act="idea-archive" data-id="${esc(idea.id)}" data-key="ia-${esc(idea.id)}" aria-label="Archive idea" title="Archive">${icon('archive')}</button>
            </div></li>`
        })
        .join('')}</ul>`
    : `<div class="empty"><strong>Inbox zero.</strong><span>Capture anything above, with or without a project. Bots can add ideas too: <code>dash idea "…" --by bot:Name</code>.</span></div>`
  return widgetShell('inbox', i, total, ideas.length, body)
}

// ---------------------------------------------------------------------------------------------
// capture bar (built once so typing is never interrupted)

function buildCapture(): void {
  $('#capture').innerHTML = `
    <form class="capture" id="capture-form" autocomplete="off">
      <div class="seg" role="group" aria-label="Capture as">
        <button type="button" data-kind="idea" aria-pressed="true">${icon('bulb', 14)}Idea</button>
        <button type="button" data-kind="task" aria-pressed="false">${icon('check', 14)}Task</button>
        <button type="button" data-kind="log" aria-pressed="false">${icon('pulse', 14)}Log</button>
      </div>
      <div class="capture-row">
        <label class="sr" for="capture-text">Capture</label>
        <input type="text" id="capture-text" placeholder="Capture an idea…" />
        <label class="sr" for="capture-project">Project</label>
        <select id="capture-project"></select>
        <button class="btn primary sm" type="submit">Add</button>
      </div>
      <div class="hint">Enter to save · <span class="kbd">/</span> to jump here · <span class="kbd">⌥1</span> idea <span class="kbd">⌥2</span> task <span class="kbd">⌥3</span> log</div>
    </form>`
  $('#capture-form').addEventListener('submit', (e) => {
    e.preventDefault()
    void capture()
  })
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) b.addEventListener('click', () => setKind(b.dataset.kind as any))
}

function setKind(kind: 'idea' | 'task' | 'log') {
  state.kind = kind
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind))
  $<HTMLInputElement>('#capture-text').placeholder = { idea: 'Capture an idea…', task: 'Add a task…', log: 'Log what you just did…' }[kind]
  $<HTMLInputElement>('#capture-text').focus()
}

function renderCaptureOptions() {
  const sel = $<HTMLSelectElement>('#capture-project')
  if (document.activeElement === sel) return
  const keep = sel.value
  const projects = state.data.projects.filter((p: any) => p.status !== 'done' && (space() === 'all' || p.space === space()))
  sel.innerHTML =
    `<option value="">${space() === 'all' ? 'No project' : `${esc(spaceName(space()))} (no project)`}</option>` +
    projects.map((p: any) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')
  sel.value = projects.some((p: any) => p.id === keep) ? keep : state.projectFilter && projects.some((p: any) => p.id === state.projectFilter) ? state.projectFilter : ''
}

let capturing = false
async function capture() {
  if (capturing || !state.data) return
  const input = $<HTMLInputElement>('#capture-text')
  const text = input.value.trim()
  if (!text) return
  const projectId = $<HTMLSelectElement>('#capture-project').value || undefined
  const sp = !projectId && space() !== 'all' ? space() : undefined
  capturing = true
  try {
    const r =
      state.kind === 'idea'
        ? await op('addIdea', { text, projectId, space: sp }, 'Idea captured')
        : state.kind === 'task'
          ? await op('addTask', { title: text, projectId, space: sp }, 'Task added')
          : await op('log', { text, projectId, space: sp, kind: 'progress' }, 'Logged')
    if (r && input.value.trim() === text) input.value = ''
  } finally { capturing = false }
}

// ---------------------------------------------------------------------------------------------
// dialogs

/**
 * Asks a yes/no question in the page. Orca turns dialogs off in plugin frames, so
 * window.confirm answers false there without showing anything.
 */
function ask(message: string, okLabel: string): Promise<boolean> {
  const dlg = $<HTMLDialogElement>('#ask')
  if (dlg.open) return Promise.resolve(false)
  dlg.innerHTML = `<p id="ask-message">${esc(message)}</p>
    <div class="dialog-foot"><div class="right"><button type="button" class="btn" value="cancel">Cancel</button><button type="button" class="btn primary" value="ok">${esc(okLabel)}</button></div></div>`
  return new Promise((resolve) => {
    let answer = false
    dlg.querySelector('button[value="ok"]')!.addEventListener('click', () => { answer = true; dlg.close() })
    dlg.querySelector('button[value="cancel"]')!.addEventListener('click', () => dlg.close())
    // Escape closes the dialog too: that counts as Cancel.
    dlg.addEventListener('close', () => resolve(answer), { once: true })
    dlg.showModal()
    dlg.querySelector<HTMLElement>('button[value="ok"]')?.focus()
  })
}

function openDialog(html: string, onSubmit: (f: FormData, submitter: string) => Promise<boolean | void>) {
  const dlg = $<HTMLDialogElement>('#dlg')
  dlg.innerHTML = `<form method="dialog">${html}<div id="dialog-error" role="alert"></div></form>`
  dlg.setAttribute('aria-labelledby', 'dialog-title')
  const heading = dlg.querySelector('h2')
  if (heading) heading.id = 'dialog-title'
  let submitting = false
  const form = dlg.querySelector('form')!
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const submitter = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value || 'save'
    if (submitter === 'cancel') return dlg.close()
    if (submitting) return
    submitting = true
    dialogSaveFailed = false
    try {
      const keep = await onSubmit(new FormData(form), submitter)
      if (keep !== true && !dialogSaveFailed) dlg.close()
    } catch (error) {
      $('#dialog-error').textContent = (error as Error).message
    } finally { submitting = false }
  })
  dlg.showModal()
  dlg.querySelector<HTMLElement>('input, textarea, select')?.focus()
}

const opt = (v: string, label: string, sel: unknown) => `<option value="${esc(v)}" ${String(sel ?? '') === v ? 'selected' : ''}>${esc(label)}</option>`
const projectOptions = (sel: string | null) => opt('', 'No project', sel || '') + state.data.projects.map((p: any) => opt(p.id, p.name, sel)).join('')
const spaceOptions = (sel: string | null, none = 'Unsorted') => opt('', none, sel || '') + state.data.spaces.map((s: any) => opt(s.id, s.name, sel)).join('')
const peopleOptions = (sel: string) => state.data.people.map((p: any) => opt(p.id, p.id === 'me' ? 'Me' : `${p.name} (${p.kind})`, sel)).join('')
const foot = (del?: string) =>
  `<div class="dialog-foot">${del ? `<button class="btn danger" value="delete">${icon('trash', 14)}${del}</button>` : ''}<div class="right"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div></div>`

function editTask(id: string | null, presetProject?: string, presetPhase = '') {
  const t = id ? state.data.tasks.find((x: any) => x.id === id) : { title: '', status: 'todo', priority: 'normal', assignee: 'me', notes: '', projectId: presetProject || null, space: null, focus: false }
  if (!t) return
  const initialPhase = id ? t.phase || '' : presetPhase
  openDialog(
    `<h2>${id ? 'Edit task' : 'New task'}</h2>
     ${t.gitlab ? `<div class="field"><b>GitLab #${esc(t.gitlab.iid)}</b>
       <input readonly aria-label="GitLab issue URL" value="${esc(t.gitlab.url)}">
       <span class="meta">Set the issue’s parent epic in GitLab to change its phase.</span>
       <span class="meta">${[t.gitlab.state, ...(t.gitlab.assignees || []).map((u: string) => '@' + u), t.gitlab.milestone, ...(t.gitlab.labels || []), t.due].filter(Boolean).map(esc).join(' · ')}</span>
       ${t.gitlab.description ? `<details><summary>Issue description</summary><p style="white-space:pre-wrap">${esc(t.gitlab.description)}</p></details>` : ''}</div>` : ''}
     <div class="field"><label for="f-title">Title</label><input id="f-title" name="title" required value="${esc(t.title)}"></div>
     <div class="fields-2">
       <div class="field"><label for="f-project">Project</label><select id="f-project" name="projectId">${projectOptions(t.projectId)}</select></div>
       <div class="field"><label for="f-phase">Phase</label><select id="f-phase" name="phase"></select></div>
       <div class="field"><label for="f-space">Space (if no project)</label><select id="f-space" name="space">${spaceOptions(t.space)}</select></div>
       <div class="field"><label for="f-status">Status</label><select id="f-status" name="status">${['todo', 'doing', 'blocked', 'done'].map((s) => opt(s, STATUS_LABEL[s], t.status)).join('')}</select></div>
       <div class="field"><label for="f-priority">Priority</label><select id="f-priority" name="priority">${['high', 'normal', 'low'].map((s) => opt(s, s[0].toUpperCase() + s.slice(1), t.priority)).join('')}</select></div>
     </div>
     <div class="field"><label for="f-assignee">Who’s on it</label><select id="f-assignee" name="assignee">${peopleOptions(t.assignee || 'me')}</select></div>
     <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" name="notes">${esc(t.notes)}</textarea></div>
     <label class="meta"><input type="checkbox" name="focus" ${t.focus ? 'checked' : ''}> Pin to Focus</label>
     ${id ? `<div class="meta">Added by ${whoHtml(t.by)} · ${esc(abs(t.createdAt))}</div>` : ''}
     ${foot(id ? 'Delete' : undefined)}`,
    async (f, action) => {
      if (action === 'delete') return void (await op('deleteTask', { id }, 'Task deleted'))
      const phase = String(f.get('phase') || '')
      const projectId = String(f.get('projectId') || '') || null
      const patch = {
        title: String(f.get('title')),
        projectId,
        ...((!t.gitlab || projectId !== t.gitlab.linkedProject) && (!id || phase !== initialPhase || projectId !== t.projectId) ? { phase } : {}),
        space: String(f.get('space') || '') || null,
        status: String(f.get('status')),
        priority: String(f.get('priority')),
        assignee: String(f.get('assignee')),
        notes: String(f.get('notes') || ''),
        focus: f.get('focus') === 'on'
      }
      if (id) await op('updateTask', { id, patch }, 'Saved')
      else await op('addTask', { ...patch }, 'Task added')
    }
  )
  const projectSelect = $<HTMLSelectElement>('#f-project')
  const phaseSelect = $<HTMLSelectElement>('#f-phase')
  const showPhases = (selected: string) => {
    const phases: string[] = project(projectSelect.value)?.phases || []
    phaseSelect.disabled = !phases.length || Boolean(t.gitlab && projectSelect.value === t.gitlab.linkedProject)
    phaseSelect.innerHTML = opt('', 'Unassigned', selected) + phases.map((name) => opt(name, name, selected)).join('')
    phaseSelect.value = phases.includes(selected) ? selected : ''
  }
  projectSelect.value = t.projectId || ''
  showPhases(initialPhase)
  projectSelect.addEventListener('change', () => showPhases(''))
}

function showProjectWiki(id: string) {
  const p = project(id)
  if (!p) return
  const pages = projectWikiPages(p.wikiPages, state.data.tasks.filter((t: any) => t.projectId === id))
  openDialog(
    `<h2>${esc(p.name)} wiki pages</h2>
     ${pages.length ? `<ul class="wiki-pages">${pages.map(({ url, title }) =>
       `<li><a href="${esc(url)}" data-act="wiki-open">${esc(title)}</a></li>`).join('')}</ul>` :
       '<p>No pages linked yet. Paste a wiki page URL in the project editor to pin it here.</p>'}
     <a href="${esc(wikiSearchUrl(p.name))}" data-act="wiki-search" data-id="${esc(p.id)}">Search the wiki for ${esc(p.name)}</a>
     <div class="dialog-foot"><button class="btn" value="cancel">Close</button></div>`,
    async () => {}
  )
}

function editProject(id: string | null, preset: any = {}) {
  const p = id ? project(id) : { name: '', space: space() === 'all' ? null : space(), status: 'active', phase: '', next: '', goal: '', orcaProjectId: null, ...preset }
  if (!p) return
  // Orca projects linked to another dashboard project are not offered; this project's own stay.
  const taken = new Set(state.data.projects.filter((x: any) => x.id !== id).flatMap((x: any) => [...linkedOrcaIds(x)]))
  const free = state.orca.projects.filter((o) => !taken.has(o.id))
  // A stored id Orca no longer offers stays selectable, so saving without changes keeps it.
  const orcaSelect = (selected: string | null) =>
    opt('', 'Not linked', selected || '') + free.map((o) => opt(o.id, o.name, selected)).join('') +
    (selected && !free.some((o) => o.id === selected) ? opt(selected, `${selected} (not found in Orca)`, selected) : '')
  const orcaOpts = orcaSelect(p.orcaProjectId)
  const savedPhases: string[] = p.phases || (p.phase ? [p.phase] : [])
  const linked = projectRepos(p).some((repo) => repo.gitlabUrl)
  const phaseRow = (name: string, current: boolean) =>
    `<div class="phase-row" data-original="${esc(name)}"><input name="phaseName" aria-label="Phase name" placeholder="Phase name" required value="${esc(name)}">
       <label><input type="radio" name="currentPhase" ${current ? 'checked' : ''}> Current</label>
       <button type="button" class="icon-btn" data-phase-up aria-label="Move phase up" title="Move phase up">${icon('up', 14)}</button>
       <button type="button" class="btn sm ghost" data-phase-remove>Remove</button></div>`
  const repoRow = (r: { orcaProjectId?: string | null; gitlabUrl?: string | null }) =>
    `<div class="repo-row"><select name="repoOrca" aria-label="Orca project" data-value="${esc(r.orcaProjectId ?? '')}">${orcaSelect(r.orcaProjectId ?? null)}</select>
       <input type="url" name="repoGitlab" aria-label="GitLab project URL" value="${esc(r.gitlabUrl)}" placeholder="https://gitlab.com/group/project">
       <button type="button" class="btn sm ghost" data-repo-remove>Remove</button></div>`
  openDialog(
    `<h2>${id ? 'Edit project' : 'New project'}</h2>
     <div class="field"><label for="p-name">Name</label><input id="p-name" name="name" required value="${esc(p.name)}"></div>
     <div class="fields-2">
       <div class="field"><label for="p-space">Space</label><select id="p-space" name="space">${spaceOptions(p.space)}</select></div>
       <div class="field"><label for="p-status">Status</label><select id="p-status" name="status">${['active', 'paused', 'done'].map((s) => opt(s, s[0].toUpperCase() + s.slice(1), p.status)).join('')}</select></div>
     </div>
     <fieldset class="repos" id="project-phases"><legend>Project phases</legend>
       ${linked ? `<label for="p-current-epic">Current GitLab epic</label>
         <select id="p-current-epic" name="currentEpic">${opt('', 'None selected', p.phase)}${(p.gitlabEpics || []).map((epic: any) => opt(epic.label, epic.label, p.phase)).join('')}</select>
         <p class="meta">Create phases as group epics in GitLab, then sync the project.</p>` :
       `<div id="phase-rows">${savedPhases.map((name) => phaseRow(name, name === p.phase)).join('')}</div>
       <button type="button" class="btn sm" data-phase-add>Add phase</button>`}</fieldset>
     <div class="field"><label for="p-next">Next milestone</label><input id="p-next" name="next" value="${esc(p.next)}"></div>
     <div class="field"><label for="p-goal">Goal</label><textarea id="p-goal" name="goal">${esc(p.goal)}</textarea></div>
     <div class="field"><label for="p-orca">Orca project</label><select id="p-orca" name="orcaProjectId" data-value="${esc(p.orcaProjectId ?? '')}">${orcaOpts}</select></div>
     <div class="field"><label for="p-gitlab">GitLab project URL</label><input id="p-gitlab" type="url" name="gitlabUrl" value="${esc(p.gitlabUrl)}" placeholder="https://gitlab.com/group/project"></div>
     <fieldset class="repos"><legend>More repositories</legend>
       <div id="repo-rows">${(Array.isArray(p.repos) ? p.repos : []).map(repoRow).join('')}</div>
       <button type="button" class="btn sm" data-repo-add>Add repository</button></fieldset>
     <label class="meta"><input type="checkbox" name="gitlabAutoSync" ${p.gitlabAutoSync === true ? 'checked' : ''}> Sync GitLab issues and epics every 15 minutes while Orca is running</label>
     <div class="field"><label for="p-features">Wiki Features page</label><input id="p-features" type="url" name="featuresPage" value="${esc(p.featuresPage)}" placeholder="https://wiki.appitech.hevs.ch/doc/features-…"></div>
     <div class="field"><label for="p-notes">Wiki meeting notes</label><input id="p-notes" type="url" name="meetingNotes" value="${esc(p.meetingNotes)}" placeholder="https://wiki.appitech.hevs.ch/doc/…"></div>
     <div class="field"><label for="p-wiki">Pinned Appitech wiki pages (one URL per line)</label><textarea id="p-wiki" name="wikiPages" rows="3">${esc(Array.isArray(p.wikiPages) ? p.wikiPages.join('\n') : '')}</textarea></div>
     ${foot(id ? 'Delete project' : undefined)}`,
    async (f, action) => {
      if (action === 'delete') {
        if (!(await ask(`Delete "${p.name}"? Its tasks and ideas stay, without a project.`, 'Delete project'))) return true
        if (state.projectFilter === id) state.projectFilter = null
        return void (await op('deleteProject', { id }, 'Project deleted'))
      }
      const phases = f.getAll('phaseName').map((name) => String(name).trim())
      const origins = Array.from(form.querySelectorAll<HTMLElement>('.phase-row'), (row) => row.dataset.original || null)
      const planEdited = !linked && (JSON.stringify(phases) !== JSON.stringify(savedPhases) || origins.some((name, i) => name !== phases[i]))
      const currentRow = form.querySelector('input[name=currentPhase]:checked')?.closest('.phase-row')
      const phase = linked ? String(f.get('currentEpic') || '') : currentRow?.querySelector<HTMLInputElement>('[name=phaseName]')?.value.trim() || ''
      const patch = {
        name: String(f.get('name')).trim(),
        space: String(f.get('space') || '') || null,
        status: String(f.get('status')),
        ...(planEdited ? { phases, phase, ...(id ? { phaseEdit: { before: savedPhases, origins } } : {}) } : {}),
        ...(phase !== p.phase ? { phase } : {}),
        next: String(f.get('next') || ''),
        goal: String(f.get('goal') || ''),
        orcaProjectId: String(f.get('orcaProjectId') || '') || null,
        gitlabUrl: String(f.get('gitlabUrl') || '').trim() || null,
        gitlabAutoSync: f.get('gitlabAutoSync') === 'on',
        featuresPage: String(f.get('featuresPage') || '').trim() || null,
        meetingNotes: String(f.get('meetingNotes') || '').trim() || null,
        repos: f.getAll('repoOrca')
          .map((o, i) => ({ orcaProjectId: String(o) || null, gitlabUrl: String(f.getAll('repoGitlab')[i] ?? '').trim() || null }))
          .filter((r) => r.orcaProjectId || r.gitlabUrl),
        wikiPages: String(f.get('wikiPages') || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      }
      if (id) await op('updateProject', { id, patch }, 'Saved')
      else await op('addProject', patch, 'Project added')
    }
  )
  const form = $('#dlg form')
  // Set each select from its stored id, so the choice does not depend on how the markup was parsed.
  for (const select of form.querySelectorAll<HTMLSelectElement>('select[data-value]')) select.value = select.dataset.value!
  form.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const rows = form.querySelector<HTMLElement>('#phase-rows')!
    if (target.closest('[data-phase-add]')) {
      rows.insertAdjacentHTML('beforeend', phaseRow('', !rows.children.length))
      rows.lastElementChild?.querySelector<HTMLInputElement>('[name=phaseName]')?.focus()
      return
    }
    const row = target.closest<HTMLElement>('.phase-row')
    if (row && target.closest('[data-phase-up]')) {
      if (row.previousElementSibling) rows.insertBefore(row, row.previousElementSibling)
      return
    }
    if (row && target.closest('[data-phase-remove]')) {
      const wasCurrent = Boolean(row.querySelector('input:checked'))
      const next = row.nextElementSibling || row.previousElementSibling
      row.remove()
      const radio = next?.querySelector<HTMLInputElement>('input[type=radio]')
      if (wasCurrent && radio) radio.checked = true
      return
    }
    if (target.closest('[data-repo-add]')) {
      e.preventDefault()
      const row = document.createElement('div')
      row.innerHTML = repoRow({})
      $('#repo-rows').append(row.firstElementChild!)
    } else {
      const remove = target.closest('[data-repo-remove]')
      if (!remove) return
      e.preventDefault()
      remove.closest('.repo-row')?.remove()
    }
  })
}

function editIdea(id: string) {
  const idea = state.data.ideas.find((x: any) => x.id === id)
  if (!idea) return
  openDialog(
    `<h2>Idea</h2>
     <div class="field"><label for="i-text">Idea</label><textarea id="i-text" name="text" required>${esc(idea.text)}</textarea></div>
     <div class="fields-2">
       <div class="field"><label for="i-project">Project</label><select id="i-project" name="projectId">${projectOptions(idea.projectId)}</select></div>
       <div class="field"><label for="i-space">Space</label><select id="i-space" name="space">${spaceOptions(idea.space, 'Any')}</select></div>
     </div>
     <div class="meta">From ${whoHtml(idea.by)} · ${esc(abs(idea.createdAt))}</div>
     ${foot('Delete')}`,
    async (f, action) => {
      if (action === 'delete') return void (await op('deleteIdea', { id }, 'Idea deleted'))
      await op('updateIdea', { id, patch: { text: String(f.get('text')), projectId: String(f.get('projectId') || '') || null, space: String(f.get('space') || '') || null } }, 'Saved')
    }
  )
}

function editSpaces() {
  openDialog(
    `<h2>Spaces</h2>
     ${state.data.spaces.map((s: any) => `<div class="field"><label for="s-${esc(s.id)}"><span class="dot ${esc(s.id)}" style="display:inline-block;margin-right:6px"></span>${esc(s.id)}</label><input id="s-${esc(s.id)}" name="${esc(s.id)}" value="${esc(s.name)}" required></div>`).join('')}
     ${foot()}`,
    async (f) => {
      for (const s of state.data.spaces) {
        const name = String(f.get(s.id) || '').trim()
        if (name && name !== s.name) await op('renameSpace', { id: s.id, name })
      }
    }
  )
}

// ---------------------------------------------------------------------------------------------
// layout

async function moveWidget(w: WidgetId, dir: -1 | 1) {
  const layout = state.data.prefs.layout[state.view]
  const visible = layout.order.filter((x: WidgetId) => !layout.hidden.includes(x))
  const at = visible.indexOf(w)
  const swap = visible[at + dir]
  if (!swap) return
  const order = [...layout.order]
  const a = order.indexOf(w)
  const b = order.indexOf(swap)
  ;[order[a], order[b]] = [order[b], order[a]]
  await op('setPrefs', { view: state.view, layout: { order } })
}

// ---------------------------------------------------------------------------------------------
// events

async function onAction(el: HTMLElement) {
  const act = el.dataset.act!
  const id = el.dataset.id!
  if (act === 'gitlab-open' || (state.data?.gitlabReadOnly && act === 'external-link')) {
    const href = el.getAttribute('href')
    if (href) await request('dash.openGitlab', {url: href})
    return
  }
  if (act === 'task-edit' && state.data?.gitlabReadOnly) {
    const url = state.data.tasks.find((t: any) => t.id === id)?.gitlab.url
    if (url) await request('dash.openGitlab', {url})
    return
  }
  switch (act) {
    case 'space':
      state.projectFilter = null
      return op('setPrefs', { view: state.view, space: id })
    case 'refresh':
      await load()
      return toast('Dashboard refreshed')
    case 'customize':
      state.customize = !state.customize
      return render()
    case 'open-full': {
      const r = await request('dash.openFull', {})
      if (!r.opened) toast(r.message || 'Could not open the full dashboard')
      return
    }
    case 'task-toggle': {
      const t = state.data.tasks.find((x: any) => x.id === id)
      return op('updateTask', { id, patch: { status: t.status === 'done' ? 'todo' : 'done' } }, t.status === 'done' ? 'Reopened' : 'Done. Nice.')
    }
    case 'task-status': {
      const t = state.data.tasks.find((x: any) => x.id === id)
      return op('updateTask', { id, patch: { status: NEXT_STATUS[t.status] } })
    }
    case 'task-focus': {
      const t = state.data.tasks.find((x: any) => x.id === id)
      return op('updateTask', { id, patch: { focus: !t.focus } }, t.focus ? 'Unpinned' : 'Pinned to Focus')
    }
    case 'task-edit':
      return editTask(id)
    case 'task-new':
      return editTask(null, id, el.dataset.phase)
    case 'task-agent': {
      const t = state.data.tasks.find((x: any) => x.id === id)
      const review = [t.gitlab?.description, t.notes].filter(Boolean).join('\n\n')
      if (!(await ask(`Start an agent on “${t.title}” in this project’s latest Orca workspace?${review ? `\n\nReview task details:\n${review}` : ''}`, 'Start agent'))) return
      const r = await request('dash.sendToAgent', { taskId: id })
      toast(r.message || (r.started ? 'Agent started. It will update the dashboard as it goes.' : 'Could not start an agent'))
      return
    }
    case 'idea-promote':
      return op('promoteIdea', { id }, 'Moved to tasks')
    case 'idea-archive':
      return op('updateIdea', { id, patch: { status: 'archived' } }, 'Archived')
    case 'idea-edit':
      return editIdea(id)
    case 'project-new':
      return editProject(null)
    case 'project-edit':
      return editProject(id)
    case 'phases-edit':
      editProject(id)
      return document.querySelector<HTMLElement>('#project-phases select, #project-phases input, #project-phases [data-phase-add]')?.focus()
    case 'project-wiki':
      return showProjectWiki(id)
    case 'project-page': {
      const r = await request('dash.openProject', { projectId: id })
      if (!r.opened) toast(r.message || 'Could not open the project page')
      return
    }
    case 'features-refresh':
      if (state.data.gitlabReadOnly) { await request('dash.syncGitlab', { projectId: state.projectId }); return load() }
      return loadFeatures()
    case 'feature-start': {
      const p = project(state.projectId)
      if (!p || startingFeatures.has(id)) return
      const row = findRow(p, id)
      if (!row?.canStart) return
      if (!row.workspace && row.startIn.length > 1) return chooseRepository(row, (choice) => startChosen(p.id, row.key, choice))
      return startFeature(p.id, row, null)
    }
    case 'agent-resume': {
      if (resumingWorkspaces.has(id)) return
      const name = state.orca.workspaces.find((w) => w.id === id)?.name || id
      if (!(await ask(`Resume the last agent session in ${name}?`, 'Resume'))) return
      if (resumingWorkspaces.has(id)) return
      resumingWorkspaces.add(id)
      render()
      try {
        const r = await request('dash.resumeAgent', { workspaceId: id })
        toast(r.message || (r.started ? 'Agent resumed.' : 'Could not resume the agent'))
      } finally {
        resumingWorkspaces.delete(id)
        render()
      }
      return
    }
    case 'features-plan': {
      if (!state.projectId) return
      if (!(await ask('Start an agent to turn this project’s wiki meeting notes into features? It lists its proposed changes and waits for your go-ahead before writing to the wiki.', 'Start agent'))) return
      const r = await request('dash.planFeatures', { projectId: state.projectId })
      toast(r.message || (r.started ? 'Planning agent started.' : 'Could not start the planning agent'))
      return
    }
    case 'external-link': {
      const url = el.getAttribute('href')
      if (url && /^https:\/\//.test(url)) await orca.host.call('shell.openExternal', { url })
      return
    }
    case 'wiki-search':
    case 'wiki-open': {
      const url = act === 'wiki-search' ? wikiSearchUrl(project(id).name) : wikiPageUrl(el.getAttribute('href'))
      if (!url) return
      // Orca's own browser first; the system browser only if Orca cannot show it.
      const r = await request('dash.openWiki', { url })
      if (r.opened) return
      toast(`${r.message || 'Orca could not open the page.'} Opening it in your browser instead.`)
      await orca.host.call('shell.openExternal', { url })
      return
    }
    case 'gitlab-sync': {
      if (syncingProjects.has(id)) return
      syncingProjects.add(id)
      render()
      try {
        const result = await request('dash.syncGitlab', { projectId: id })
        await load()
        const failed = result.failed ?? []
        const total = projectRepos(project(id)).filter((r) => r.gitlabUrl).length
        toast(failed.length
          ? `Synced, but ${failed.length} of ${total} repositories failed: ${failed[0].message}`
          : `GitLab issues synced · ${result.added} added · ${result.updated} updated`)
      } finally {
        syncingProjects.delete(id)
        render()
      }
      return
    }
    case 'project-space': {
      const p = project(id)
      const ids = state.data.spaces.map((s: any) => s.id)
      const next = ids[(ids.indexOf(p.space) + 1) % ids.length]
      return op('updateProject', { id, patch: { space: next } }, `Moved to ${spaceName(next)}`)
    }
    case 'project-filter':
      state.projectFilter = state.projectFilter === id ? null : id
      render()
      return document.querySelector('.w-outstanding')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' })
    case 'project-open':
    case 'ws-open': {
      const r = await request('dash.openWorkspace', act === 'ws-open' ? { workspaceId: id } : { orcaProjectId: id })
      if (!r.opened) toast(r.message || 'Could not open it')
      return
    }
    case 'discover-add': {
      const o = state.orca.projects.find((x) => x.id === id)
      if (!o) return
      return op('addProject', { name: o.name, space: el.dataset.space, orcaProjectId: o.id }, `Added to ${spaceName(el.dataset.space!)}`)
    }
    case 'discover-ignore':
      return op('ignoreOrcaProject', { orcaProjectId: id })
    case 'filter':
      state.filter = id as any
      return render()
    case 'widget-up':
      return moveWidget(id as WidgetId, -1)
    case 'widget-down':
      return moveWidget(id as WidgetId, 1)
    case 'widget-hide': {
      const l = state.data.prefs.layout[state.view]
      return op('setPrefs', { view: state.view, layout: { hidden: [...l.hidden, id] } })
    }
    case 'widget-show': {
      const l = state.data.prefs.layout[state.view]
      return op('setPrefs', { view: state.view, layout: { hidden: l.hidden.filter((x: string) => x !== id) } })
    }
    case 'spaces-edit':
      return editSpaces()
  }
}

let reloadTimer: ReturnType<typeof setTimeout> | undefined
function scheduleReload() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => void load(), 150)
}

export function start(view: View, opts: { projectId?: string } = {}): () => void {
  const controller = new AbortController()
  const { signal } = controller
  gitlabQuery = ''
  state.data = null
  state.file = ''
  state.error = ''
  state.pendingRender = false
  state.projectFilter = null
  state.customize = false
  state.filter = 'all'
  state.kind = 'idea'
  state.view = view
  state.projectId = view === 'project' ? opts.projectId ?? null : null
  state.features = null
  state.work = null
  state.featuresLoading = false
  startingFeatures.clear()
  resumingWorkspaces.clear()
  document.body.classList.add(view)
  // The project page is a full-width tab like the full dashboard and shares its sizing.
  if (view === 'project') document.body.classList.add('full')
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  document.body.innerHTML = `<div class="shell"><header class="top" id="top"></header><div id="capture"></div><main id="root" class="grid" tabindex="-1"></main></div><dialog id="dlg" aria-label="Edit"></dialog><dialog id="ask" aria-labelledby="ask-message"></dialog><div id="toast" aria-live="polite"></div>`
  if (view === 'project') $('#capture').remove()
  else buildCapture()
  render()

  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
    if (!el || el.matches('input[type=checkbox]') || el.matches('input[type=text]')) return
    e.preventDefault()
    void onAction(el).catch((error) => toast(error.message))
  }, { signal })
  document.addEventListener('change', (e) => {
    const el = e.target as HTMLElement
    if (el.matches('input[type=checkbox][data-act]')) void onAction(el).catch((error) => toast(error.message))
  }, { signal })
  document.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement
    if (target.matches('#quick-task') && e.key === 'Enter') {
      e.preventDefault()
      const input = target as HTMLInputElement
      const title = input.value.trim()
      if (!title) return
      const projectId = state.projectFilter || undefined
      const sp = !projectId && space() !== 'all' ? space() : undefined
      if (input.dataset.saving) return
      input.dataset.saving = '1'
      void op('addTask', { title, projectId, space: sp }, 'Task added').then((result) => {
        delete input.dataset.saving
        if (result && input.value.trim() === title) {
          input.value = ''
          input.blur()
          render()
          $<HTMLInputElement>('#quick-task')?.focus()
        }
      })
      return
    }
    if ($('#capture-text') && !$<HTMLDialogElement>('#dlg').open && e.altKey && ['1', '2', '3'].includes(e.key) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      return setKind((['idea', 'task', 'log'] as const)[Number(e.key) - 1])
    }
    const typing = target.matches('input, textarea, select') || target.isContentEditable
    if (!typing && e.key === '/' && !$<HTMLDialogElement>('#dlg').open && $('#capture-text')) {
      e.preventDefault()
      $<HTMLInputElement>('#capture-text').focus()
    }
  }, { signal })
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!signal.aborted && state.pendingRender) render()
    }, 0)
  }, { signal })

  const dataEvents = orca.plugin.on('dash.changed', scheduleReload)
  const orcaEvents = orca.plugin.on('orca.changed', scheduleReload)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleReload()
  }, { signal })
  // Relative times ("5m ago") stay honest without refetching.
  const clock = setInterval(() => {
    if (!document.hidden && state.data) render()
  }, 60_000)
  void load().then(() => { if (view === 'project' && !state.data?.gitlabReadOnly) void loadFeatures() })
  return () => {
    controller.abort()
    dataEvents.dispose()
    orcaEvents.dispose()
    clearInterval(clock)
    clearTimeout(reloadTimer)
    clearTimeout(toastTimer)
    ++loadSequence
    style.remove()
  }
}
