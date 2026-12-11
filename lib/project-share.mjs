// Share a project list: export the shareable part of each project, read such a file back, and
// find the local Orca repos so imported projects can be linked to them by git remote.
import { findProject } from './store.mjs'
import { projectRepos, remoteKey } from './repos.mjs'

const KIND = 'dashboard-os-projects'
const VERSION = 1
const NOT_AN_EXPORT = 'This file is not a Dashboard OS project export.'

/** The shareable fields of one project. Orca IDs, tasks and personal notes stay out. */
function shareable(data, project) {
  const hasGitlab = projectRepos(project).some((r) => r.gitlabUrl)
  return {
    name: project.name,
    space: data.spaces.find((s) => s.id === project.space)?.name ?? null,
    status: project.status,
    goal: project.goal || '',
    gitlabUrl: project.gitlabUrl || null,
    gitlabAutoSync: project.gitlabAutoSync === true,
    repos: (project.repos || []).map((r) => r.gitlabUrl).filter(Boolean),
    featuresPage: project.featuresPage || null,
    wikiPages: Array.isArray(project.wikiPages) ? [...project.wikiPages] : [],
    meetingNotes: project.meetingNotes || null,
    // GitLab projects take their phases from epics; only local phases travel.
    phases: hasGitlab ? [] : [...(project.phases || [])],
    phase: hasGitlab ? '' : project.phase || ''
  }
}

/** The export file for every project, or only the named ones. */
export function exportProjects(data, names = []) {
  const projects = names.length
    ? names.map((name) => {
      const project = findProject(data, name)
      if (!project) throw new Error(`No project matches "${name}"`)
      return project
    })
    : data.projects
  return { kind: KIND, version: VERSION, exportedAt: new Date().toISOString(), projects: projects.map((p) => shareable(data, p)) }
}

/** The projects of an export file; refuses anything else before a single project is read. */
export function readProjectExport(text) {
  let file
  try { file = JSON.parse(text) } catch { throw new Error(NOT_AN_EXPORT) }
  if (!file || typeof file !== 'object' || file.kind !== KIND || !Array.isArray(file.projects)) throw new Error(NOT_AN_EXPORT)
  if (typeof file.version === 'number' && file.version > VERSION) {
    throw new Error('This export comes from a newer Dashboard OS. Update the plugin first.')
  }
  return file.projects
}

/**
 * GitLab project key → Orca repo id, for the Orca repos on this machine. `exec(file, args)` returns
 * a command's stdout and throws when it fails. The first Orca repo with a remote wins its key.
 */
export function readOrcaRemotes(exec) {
  let repos
  try {
    repos = JSON.parse(exec('orca', ['repo', 'list', '--json']))?.result?.repos
    if (!Array.isArray(repos)) throw new Error('unexpected output')
  } catch {
    return { links: {}, error: 'Orca could not be reached, so no project was linked to your Orca repos.' }
  }
  const links = {}
  for (const repo of repos) {
    if (repo?.kind !== 'git' || typeof repo.path !== 'string' || !repo.path || typeof repo.id !== 'string') continue
    let output
    try { output = exec('git', ['-C', repo.path, 'remote', '-v']) } catch { continue }
    for (const line of String(output).split('\n')) {
      const key = remoteKey(line.split(/\s+/)[1] ?? '')
      if (key && !Object.hasOwn(links, key)) links[key] = repo.id
    }
  }
  return { links, error: null }
}
