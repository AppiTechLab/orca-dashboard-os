// Joins the wiki's feature rows with Orca workspaces and agents, GitLab merge requests and issues.
// Pure: no Node imports, no I/O. The browser UI re-runs it on every render.
import { projectRepos } from './repos.mjs'

const UNLISTED_TITLE = 'Workspaces not on the Features page'

export function featureKey(feature) {
  return feature.url || 'name:' + feature.name.trim().toLowerCase()
}

/** A GitLab URL without trailing slashes and with a lowercase host, for comparing. */
function normUrl(url) {
  const m = /^(https?:\/\/)([^/]+)(.*)$/i.exec(String(url ?? '').trim())
  const s = m ? m[1].toLowerCase() + m[2].toLowerCase() + m[3] : String(url ?? '').trim()
  return s.replace(/\/+$/, '')
}

/** `{ repo, number }` of an issue URL (`<repo>/-/issues/<n>` or `<repo>/-/work_items/<n>`), or null. */
function issueRef(url) {
  const m = /^(.*?)\/-\/(?:issues|work_items)\/(\d+)\/?(?:[?#].*)?$/.exec(String(url ?? '').trim())
  return m ? { repo: normUrl(m[1]), number: Number(m[2]) } : null
}

const AGENT_STATES = { working: 'working', permission: 'needs-you', done: 'done' }
const BUSY = (agent) => agent === 'working' || agent === 'needs-you'
const byRecent = (a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)

export function joinFeatures({ project, groups, orca, mergeRequests, tasks }) {
  const repos = projectRepos(project)
  const linkedIds = new Set(repos.map((r) => r.orcaProjectId).filter(Boolean))
  const linkedGitlab = new Set(repos.map((r) => r.gitlabUrl && normUrl(r.gitlabUrl)).filter(Boolean))
  const named = linkedIds.size > 1
  const projectName = new Map(orca.projects.map((p) => [p.id, p.name]))
  const linkedWorkspaces = orca.workspaces.filter((w) => w.projectId && linkedIds.has(w.projectId))
  const saved = project?.featureWorkspaces ?? {}
  const startChoices = [...linkedIds].filter((id) => projectName.has(id)).map((id) => ({ orcaProjectId: id, name: projectName.get(id) }))
  const taskByIssue = (ref) => ref && (tasks ?? []).find((t) => {
    const r = issueRef(t?.gitlab?.url)
    return r && r.repo === ref.repo && r.number === ref.number
  })
  const used = new Set()

  function findMergeRequest(branch, workspace) {
    if (!branch) return null
    const own = workspace && repos.find((r) => r.orcaProjectId === workspace.projectId)?.gitlabUrl
    const wanted = own ? new Set([normUrl(own)]) : linkedGitlab
    const hits = mergeRequests.filter((m) => m.sourceBranch === branch && wanted.has(normUrl(m.repoUrl)))
    return hits.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
  }

  function row(base, feature, workspace) {
    const agent = workspace ? (AGENT_STATES[workspace.state] ?? null) : null
    const session = workspace
      ? orca.sessions.filter((s) => s.workspaceId === workspace.id).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
      : null
    const branch = workspace?.branch ?? feature?.branch ?? null
    const mr = findMergeRequest(branch, workspace)
    const startIn = workspace ? [] : startChoices
    const ref = feature?.issueUrl ? issueRef(feature.issueUrl) : null
    const task = taskByIssue(ref)
    const state = feature?.state ?? null
    let wikiBehind = null
    if ((state === '💡' || state === '🔧') && mr?.state === 'merged') wikiBehind = 'The wiki has not recorded the merge.'
    else if (state === '💡' && (workspace || mr)) wikiBehind = 'The wiki says idea, but work has started.'
    const mrRepo = mr && repos.find((r) => r.gitlabUrl && normUrl(r.gitlabUrl) === normUrl(mr.repoUrl))
    const issueRepo = feature?.issueUrl && repos.find((r) => r.gitlabUrl && normUrl(feature.issueUrl).startsWith(normUrl(r.gitlabUrl) + '/'))
    const ids = new Set(startChoices.map((c) => c.orcaProjectId))
    const suggested = workspace ? null : [mrRepo?.orcaProjectId, issueRepo?.orcaProjectId].find((id) => id && ids.has(id)) ?? startChoices[0]?.orcaProjectId ?? null
    const isFeature = base.kind === 'feature'
    return {
      ...base,
      branch,
      repo: workspace && named ? (projectName.get(workspace.projectId) ?? null) : null,
      workspace: workspace
        ? { id: workspace.id, name: workspace.name, orcaProjectId: workspace.projectId, lastActivityAt: workspace.lastActivityAt }
        : null,
      agent,
      session: session ? { sessionId: session.sessionId, agent: session.agent } : null,
      mergeRequest: mr ? { iid: mr.iid, state: mr.state, draft: mr.draft, url: mr.url } : null,
      issue: feature?.issueUrl
        ? { label: feature.issueLabel ?? '', url: feature.issueUrl, state: task ? (task.gitlab.state === 'closed' ? 'closed' : 'open') : null }
        : null,
      wikiBehind,
      canStart: isFeature && !base.done && state !== '🚀' && mr?.state !== 'merged' && !BUSY(agent) && Boolean(workspace || startIn.length),
      canResume: Boolean(workspace && session && !BUSY(agent)),
      startIn,
      suggested
    }
  }

  function workspaceFor(feature) {
    const free = (w) => w && w.projectId && linkedIds.has(w.projectId) && !used.has(w.id)
    const savedWs = orca.workspaces.find((w) => w.id === saved[featureKey(feature)])
    if (free(savedWs)) return savedWs
    if (!feature.branch) return null
    return linkedWorkspaces.filter((w) => w.branch === feature.branch && free(w)).sort(byRecent)[0] ?? null
  }

  const out = groups.map((g) => ({
    title: g.title,
    note: g.note,
    noteUrl: g.noteUrl,
    rows: g.features.map((f) => {
      const workspace = workspaceFor(f)
      if (workspace) used.add(workspace.id)
      return row({ key: featureKey(f), kind: 'feature', name: f.name, url: f.url, done: f.done }, f, workspace)
    })
  }))

  const unlisted = linkedWorkspaces.filter((w) => !used.has(w.id)).sort(byRecent)
  if (unlisted.length) {
    out.push({
      title: UNLISTED_TITLE,
      note: null,
      noteUrl: null,
      rows: unlisted.map((w) => row({ key: 'ws:' + w.id, kind: 'workspace', name: '', url: null, done: false }, null, w))
    })
  }
  return out
}
