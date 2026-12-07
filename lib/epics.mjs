import { projectRepos } from './repos.mjs'

// Rebuild display names from stable GitLab identities. Local tasks and the selected
// current phase follow those identities through renames and duplicate epic titles.
export function refreshEpicPhases(project, tasks) {
  const links = projectRepos(project).map((repo) => repo.gitlabUrl).filter(Boolean)
  const cache = project.epicCatalog || {}
  project.epicCatalog = Object.fromEntries(links.filter((url) => cache[url]).map((url) => [url, cache[url]]))
  const epics = new Map()
  const repos = Object.values(project.epicCatalog)
  for (const kind of ['parents', 'group']) {
    for (const repo of repos) for (const epic of repo[kind]) epics.set(epic.key, epic)
  }
  const migrating = !Array.isArray(project.gitlabEpics)
  const previous = new Map((project.gitlabEpics || []).map((epic) => [epic.label, epic.key]))
  const values = [...epics.values()].sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key))
  const counts = new Map()
  for (const { title } of values) counts.set(title, (counts.get(title) || 0) + 1)
  const used = new Set()
  project.gitlabEpics = values.map((epic) => {
    let label = epic.title
    if (counts.get(label) > 1) label += ' (' + epic.key + ')'
    while (used.has(label) || (label !== epic.title && counts.has(label))) label += ' (' + epic.key + ')'
    used.add(label)
    return { ...epic, label }
  })
  const names = new Map(project.gitlabEpics.map((epic) => [epic.key, epic.label]))
  const migrate = (label) => previous.has(label) ? names.get(previous.get(label)) || '' :
    counts.get(label) === 1 ? label : ''
  if (migrating && project.phases?.some((label) => !migrate(label))) {
    project.previousLocalPhases = { phases: [...project.phases], current: project.phase }
  }
  project.phase = migrate(project.phase)
  project.phases = project.gitlabEpics.map((epic) => epic.label)
  for (const task of tasks) {
    if (task.projectId !== project.id) continue
    if (migrating && task.phase && (!migrate(task.phase) || task.gitlab)) task.previousLocalPhase = task.phase
    task.phase = task.gitlab?.linkedProject === project.id ? names.get(task.gitlab.epicKey) || '' : migrate(task.phase)
  }
}
