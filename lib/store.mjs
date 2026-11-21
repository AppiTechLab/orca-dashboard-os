// Dashboard OS data store. Plain JS (no build step) so the Orca worker, the `dash` CLI and any
// bot or agent share one implementation. The JSON file is the single source of truth.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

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
  return chosen.startsWith('~') ? path.join(os.homedir(), chosen.slice(1)) : chosen
}

export function dataPath(dir) {
  return path.join(resolveDir(dir), FILE_NAME)
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`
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
      { id: 'bot:OpenBot · AI Workflow Architect', name: 'OpenBot', kind: 'bot' },
      { id: 'bot:AgentsRoom · Project Manager', name: 'AgentsRoom PM', kind: 'bot' },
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
  out.rev = Number.isFinite(out.rev) ? out.rev : 0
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
  if (!fs.existsSync(file)) writeAtomic(file, normalize(null))
  const launcher = path.join(root, LAUNCHER_NAME)
  if (!fs.existsSync(launcher)) {
    fs.writeFileSync(
      launcher,
      'Dashboard OS launcher. Orca opens this file as the full dashboard.\n' +
        'Data lives in dashboard.json beside it; edit it with the `dash` CLI.\n'
    )
  }
  return { root, file, launcher }
}

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

const sleeper = new Int32Array(new SharedArrayBuffer(4))
function withLock(file, fn) {
  const lock = `${file}.lock`
  const deadline = Date.now() + 3000
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmSync(lock, { force: true })
      } catch {}
      if (Date.now() > deadline) throw new Error(`dashboard is locked (${lock})`)
      Atomics.wait(sleeper, 0, 0, 25)
    }
  }
  try {
    return fn()
  } finally {
    fs.rmSync(lock, { force: true })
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
    writeAtomic(file, data)
    return { result, data }
  })
}

// ---------------------------------------------------------------------------------------------
// Lookups

const norm = (s) => String(s || '').trim().toLowerCase()

export function findProject(data, ref) {
  if (!ref) return null
  const r = norm(ref)
  return (
    data.projects.find((p) => p.id === ref || p.orcaProjectId === ref) ||
    data.projects.find((p) => norm(p.name) === r) ||
    data.projects.find((p) => norm(p.name).startsWith(r)) ||
    null
  )
}

function mustProject(data, ref) {
  if (ref === undefined || ref === null || ref === '') return null
  const p = findProject(data, ref)
  if (!p) throw new Error(`No project matches "${ref}"`)
  return p
}

export function findSpace(data, ref) {
  if (!ref) return null
  const r = norm(ref)
  const s =
    data.spaces.find((x) => x.id === ref || norm(x.name) === r) ||
    data.spaces.find((x) => norm(x.name).startsWith(r) || norm(x.id).startsWith(r))
  if (!s) throw new Error(`No space matches "${ref}" (have: ${data.spaces.map((x) => x.id).join(', ')})`)
  return s.id
}

function byId(list, id, what) {
  const item = list.find((x) => x.id === id) || list.find((x) => x.id.endsWith(id))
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

function oneOf(value, allowed, what) {
  if (value === undefined) return undefined
  if (!allowed.includes(value)) throw new Error(`${what} must be one of ${allowed.join(', ')}`)
  return value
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
      space: a.space ? findSpace(data, a.space) : null,
      status: oneOf(a.status, TASK_STATUSES, 'status') || 'todo',
      priority: oneOf(a.priority, PRIORITIES, 'priority') || 'normal',
      focus: Boolean(a.focus),
      assignee: a.assignee || 'me',
      notes: a.notes || '',
      due: a.due || null,
      by: a.by || 'me',
      fromIdea: a.fromIdea || undefined,
      createdAt: now,
      updatedAt: now,
      doneAt: null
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
      task.projectId = ref ? mustProject(data, ref).id : null
    }
    if (patch.status && patch.status !== task.status) {
      task.doneAt = patch.status === 'done' ? Date.now() : null
      if (patch.status === 'done') patch.focus = false
    }
    if (patch.assignee) ensurePerson(data, patch.assignee)
    Object.assign(task, patch, { updatedAt: Date.now() })
    const p = task.projectId && data.projects.find((x) => x.id === task.projectId)
    if (p) p.touchedAt = Date.now()
    if (patch.status === 'done' && a.by && a.by !== 'me') {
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
    const now = Date.now()
    const project = {
      id: newId('proj'),
      name,
      space: a.space ? findSpace(data, a.space) : null,
      status: oneOf(a.status, PROJECT_STATUSES, 'project status') || 'active',
      phase: a.phase || '',
      goal: a.goal || '',
      next: a.next || '',
      orcaProjectId: a.orcaProjectId || null,
      createdAt: now,
      touchedAt: now
    }
    data.projects.push(project)
    data.ignoredOrcaProjects = data.ignoredOrcaProjects.filter((x) => x !== project.orcaProjectId)
    return project
  },

  updateProject(data, a) {
    const project = mustProject(data, a.id ?? a.project)
    const patch = pick(a.patch || a, ['name', 'status', 'phase', 'goal', 'next', 'space', 'orcaProjectId'])
    oneOf(patch.status, PROJECT_STATUSES, 'project status')
    if (patch.space !== undefined) patch.space = patch.space ? findSpace(data, patch.space) : null
    Object.assign(project, patch, { touchedAt: Date.now() })
    return project
  },

  deleteProject(data, a) {
    const project = mustProject(data, a.id ?? a.project)
    data.projects = data.projects.filter((x) => x !== project)
    for (const t of data.tasks) if (t.projectId === project.id) t.projectId = null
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

export function apply(dir, op, args = {}) {
  const fn = ops[op]
  if (!fn) throw new Error(`Unknown op "${op}"`)
  return mutate(dir, (data) => fn(data, args))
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
