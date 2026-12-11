// Dashboard OS data store. Plain JS (no build step) so the Orca worker, the `dash` CLI and any
// bot or agent share one implementation. The JSON file is the single source of truth.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { projectRepos, remoteKey } from './repos.mjs'
import { refreshEpicPhases } from './epics.mjs'
import { pinnedWikiPages, wikiDocumentUrl } from './wiki.mjs'
import { launcherFileName, launcherText, projectIdFromLauncher } from './launcher.mjs'

export { projectIdFromLauncher }

export const SCHEMA_VERSION = 1
export const FILE_NAME = 'dashboard.json'
export const LAUNCHER_NAME = 'Dashboard.orcadash'

export const TASK_STATUSES = ['todo', 'doing', 'blocked', 'done']
export const PRIORITIES = ['high', 'normal', 'low']
export const PROJECT_STATUSES = ['active', 'paused', 'done']
export const LOG_KINDS = ['note', 'progress', 'done', 'decision', 'blocker']

/** Where the data lives: $DASH_DIR, the given dir, or ~/orca/dashboard. */
export function resolveDir(dir) {
  const chosen = dir || process.env.DASH_DIR || path.join(os.homedir(), 'orca', 'dashboard')
  if (typeof chosen !== 'string' || chosen.includes('\0')) throw new Error('dataDir must be an absolute folder path')
  if (chosen === '~') return os.homedir()
  if (chosen.startsWith('~/')) return path.resolve(os.homedir(), chosen.slice(2))
  if (!path.isAbsolute(chosen)) throw new Error('dataDir must be an absolute folder path (or start with ~/)')
  return path.resolve(chosen)
}

export function dataPath(dir) {
  return path.join(resolveDir(dir), FILE_NAME)
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`
}

export function emptyData() {
  const now = Date.now()
  return {
    version: SCHEMA_VERSION,
    rev: 0,
    updatedAt: now,
    spaces: [
      { id: 'work', name: 'Day work' },
      { id: 'home', name: 'Home & side' }
    ],
    people: [
      { id: 'me', name: 'Me', kind: 'human' },
      { id: 'agent:claude', name: 'Claude', kind: 'agent' }
    ],
    projects: [],
    tasks: [],
    ideas: [],
    log: [],
    ignoredOrcaProjects: [],
    prefs: {
      space: { panel: 'all', full: 'all' },
      layout: {
        panel: { order: ['focus', 'recent', 'inbox', 'outstanding', 'projects'], hidden: [] },
        full: { order: ['focus', 'recent', 'projects', 'outstanding', 'inbox'], hidden: [] }
      }
    }
  }
}

/** Fill in anything an older or hand-edited file is missing, without dropping what it has. */
export function normalize(raw) {
  const base = emptyData()
  const data = raw && typeof raw === 'object' ? raw : {}
  const out = { ...base, ...data }
  for (const key of ['projects', 'tasks', 'ideas', 'log', 'ignoredOrcaProjects']) {
    if (!Array.isArray(out[key])) out[key] = []
  }
  if (!Array.isArray(out.spaces) || out.spaces.length === 0) out.spaces = base.spaces
  if (!Array.isArray(out.people) || out.people.length === 0) out.people = base.people
  out.prefs = { ...base.prefs, ...(data.prefs || {}) }
  out.prefs.space = { ...base.prefs.space, ...(out.prefs.space || {}) }
  out.prefs.layout = { ...base.prefs.layout, ...(out.prefs.layout || {}) }
  for (const view of ['panel', 'full']) {
    const l = out.prefs.layout[view] || {}
    const known = base.prefs.layout[view].order
    const order = (Array.isArray(l.order) ? l.order : []).filter((w) => known.includes(w))
    for (const w of known) if (!order.includes(w)) order.push(w)
    out.prefs.layout[view] = { order, hidden: Array.isArray(l.hidden) ? l.hidden : [] }
  }
  out.version = SCHEMA_VERSION
  if (Number(data.version) > SCHEMA_VERSION) throw new Error('Dashboard schema is newer than this plugin')
  out.rev = Number.isSafeInteger(out.rev) && out.rev >= 0 ? out.rev : 0
  const str = (v, fallback = '') => typeof v === 'string' ? v : fallback
  const time = (v, fallback = 0) => Number.isFinite(v) && v >= 0 ? v : fallback
  const records = (key, defaults) => {
    const seen = new Set()
    return out[key].map((row) => {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id.trim()) {
        throw new Error(`Invalid ${key} record: every item needs a nonempty string id`)
      }
      if (seen.has(row.id)) throw new Error(`Duplicate ${key} id "${row.id}"`)
      seen.add(row.id)
      const r = { ...row }
      for (const [k, v] of Object.entries(defaults)) {
        r[k] = typeof v === 'string' ? str(r[k], v) : v === null ? (typeof r[k] === 'string' && r[k] ? r[k] : null) : time(r[k], v)
      }
      return r
    })
  }
  out.spaces = records('spaces', { name: 'Unnamed space' })
  out.people = records('people', { name: 'Unknown', kind: 'human' })
  for (const p of out.people) if (!['human', 'bot', 'agent'].includes(p.kind)) p.kind = 'human'
  out.projects = records('projects', { name: 'Untitled project', space: null, status: 'active', phase: '', goal: '', next: '', orcaProjectId: null, featuresPage: null, createdAt: 0, touchedAt: 0 })
  for (const p of out.projects) {
    if (!PROJECT_STATUSES.includes(p.status)) p.status = 'active'
    p.phase = p.phase.trim()
    p.phases = [...new Set([...(Array.isArray(p.phases) ? p.phases : []), p.phase]
      .filter((name) => typeof name === 'string').map((name) => name.trim()).filter(Boolean))]
    p.repos = Array.isArray(p.repos)
      ? p.repos.filter((r) => r && typeof r === 'object').map((r) => ({
        orcaProjectId: typeof r.orcaProjectId === 'string' && r.orcaProjectId ? r.orcaProjectId : null,
        gitlabUrl: typeof r.gitlabUrl === 'string' && r.gitlabUrl ? r.gitlabUrl : null
      }))
      : []
    p.meetingNotes = typeof p.meetingNotes === 'string' && p.meetingNotes ? p.meetingNotes : null
    // Repositories the last GitLab sync could not read.
    p.gitlabSyncFailed = Array.isArray(p.gitlabSyncFailed)
      ? p.gitlabSyncFailed.filter((f) => f && typeof f.url === 'string' && typeof f.message === 'string').map((f) => ({ url: f.url, message: f.message }))
      : []
    const ws = p.featureWorkspaces && typeof p.featureWorkspaces === 'object' && !Array.isArray(p.featureWorkspaces) ? p.featureWorkspaces : {}
    p.featureWorkspaces = Object.fromEntries(Object.entries(ws).filter(([, v]) => typeof v === 'string' && v))
  }
  out.tasks = records('tasks', { title: 'Untitled task', projectId: null, space: null, status: 'todo', priority: 'normal', assignee: 'me', by: 'me', notes: '', due: null, createdAt: 0, updatedAt: 0 })
  const phasesByProject = new Map(out.projects.map((p) => [p.id, new Set(p.phases)]))
  for (const t of out.tasks) {
    t.phase = phasesByProject.get(t.projectId)?.has(t.phase) ? t.phase : ''
    if (!TASK_STATUSES.includes(t.status)) t.status = 'todo'
    if (!PRIORITIES.includes(t.priority)) t.priority = 'normal'
    t.focus = t.status !== 'done' && t.focus === true
    t.doneAt = t.status === 'done' ? time(t.doneAt, t.updatedAt || t.createdAt) : null
  }
  out.ideas = records('ideas', { text: 'Untitled idea', projectId: null, space: null, by: 'me', status: 'inbox', createdAt: 0 })
  for (const i of out.ideas) if (!['inbox', 'kept', 'archived', 'promoted'].includes(i.status)) i.status = 'inbox'
  out.log = records('log', { text: '', projectId: null, space: null, by: 'me', kind: 'note', at: 0 })
  for (const l of out.log) if (!LOG_KINDS.includes(l.kind)) l.kind = 'note'
  out.ignoredOrcaProjects = out.ignoredOrcaProjects.filter((x) => typeof x === 'string')
  for (const view of ['panel', 'full']) {
    const l = out.prefs.layout[view]
    l.order = [...new Set(l.order)]
    l.hidden = [...new Set(l.hidden.filter((w) => l.order.includes(w)))]
    if (out.prefs.space[view] !== 'all' && !out.spaces.some((x) => x.id === out.prefs.space[view])) out.prefs.space[view] = 'all'
  }
  return out
}

export function read(dir) {
  const file = dataPath(dir)
  try {
    return normalize(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (error) {
    if (error && error.code === 'ENOENT') return normalize(null)
    throw new Error(`Cannot read ${file}: ${error.message}`)
  }
}

/** Creates the data folder, data file and the launcher file Orca opens as the full dashboard. */
export function ensure(dir) {
  const root = resolveDir(dir)
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, FILE_NAME)
  withLock(file, () => {
    if (!fs.existsSync(file)) writeAtomic(file, normalize(null))
  })
  const launcher = path.join(root, LAUNCHER_NAME)
  try {
    fs.writeFileSync(launcher,
      'Dashboard OS launcher. Orca opens this file as the full dashboard.\n' +
      'Data lives in dashboard.json beside it; edit it with the `dash` CLI.\n',
      { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return { root, file, launcher }
}

/** Creates (once) the launcher Orca opens as this project's page; answers its absolute path. */
export function ensureProjectLauncher(dir, project) {
  const folder = path.join(resolveDir(dir), 'projects')
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, launcherFileName(project))
  try {
    fs.writeFileSync(file, launcherText(project), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return file
}

const WORKSPACE_LAUNCHER_DIR = '.orca'
const WORKSPACE_LAUNCHER_EXCLUDE = '/.orca/*.orcadash'

/**
 * Creates (once) this project's page launcher inside one of its own workspaces, so Orca opens the
 * page there and its sidebar shows the project. Git never sees the file: it is listed in the
 * repository's local excludes. Answers the launcher's path relative to the workspace.
 */
export function ensureWorkspaceLauncher(root, project) {
  const name = launcherFileName(project)
  const folder = path.join(root, WORKSPACE_LAUNCHER_DIR)
  fs.mkdirSync(folder, { recursive: true })
  const gitDir = gitCommonDir(root)
  if (gitDir) excludeFromGit(gitDir, WORKSPACE_LAUNCHER_EXCLUDE)
  try {
    fs.writeFileSync(path.join(folder, name), launcherText(project), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return `${WORKSPACE_LAUNCHER_DIR}/${name}`
}

/** The repository folder shared by a checkout and its worktrees (where info/exclude lives), or null. */
function gitCommonDir(root) {
  const dotGit = path.join(root, '.git')
  let stat
  try { stat = fs.statSync(dotGit) } catch { return null }
  if (stat.isDirectory()) return dotGit
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'))
  if (!match) return null
  const gitDir = path.resolve(root, match[1])
  try {
    return path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
  } catch {
    return gitDir
  }
}

function excludeFromGit(gitDir, pattern) {
  const file = path.join(gitDir, 'info', 'exclude')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (text.split(/\r?\n/).some((line) => line.trim() === pattern)) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${pattern}\n`)
}

function writeAtomic(file, data) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`
  let fd
  try {
    fd = fs.openSync(tmp, 'wx', 0o600)
    fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    fs.renameSync(tmp, file)
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
    fs.rmSync(tmp, { force: true })
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4))
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true // unknown owner: fail closed
  try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}

function removeEmptyLock(lock) {
  try { fs.rmdirSync(lock) } catch (error) {
    // Another writer may already have removed the empty lock or published its populated one.
    if (process.platform === 'win32' && error.code === 'EPERM') return
    if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(error.code)) throw error
  }
}

function reap(lock) {
  try {
    const stat = fs.lstatSync(lock)
    if (stat.isSymbolicLink()) throw new Error(`Refusing symlink lock: ${lock}`)
    if (stat.isFile()) {
      // Migration from v0.1's PID file. rm without recursive cannot remove a new directory lock.
      if (!alive(Number(fs.readFileSync(lock, 'utf8')))) fs.rmSync(lock)
      return
    }
    for (const name of fs.readdirSync(lock)) {
      const match = /^owner-(\d+)-[a-f0-9-]+$/.exec(name)
      if (match && !alive(Number(match[1]))) fs.rmSync(path.join(lock, name), { force: true })
    }
    // Only empty directories can be removed. A replacement owner is published with its unique
    // owner file already inside, so another reaper cannot unlink that owner's lock.
    removeEmptyLock(lock)
  } catch (error) {
    // A Windows directory pending removal can return EPERM even for a read.
    if (process.platform === 'win32' && error.code === 'EPERM') return
    if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error
  }
}

function withLock(file, fn) {
  const lock = `${file}.lock`
  const owner = `owner-${process.pid}-${crypto.randomUUID()}`
  const candidate = `${lock}.${crypto.randomUUID()}`
  const deadline = Date.now() + 3000
  fs.mkdirSync(candidate, { mode: 0o700 })
  let acquired = false
  try {
    fs.writeFileSync(path.join(candidate, owner), '', { flag: 'wx', mode: 0o600 })
    for (;;) {
      try {
        // Publishing a populated directory is atomic; rename cannot replace another populated
        // directory on macOS/Linux. Never steal a live PID's lock just because it is old.
        // Windows can replace a legacy PID file with the directory. Inspect that file first.
        if (process.platform !== 'win32' || !fs.lstatSync(lock, { throwIfNoEntry: false })) {
          fs.renameSync(candidate, lock)
          acquired = true
          break
        }
      } catch (error) {
        // Windows reports EPERM when the destination is an existing lock directory or PID file.
        const windowsConflict = process.platform === 'win32' && error.code === 'EPERM'
        if (!windowsConflict && !['EEXIST', 'ENOTEMPTY', 'ENOTDIR'].includes(error.code)) throw error
      }
      reap(lock)
      if (Date.now() > deadline) throw new Error(`dashboard is locked (${lock})`)
      Atomics.wait(sleeper, 0, 0, 10)
    }
    return fn()
  } finally {
    if (acquired) {
      fs.rmSync(path.join(lock, owner), { force: true })
      removeEmptyLock(lock)
    } else fs.rmSync(candidate, { recursive: true, force: true })
  }
}

/** Read-modify-write under a lock. `fn(data)` mutates and returns a result. */
export function mutate(dir, fn) {
  const { file } = ensure(dir)
  return withLock(file, () => {
    const data = read(dir)
    const result = fn(data)
    data.rev += 1
    data.updatedAt = Date.now()
    const normalized = normalize(data)
    writeAtomic(file, normalized)
    return { result, data: normalized }
  })
}

// ---------------------------------------------------------------------------------------------
// Lookups

const norm = (s) => String(s || '').trim().toLowerCase()

function unique(list, what, ref) {
  if (list.length > 1) throw new Error(`Ambiguous ${what} "${ref}"; use the full id`)
  return list[0] || null
}

export function findProject(data, ref) {
  if (typeof ref !== 'string' || !ref.trim()) return null
  const r = norm(ref)
  return unique(data.projects.filter((p) => p.id === ref || projectRepos(p).some((x) => x.orcaProjectId === ref)), 'project', ref) ||
    unique(data.projects.filter((p) => norm(p.name) === r), 'project', ref) ||
    unique(data.projects.filter((p) => norm(p.name).startsWith(r)), 'project', ref)
}

function mustProject(data, ref) {
  if (ref === undefined || ref === null || ref === '') return null
  const p = findProject(data, ref)
  if (!p) throw new Error(`No project matches "${ref}"`)
  return p
}

export function findSpace(data, ref) {
  if (!ref) return null
  if (typeof ref !== 'string') throw new Error('space must be a string')
  const r = norm(ref)
  const s = unique(data.spaces.filter((x) => x.id === ref), 'space', ref) ||
    unique(data.spaces.filter((x) => norm(x.name) === r), 'space', ref) ||
    unique(data.spaces.filter((x) => norm(x.name).startsWith(r) || norm(x.id).startsWith(r)), 'space', ref)
  if (!s) throw new Error(`No space matches "${ref}" (have: ${data.spaces.map((x) => x.id).join(', ')})`)
  return s.id
}

function byId(list, id, what) {
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${what} id is required`)
  const item = list.find((x) => x.id === id) || unique(list.filter((x) => x.id.endsWith(id)), what, id)
  if (!item) throw new Error(`No ${what} with id "${id}"`)
  return item
}

/** The space an item belongs to: its own, else its project's, else null (unsorted). */
export function spaceOf(data, item) {
  if (item.space) return item.space
  const p = item.projectId ? data.projects.find((x) => x.id === item.projectId) : null
  return p ? p.space || null : null
}

function pick(obj, keys) {
  const out = {}
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k]
  return out
}

function projectPhaseFields(project, change) {
  const names = (value) => {
    if (!Array.isArray(value) || value.some((name) => typeof name !== 'string' || !name.trim())) {
      throw new Error('Each phase needs a name')
    }
    return value.map((name) => name.trim())
  }
  const replacing = change.phases !== undefined
  const phases = replacing ? names(change.phases) : [...(project.phases || [])]
  const additions = names(change.addPhases ?? [])
  if (new Set(phases).size !== phases.length) throw new Error('Give each phase a different name')
  let phase = change.phase === undefined ? project.phase : change.phase.trim()
  // Existing --phase callers can set a new name directly. Keep that phase in the plan.
  if (!replacing && phase && !phases.includes(phase) && !additions.includes(phase)) phases.push(phase)
  for (const name of additions) if (!phases.includes(name)) phases.push(name)
  if (change.phase === undefined && !phases.includes(phase)) phase = phases[0] || ''
  if (phase && !phases.includes(phase)) throw new Error('Choose a current phase from the project phases')
  return { phases, phase }
}

function taskPhase(project, value) {
  if (value == null || value === '') return ''
  if (typeof value !== 'string' || !project?.phases?.includes(value.trim())) {
    throw new Error('Choose a phase that belongs to the selected project')
  }
  return value.trim()
}

// Track the original row through renames, moves and removals, even when two names swap.
function updateTaskPhases(data, project, phases, edit) {
  let origins = phases
  if (edit !== undefined) {
    if (JSON.stringify(project.phases) !== JSON.stringify(edit?.before)) {
      throw new Error('The phase list changed. Reopen the project editor to edit the latest list.')
    }
    origins = edit.origins
    if (!Array.isArray(origins) || origins.length !== phases.length ||
        origins.some((name) => name !== null && !project.phases.includes(name)) ||
        new Set(origins.filter(Boolean)).size !== origins.filter(Boolean).length) {
      throw new Error('Invalid phase edit')
    }
  }
  const renamed = new Map(origins.map((name, index) => [name, phases[index]]))
  for (const task of data.tasks) {
    if (task.projectId === project.id && task.phase) task.phase = renamed.get(task.phase) || ''
  }
}

function oneOf(value, allowed, what) {
  if (value === undefined) return undefined
  if (!allowed.includes(value)) throw new Error(`${what} must be one of ${allowed.join(', ')}`)
  return value
}

/** A project's wiki Features page: a document URL on the Appitech wiki, or null. */
function featuresPageUrl(value) {
  if (value == null || value === '') return null
  const url = wikiDocumentUrl(value)
  if (!url) throw new Error('Use an HTTPS Appitech wiki document URL (…/doc/…) for the Features page.')
  return url
}

/** A project's meeting-notes page: a document URL on the Appitech wiki, or null. */
function meetingNotesUrl(value) {
  if (value == null || value === '') return null
  const url = wikiDocumentUrl(value)
  if (!url) throw new Error('Use an HTTPS Appitech wiki document URL (…/doc/…) for the meeting notes.')
  return url
}

const MAX_EXTRA_REPOS = 20

/** Validate a project's additional repositories; an Orca project can be linked to one dashboard project only. */
function validRepos(data, project, value, primaryId) {
  if (!Array.isArray(value)) throw new Error('repos must be a list')
  if (value.length > MAX_EXTRA_REPOS) throw new Error(`A project can link at most ${MAX_EXTRA_REPOS} additional repositories.`)
  const taken = new Map()
  if (primaryId) taken.set(primaryId, project.name)
  for (const other of data.projects) {
    if (other === project) continue
    for (const r of projectRepos(other)) if (r.orcaProjectId) taken.set(r.orcaProjectId, other.name)
  }
  const repos = []
  for (const entry of value) {
    const orcaProjectId = entry && typeof entry.orcaProjectId === 'string' && entry.orcaProjectId ? entry.orcaProjectId : null
    const gitlabUrl = gitlabProjectUrl(entry?.gitlabUrl)
    if (!orcaProjectId && !gitlabUrl) continue
    if (orcaProjectId) {
      if (taken.has(orcaProjectId)) throw new Error(`Orca project ${orcaProjectId} is already linked to "${taken.get(orcaProjectId)}".`)
      taken.set(orcaProjectId, project.name)
    }
    repos.push({ orcaProjectId, gitlabUrl })
  }
  return repos
}

/** A primary Orca project id must not already be an additional repository of this or another project. */
function checkPrimaryOrcaId(data, project, id) {
  if (!id) return
  for (const other of data.projects) {
    if ((other.repos || []).some((r) => r.orcaProjectId === id)) throw new Error(`Orca project ${id} is already linked to "${other.name}".`)
  }
}

/** A project link can be saved in the dashboard and used as a GitLab API destination. */
export function gitlabProjectUrl(value) {
  if (value == null || value === '') return null
  const url = URL.canParse(value) && new URL(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !/^\/(?:[\w.-]+\/)+[\w.-]+\/?$/.test(url.pathname) || url.pathname.split('/').includes('-')) {
    throw new Error('Enter an HTTPS GitLab project URL, such as https://gitlab.com/group/project')
  }
  return url.origin + url.pathname.replace(/\/$/, '').replace(/\.git$/, '')
}

function ensurePerson(data, who) {
  if (!who || data.people.some((p) => p.id === who)) return
  const kind = who.startsWith('bot:') ? 'bot' : who.startsWith('agent:') ? 'agent' : 'human'
  data.people.push({ id: who, name: who.replace(/^(bot|agent):/, ''), kind })
}

// ---------------------------------------------------------------------------------------------
// Operations. Every op takes (data, args) and returns the touched item. The UI and the CLI both
// call these through `apply`.

export const ops = {
  addIdea(data, a) {
    const text = String(a.text || '').trim()
    if (!text) throw new Error('idea text is required')
    const p = mustProject(data, a.project ?? a.projectId)
    const idea = {
      id: newId('idea'),
      text,
      projectId: p ? p.id : null,
      space: a.space ? findSpace(data, a.space) : null,
      status: 'inbox',
      by: a.by || 'me',
      createdAt: Date.now()
    }
    ensurePerson(data, idea.by)
    data.ideas.unshift(idea)
    return idea
  },

  updateIdea(data, a) {
    const idea = byId(data.ideas, a.id, 'idea')
    const patch = pick(a.patch || a, ['text', 'status', 'space'])
    if ('project' in (a.patch || a) || 'projectId' in (a.patch || a)) {
      const ref = (a.patch || a).project ?? (a.patch || a).projectId
      idea.projectId = ref ? mustProject(data, ref).id : null
    }
    if (patch.space !== undefined) patch.space = patch.space ? findSpace(data, patch.space) : null
    oneOf(patch.status, ['inbox', 'kept', 'archived', 'promoted'], 'idea status')
    Object.assign(idea, patch, { updatedAt: Date.now() })
    return idea
  },

  promoteIdea(data, a) {
    const idea = byId(data.ideas, a.id, 'idea')
    if (idea.taskId && data.tasks.some((t) => t.id === idea.taskId)) return byId(data.tasks, idea.taskId, 'task')
    const task = ops.addTask(data, {
      title: idea.text,
      projectId: a.projectId ?? idea.projectId,
      space: idea.space,
      by: a.by || 'me',
      fromIdea: idea.id
    })
    idea.status = 'promoted'
    idea.taskId = task.id
    idea.updatedAt = Date.now()
    return task
  },

  deleteIdea(data, a) {
    const idea = byId(data.ideas, a.id, 'idea')
    data.ideas = data.ideas.filter((x) => x !== idea)
    return idea
  },

  addTask(data, a) {
    const title = String(a.title || '').trim()
    if (!title) throw new Error('task title is required')
    const p = mustProject(data, a.project ?? a.projectId)
    const now = Date.now()
    const task = {
      id: newId('task'),
      title,
      projectId: p ? p.id : null,
      phase: taskPhase(p, a.phase),
      space: a.space ? findSpace(data, a.space) : null,
      status: oneOf(a.status, TASK_STATUSES, 'status') || 'todo',
      priority: oneOf(a.priority, PRIORITIES, 'priority') || 'normal',
      focus: a.status !== 'done' && a.focus === true,
      assignee: a.assignee || 'me',
      notes: a.notes || '',
      due: a.due || null,
      by: a.by || 'me',
      ...(a.fromIdea ? { fromIdea: a.fromIdea } : {}),
      createdAt: now,
      updatedAt: now,
      doneAt: a.status === 'done' ? now : null
    }
    ensurePerson(data, task.assignee)
    ensurePerson(data, task.by)
    data.tasks.unshift(task)
    if (p) p.touchedAt = now
    return task
  },

  updateTask(data, a) {
    const task = byId(data.tasks, a.id, 'task')
    const src = a.patch || a
    const patch = pick(src, ['title', 'status', 'priority', 'focus', 'assignee', 'notes', 'due', 'space'])
    oneOf(patch.status, TASK_STATUSES, 'status')
    oneOf(patch.priority, PRIORITIES, 'priority')
    if (patch.space !== undefined) patch.space = patch.space ? findSpace(data, patch.space) : null
    if ('project' in src || 'projectId' in src) {
      const ref = src.project ?? src.projectId
      patch.projectId = ref ? mustProject(data, ref).id : null
      if (patch.projectId !== task.projectId) patch.phase = ''
    }
    if (src.phase !== undefined) {
      const targetId = 'projectId' in patch ? patch.projectId : task.projectId
      if (task.gitlab && targetId === task.gitlab.linkedProject && src.phase !== task.phase) {
        throw new Error('Change the parent epic on the issue in GitLab and sync the project')
      }
      patch.phase = taskPhase(data.projects.find((p) => p.id === targetId), src.phase)
    }
    const becameDone = patch.status === 'done' && task.status !== 'done'
    if ((patch.status || task.status) === 'done') patch.focus = false
    if (patch.status && patch.status !== task.status) {
      task.doneAt = patch.status === 'done' ? Date.now() : null
      if (patch.status === 'done') patch.focus = false
    }
    if (patch.assignee) ensurePerson(data, patch.assignee)
    Object.assign(task, patch, { updatedAt: Date.now() })
    const p = task.projectId && data.projects.find((x) => x.id === task.projectId)
    if (p) p.touchedAt = Date.now()
    if (becameDone && a.by && a.by !== 'me') {
      ops.log(data, { text: `Done: ${task.title}`, projectId: task.projectId, by: a.by, kind: 'done' })
    }
    return task
  },

  deleteTask(data, a) {
    const task = byId(data.tasks, a.id, 'task')
    data.tasks = data.tasks.filter((x) => x !== task)
    return task
  },

  addProject(data, a) {
    const name = String(a.name || '').trim()
    if (!name) throw new Error('project name is required')
    if (data.projects.some((p) => norm(p.name) === norm(name))) throw new Error(`Project "${name}" exists`)
    checkPrimaryOrcaId(data, null, a.orcaProjectId)
    const now = Date.now()
    const project = {
      id: newId('proj'),
      name,
      space: a.space ? findSpace(data, a.space) : null,
      status: oneOf(a.status, PROJECT_STATUSES, 'project status') || 'active',
      ...projectPhaseFields({}, a),
      goal: a.goal || '',
      next: a.next || '',
      orcaProjectId: a.orcaProjectId || null,
      gitlabUrl: gitlabProjectUrl(a.gitlabUrl),
      gitlabAutoSync: false,
      wikiPages: pinnedWikiPages(a.wikiPages ?? []),
      featuresPage: featuresPageUrl(a.featuresPage),
      meetingNotes: meetingNotesUrl(a.meetingNotes),
      repos: [],
      featureWorkspaces: {},
      createdAt: now,
      touchedAt: now
    }
    if (a.repos !== undefined) project.repos = validRepos(data, project, a.repos, project.orcaProjectId)
    if (projectRepos(project).some((r) => r.gitlabUrl) && project.phases.length) {
      throw new Error('Sync GitLab epics before choosing a phase')
    }
    project.gitlabAutoSync = a.gitlabAutoSync === true && (Boolean(project.gitlabUrl) || project.repos.some((r) => r.gitlabUrl))
    data.projects.push(project)
    data.ignoredOrcaProjects = data.ignoredOrcaProjects.filter((x) => x !== project.orcaProjectId && !project.repos.some((r) => r.orcaProjectId === x))
    return project
  },

  /**
   * Add the projects of a shared project list (see lib/project-share.mjs). Projects already on the
   * dashboard, by name or GitLab project, are skipped and never changed. Each GitLab link is tied
   * to the Orca repo `links` names for it, unless that Orca repo is already linked.
   */
  importProjects(data, a) {
    if (!Array.isArray(a.projects)) throw new Error('projects must be a list')
    const links = a.links && typeof a.links === 'object' ? a.links : {}
    // sync: ids of the added projects with GitLab links, for the `dash sync-gitlab --project` hints.
    const report = { added: [], linked: [], unlinked: [], skipped: [], sync: [] }
    for (const entry of a.projects) {
      const name = typeof entry?.name === 'string' ? entry.name.trim() : ''
      const urls = [entry?.gitlabUrl, ...(Array.isArray(entry?.repos) ? entry.repos : [])].filter((u) => typeof u === 'string' && u)
      const skip = (reason) => report.skipped.push({ name: name || '(no name)', reason })
      if (name && data.projects.some((p) => norm(p.name) === norm(name))) { skip('already on your dashboard'); continue }
      const known = new Set(data.projects.flatMap((p) => projectRepos(p).map((r) => remoteKey(r.gitlabUrl))).filter(Boolean))
      if (urls.some((u) => known.has(remoteKey(u)))) { skip('its GitLab project is already on your dashboard'); continue }
      const taken = new Set(data.projects.flatMap((p) => projectRepos(p).map((r) => r.orcaProjectId)).filter(Boolean))
      const orcaFor = (url) => {
        const id = typeof url === 'string' ? links[remoteKey(url)] : undefined
        if (typeof id !== 'string' || !id || taken.has(id)) return null
        taken.add(id)
        return id
      }
      let space = null
      try { space = findSpace(data, entry.space) } catch { space = null }
      const primaryUrl = typeof entry?.gitlabUrl === 'string' && entry.gitlabUrl ? entry.gitlabUrl : null
      const orcaProjectId = orcaFor(primaryUrl)
      const repos = urls.slice(primaryUrl ? 1 : 0).map((gitlabUrl) => ({ orcaProjectId: orcaFor(gitlabUrl), gitlabUrl }))
      let project
      try {
        project = ops.addProject(data, {
          name, space, status: entry.status, goal: typeof entry.goal === 'string' ? entry.goal : '',
          gitlabUrl: primaryUrl, gitlabAutoSync: entry.gitlabAutoSync === true,
          featuresPage: entry.featuresPage, wikiPages: entry.wikiPages ?? [], meetingNotes: entry.meetingNotes,
          phases: Array.isArray(entry.phases) ? entry.phases : [], phase: typeof entry.phase === 'string' ? entry.phase : '',
          orcaProjectId, repos
        })
      } catch (error) {
        skip(error.message)
        continue
      }
      report.added.push(project.name)
      if (urls.length) report.sync.push(project.id)
      if (projectRepos(project).some((r) => r.orcaProjectId)) report.linked.push(project.name)
      else report.unlinked.push({ name: project.name, reason: urls.length ? 'no matching Orca repo' : 'no GitLab link' })
    }
    return report
  },

  updateProject(data, a) {
    const project = mustProject(data, a.id ?? a.project)
    if (!project) throw new Error('project id is required')
    const patch = pick(a.patch || a, ['name', 'status', 'phase', 'goal', 'next', 'space', 'orcaProjectId'])
    const source = a.patch || a
    if (source.phases !== undefined || source.phase !== undefined || source.addPhases !== undefined) {
      Object.assign(patch, projectPhaseFields(project, source))
    }
    if (source.wikiPages !== undefined) patch.wikiPages = pinnedWikiPages(source.wikiPages)
    if (source.featuresPage !== undefined) patch.featuresPage = featuresPageUrl(source.featuresPage)
    if (patch.orcaProjectId !== undefined) checkPrimaryOrcaId(data, project, patch.orcaProjectId)
    if (source.meetingNotes !== undefined) patch.meetingNotes = meetingNotesUrl(source.meetingNotes)
    if (source.repos !== undefined) {
      const primaryId = patch.orcaProjectId !== undefined ? patch.orcaProjectId : project.orcaProjectId
      patch.repos = validRepos(data, project, source.repos, primaryId)
    }
    if (source.gitlabAutoSync !== undefined) patch.gitlabAutoSync = source.gitlabAutoSync === true
    if (source.gitlabUrl !== undefined) {
      patch.gitlabUrl = gitlabProjectUrl(source.gitlabUrl)
      if (patch.gitlabUrl !== project.gitlabUrl) Object.assign(patch, { gitlabLastSyncedAt: null, gitlabSyncFailed: [] })
    }
    const hasGitlab = (source.gitlabUrl === undefined ? project.gitlabUrl : patch.gitlabUrl) ||
      (patch.repos ?? project.repos ?? []).some((r) => r.gitlabUrl)
    if (hasGitlab && (source.phases !== undefined || source.addPhases?.length ||
        (source.phase && !project.gitlabEpics?.some((epic) => epic.label === source.phase)))) {
      throw new Error('Choose a synced GitLab epic as the current phase. Manage epics in GitLab.')
    }
    if (!hasGitlab) patch.gitlabAutoSync = false
    oneOf(patch.status, PROJECT_STATUSES, 'project status')
    if (patch.name && data.projects.some((p) => p.id !== project.id && norm(p.name) === norm(patch.name))) throw new Error(`Project "${patch.name}" exists`)
    if (patch.space !== undefined) patch.space = patch.space ? findSpace(data, patch.space) : null
    if (source.phases !== undefined) updateTaskPhases(data, project, patch.phases, source.phaseEdit)
    Object.assign(project, patch, { touchedAt: Date.now() })
    if (project.epicCatalog && (source.gitlabUrl !== undefined || source.repos !== undefined)) {
      refreshEpicPhases(project, data.tasks)
      if (!hasGitlab) {
        delete project.gitlabEpics
        delete project.epicCatalog
      }
    }
    if (patch.repos) {
      const linked = new Set(patch.repos.map((r) => r.orcaProjectId))
      data.ignoredOrcaProjects = data.ignoredOrcaProjects.filter((x) => !linked.has(x))
    }
    return project
  },

  /** Remember (or with workspaceId null, forget) the Orca workspace a feature is worked on in. */
  setFeatureWorkspace(data, a) {
    const project = mustProject(data, a.project ?? a.projectId)
    if (!project) throw new Error('project is required')
    if (typeof a.feature !== 'string' || !a.feature) throw new Error('feature is required')
    const map = { ...(project.featureWorkspaces || {}) }
    if (a.workspaceId == null) delete map[a.feature]
    else if (typeof a.workspaceId === 'string' && a.workspaceId) map[a.feature] = a.workspaceId
    else throw new Error('workspaceId must be a string or null')
    project.featureWorkspaces = map
    return project
  },

  deleteProject(data, a) {
    const project = mustProject(data, a.id ?? a.project)
    if (!project) throw new Error('project id is required')
    data.projects = data.projects.filter((x) => x !== project)
    for (const t of data.tasks) if (t.projectId === project.id) Object.assign(t, { projectId: null, phase: '' })
    for (const i of data.ideas) if (i.projectId === project.id) i.projectId = null
    return project
  },

  ignoreOrcaProject(data, a) {
    if (!data.ignoredOrcaProjects.includes(a.orcaProjectId)) data.ignoredOrcaProjects.push(a.orcaProjectId)
    return { orcaProjectId: a.orcaProjectId }
  },

  log(data, a) {
    const text = String(a.text || '').trim()
    if (!text) throw new Error('log text is required')
    const p = mustProject(data, a.project ?? a.projectId)
    const entry = {
      id: newId('log'),
      at: a.at || Date.now(),
      text,
      kind: oneOf(a.kind, LOG_KINDS, 'log kind') || 'note',
      projectId: p ? p.id : null,
      space: a.space ? findSpace(data, a.space) : null,
      by: a.by || 'me'
    }
    ensurePerson(data, entry.by)
    data.log.unshift(entry)
    if (data.log.length > 500) data.log.length = 500
    if (p) p.touchedAt = entry.at
    return entry
  },

  deleteLog(data, a) {
    const entry = byId(data.log, a.id, 'log entry')
    data.log = data.log.filter((x) => x !== entry)
    return entry
  },

  setPrefs(data, a) {
    const view = a.view === 'panel' ? 'panel' : 'full'
    if (a.space !== undefined) data.prefs.space[view] = a.space
    if (a.layout) data.prefs.layout[view] = { ...data.prefs.layout[view], ...a.layout }
    return data.prefs
  },

  renameSpace(data, a) {
    const s = data.spaces.find((x) => x.id === a.id)
    if (!s) throw new Error(`No space "${a.id}"`)
    s.name = String(a.name || s.name)
    return s
  }
}

function validateArgs(args) {
  const textFields = ['title', 'text', 'name', 'notes', 'phase', 'goal', 'next', 'by', 'assignee']
  for (const src of [args, args.patch].filter(Boolean)) {
    if (typeof src !== 'object' || Array.isArray(src)) throw new Error('patch must be an object')
    for (const key of textFields) {
      if (src[key] !== undefined && typeof src[key] !== 'string') throw new Error(`${key} must be a string`)
      if (['title', 'text', 'name', 'by', 'assignee'].includes(key) && src[key] !== undefined && !src[key].trim()) throw new Error(`${key} is required`)
    }
    if (src.focus !== undefined && typeof src.focus !== 'boolean') throw new Error('focus must be a boolean')
    for (const key of ['space', 'project', 'projectId', 'orcaProjectId', 'due']) {
      if (src[key] != null && typeof src[key] !== 'string') throw new Error(`${key} must be a string or null`)
    }
  }
}

export function apply(dir, op, args = {}) {
  const fn = Object.hasOwn(ops, op) && ops[op]
  if (!fn) throw new Error(`Unknown op "${op}"`)
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('op args must be an object')
  return mutate(dir, (data) => {
    validateArgs(args)
    return fn(data, args)
  })
}

// ---------------------------------------------------------------------------------------------
// A briefing: the same "where are we" view the dashboard shows, for bots and agents.

export function brief(data, { space = 'all' } = {}) {
  const inSpace = (item) => space === 'all' || spaceOf(data, item) === space
  const open = data.tasks.filter((t) => t.status !== 'done' && inSpace(t))
  const rank = { high: 0, normal: 1, low: 2 }
  const statusRank = { doing: 0, blocked: 1, todo: 2 }
  open.sort(
    (a, b) =>
      Number(b.focus) - Number(a.focus) ||
      statusRank[a.status] - statusRank[b.status] ||
      rank[a.priority] - rank[b.priority] ||
      b.updatedAt - a.updatedAt
  )
  const projects = data.projects
    .filter((p) => space === 'all' || p.space === space)
    .map((p) => {
      const tasks = data.tasks.filter((t) => t.projectId === p.id)
      const done = tasks.filter((t) => t.status === 'done').length
      return {
        id: p.id,
        name: p.name,
        space: p.space,
        status: p.status,
        phase: p.phase,
        phases: p.phases,
        next: p.next,
        open: tasks.length - done,
        done,
        touchedAt: p.touchedAt
      }
    })
    .sort((a, b) => (b.touchedAt || 0) - (a.touchedAt || 0))
  return {
    space,
    focus: open.filter((t) => t.focus || t.status === 'doing'),
    outstanding: open,
    inbox: data.ideas.filter((i) => i.status === 'inbox' && (space === 'all' || !spaceOf(data, i) || spaceOf(data, i) === space)),
    recent: data.log.filter(inSpace).slice(0, 15),
    projects
  }
}
