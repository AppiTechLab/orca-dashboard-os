import { projectRepos } from './repos.mjs'

const username = (name) => String(name ?? '').trim().replace(/^@/, '').toLowerCase()

/** Who an issue is assigned to, as the sync records it, with `me` (a GitLab username) as "me". */
function assigneeFor(g, me) {
  if (!me || !Array.isArray(g.assignees)) return g.assignee
  if (g.assignees.some(a => username(a) === me)) return 'me'
  return g.assignees.length ? '@' + g.assignees[0] : 'Unassigned'
}

// A display projection only. The store keeps its local records and layout preferences.
// `opts.me`: the GitLab username setting; blank keeps the assignee the sync saved.
export function gitlabView(data, opts = {}) {
  const me = username(opts.me)
  const projects = data.projects.filter(p => projectRepos(p).some(r => r.gitlabUrl)).map(p => ({
    ...p, touchedAt: 0, phases: (p.gitlabEpics || []).map(e => e.label),
    phase: (p.gitlabEpics || []).some(e => e.label === p.phase) ? p.phase : ''
  }))
  const tasks = []
  for (const project of projects) {
    const links = new Set(projectRepos(project).map(r => r.gitlabUrl))
    project.mergeRequests = [...links].flatMap(url => project.gitlabMergeRequests?.[url] || [])
    for (const mr of project.mergeRequests) project.touchedAt = Math.max(project.touchedAt, mr.updatedAt)
    const ids = new Map([...links].filter(url => project.gitlabIssueIds?.[url]).map(url => [url, new Set(project.gitlabIssueIds[url])]))
    for (const record of data.tasks) {
      const g = record.gitlab
      if (g?.linkedProject !== project.id || typeof g.url !== 'string') continue
      const url = g.url.split('/-/issues/')[0]
      if (!links.has(url) || (ids.has(url) && !ids.get(url).has(g.id))) continue
      const phase = project.gitlabEpics?.find(e => e.key === g.epicKey)?.label || ''
      const assignee = assigneeFor(g, me)
      tasks.push({id: record.id, projectId: project.id, gitlab: g, title: g.title, updatedAt: g.updatedAt,
        due: g.due, assignee, status: g.state === 'closed' ? 'done' : g.labels?.includes('blocked') ? 'blocked' : 'todo',
        focus: assignee === 'me' && g.state === 'opened', phase, notes: '', priority: 'normal',
        doneAt: g.state === 'closed' && Number.isFinite(record.doneAt) ? record.doneAt : null, ...(g.closedBy ? { closedBy: g.closedBy } : {})})
      project.touchedAt = Math.max(project.touchedAt, g.updatedAt)
    }
  }
  const ideas = tasks.filter(t => t.status !== 'done' && t.gitlab.labels?.some(label => /^(idea|proposal)$/i.test(label)))
    .map(t => ({...t, text: t.title, status: 'inbox'}))
  return {...data, projects, tasks, ideas, log: [], people: [], gitlabReadOnly: true}
}
