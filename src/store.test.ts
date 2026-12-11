import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assert, test, afterEach } from 'orca/testing'
import * as store from '../lib/store.mjs'
import { projectRepos } from '../lib/repos.mjs'

const dirs: string[] = []
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-store-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const cli = fileURLToPath(new URL('../bin/dash.mjs', import.meta.url))
const cliAsync = (dir: string, i: number) => new Promise<void>((resolve, reject) => {
  const child = spawn(process.execPath, [cli, 'task', `Concurrent ${i}`, '--json'], { env: { ...process.env, DASH_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (s) => { err += s })
  child.on('error', reject)
  child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(err)))
})

test('concurrent first-time CLI writers retain every task and revision', async () => {
  const dir = temp()
  await Promise.all(Array.from({ length: 24 }, (_, i) => cliAsync(dir, i)))
  const data = store.read(dir)
  assert.equal(data.tasks.length, 24)
  assert.equal(new Set(data.tasks.map((t: any) => t.title)).size, 24)
  assert.equal(data.rev, 24)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Dashboard.orcadash', 'dashboard.json'])
})

test('dead directory owners are reclaimed safely by concurrent writers', async () => {
  const dir = temp()
  store.ensure(dir)
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' })
  const lock = store.dataPath(dir) + '.lock'
  fs.mkdirSync(lock)
  fs.writeFileSync(path.join(lock, `owner-${dead.stdout}-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`), '')
  await Promise.all(Array.from({ length: 16 }, (_, i) => cliAsync(dir, i)))
  assert.equal(store.read(dir).tasks.length, 16)
})

test('an old live PID lock is never stolen and a dead legacy lock is reclaimed', () => {
  const dir = temp()
  store.ensure(dir)
  const lock = store.dataPath(dir) + '.lock'
  fs.writeFileSync(lock, String(process.pid))
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(lock, old, old)
  assert.throws(() => store.apply(dir, 'addTask', { title: 'Must wait' }), /locked/)
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid))
  fs.rmSync(lock)
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' })
  fs.writeFileSync(lock, dead.stdout)
  store.apply(dir, 'addTask', { title: 'Recovered' })
  assert.equal(store.read(dir).tasks.length, 1)
})

test('failed mutations leave the original bytes intact and release the lock', () => {
  const dir = temp()
  store.ensure(dir)
  const before = fs.readFileSync(store.dataPath(dir), 'utf8')
  assert.throws(() => store.mutate(dir, (d) => { d.tasks.push({ id: 'x' }); throw new Error('abort') }), /abort/)
  assert.equal(fs.readFileSync(store.dataPath(dir), 'utf8'), before)
  store.apply(dir, 'addTask', { title: 'Still writable' })
  assert.equal(store.read(dir).rev, 1)
})

test('unique suffixes work, exact IDs win, empty and ambiguous IDs fail', () => {
  const dir = temp()
  store.mutate(dir, (d) => { d.tasks = [{ id: 'task_a123', title: 'A' }, { id: 'task_b123', title: 'B' }] })
  const before = fs.readFileSync(store.dataPath(dir), 'utf8')
  for (const id of ['', undefined, '123']) assert.throws(() => store.apply(dir, 'updateTask', { id, patch: { status: 'done' } }), /required|Ambiguous/)
  assert.equal(fs.readFileSync(store.dataPath(dir), 'utf8'), before)
  assert.equal(store.apply(dir, 'updateTask', { id: 'a123', patch: { status: 'done' } }).result.title, 'A')
  assert.equal(store.apply(dir, 'updateTask', { id: 'task_b123', patch: { status: 'done' } }).result.title, 'B')
})

test('project and space prefixes must be unique and IDs take precedence', () => {
  const d = store.normalize({ projects: [{ id: 'Alpha', name: 'Beta' }, { id: 'b', name: 'Alpha more' }, { id: 'c', name: 'Alpha again' }] })
  assert.equal(store.findProject(d, 'Alpha').id, 'Alpha')
  assert.throws(() => store.findProject(d, 'Al'), /Ambiguous/)
  d.spaces = [{ id: 'w', name: 'Work' }, { id: 'x', name: 'Working' }]
  assert.throws(() => store.findSpace(d, 'Wor'), /Ambiguous/)
  assert.equal(store.findSpace(d, 'w'), 'w')
})

test('normalizes legacy fields, invalid enum values and layout without losing extensions', () => {
  const d = store.normalize({ rev: -1, extra: 'keep', tasks: [{ id: 'a', title: null, status: 'bogus', notes: {}, focus: 'false', extra: 42 }], projects: [{ id: 'p' }], ideas: [{ id: 'i' }], log: [{ id: 'l' }], prefs: { space: { panel: 'gone' }, layout: { panel: { order: ['focus', 'focus', 'bogus'], hidden: ['bogus', 'recent', 'recent'] } } } })
  assert.equal(d.tasks[0].title, 'Untitled task')
  assert.equal(d.tasks[0].notes, '')
  assert.equal(d.tasks[0].status, 'todo')
  assert.equal(d.tasks[0].focus, false)
  assert.equal(d.tasks[0].extra, 42)
  assert.equal(d.extra, 'keep')
  assert.equal(d.rev, 0)
  assert.equal(d.prefs.space.panel, 'all')
  assert.equal(d.prefs.layout.panel.order.length, 5)
  assert.deepEqual(d.prefs.layout.panel.hidden, ['recent'])
  store.brief(d)
})

test('invalid records, duplicate IDs, future schemas and corrupt JSON fail without overwriting', () => {
  for (const raw of [{ tasks: [null] }, { tasks: [{ title: 'missing id' }] }, { tasks: [{ id: 'x' }, { id: 'x' }] }, { version: 99 }]) assert.throws(() => store.normalize(raw), /Invalid|Duplicate|newer/)
  const dir = temp()
  fs.writeFileSync(store.dataPath(dir), '{broken')
  assert.throws(() => store.apply(dir, 'addTask', { title: 'x' }), /Cannot read/)
  assert.equal(fs.readFileSync(store.dataPath(dir), 'utf8'), '{broken')
})

test('done timestamps, focus, reopening and repeated bot completion are consistent', () => {
  const dir = temp()
  const task = store.apply(dir, 'addTask', { title: 'x', status: 'done', focus: true }).result
  assert.ok(task.doneAt)
  assert.equal(task.focus, false)
  store.apply(dir, 'updateTask', { id: task.id, patch: { focus: true } })
  assert.equal(store.read(dir).tasks[0].focus, false)
  store.apply(dir, 'updateTask', { id: task.id, patch: { status: 'doing', focus: true } })
  assert.equal(store.read(dir).tasks[0].doneAt, null)
  for (let i = 0; i < 2; i++) store.apply(dir, 'updateTask', { id: task.id, patch: { status: 'done', focus: true }, by: 'bot:test' })
  assert.equal(store.read(dir).log.length, 1)
  assert.equal(store.read(dir).tasks[0].focus, false)
})

test('promotion is idempotent and project deletion detaches tasks and ideas', () => {
  const dir = temp()
  const p = store.apply(dir, 'addProject', { name: 'P', space: 'work' }).result
  const idea = store.apply(dir, 'addIdea', { text: 'Idea', projectId: p.id }).result
  const first = store.apply(dir, 'promoteIdea', { id: idea.id }).result
  assert.equal(store.apply(dir, 'promoteIdea', { id: idea.id }).result.id, first.id)
  store.apply(dir, 'deleteProject', { id: p.id })
  const d = store.read(dir)
  assert.equal(d.tasks.length, 1)
  assert.equal(d.tasks[0].projectId, null)
  assert.equal(d.ideas[0].projectId, null)
})

test('malformed mutation arguments and prototype operation names cannot write', () => {
  const dir = temp()
  store.ensure(dir)
  for (const op of ['constructor', '__proto__', 'toString']) assert.throws(() => store.apply(dir, op, {}), /Unknown op/)
  for (const args of [{ title: {} }, { title: 'x', by: true }, { title: 'x', focus: 'false' }, { title: 'x', projectId: 1 }]) assert.throws(() => store.apply(dir, 'addTask', args))
  assert.throws(() => store.apply(dir, 'deleteProject', {}), /required/)
  assert.equal(store.read(dir).rev, 0)
})

test('dataDir resolves ~/ and rejects relative and unsupported home syntax', () => {
  assert.equal(store.resolveDir('~/a/../b'), path.join(os.homedir(), 'b'))
  for (const dir of ['relative', '~someone/path', '/tmp/\0bad']) assert.throws(() => store.resolveDir(dir), /absolute/)
})

test('symlink locks are refused without touching the target', () => {
  const dir = temp()
  store.ensure(dir)
  const target = path.join(dir, 'unrelated')
  fs.writeFileSync(target, 'keep')
  fs.symlinkSync(target, store.dataPath(dir) + '.lock')
  assert.throws(() => store.apply(dir, 'addTask', { title: 'x' }), /symlink/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep')
})

test('featuresPage accepts only wiki document URLs and clears with empty', () => {
  const d = store.emptyData()
  const page = 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm'
  const p = store.ops.addProject(d, { name: 'A', featuresPage: page })
  assert.equal(p.featuresPage, page)
  assert.throws(() => store.ops.updateProject(d, { id: p.id, patch: { featuresPage: 'https://wiki.appitech.hevs.ch/collection/x-1234567890' } }), /document/)
  assert.throws(() => store.ops.updateProject(d, { id: p.id, patch: { featuresPage: 'https://evil.example/doc/features-ER1YNUgpcm' } }), /document/)
  assert.equal(store.ops.updateProject(d, { id: p.id, patch: { featuresPage: '' } }).featuresPage, null)
  assert.equal(store.ops.addProject(d, { name: 'B' }).featuresPage, null)
  const legacy = store.normalize({ ...store.emptyData(), projects: [{ id: 'proj_legacy', name: 'Old' }] })
  assert.equal(legacy.projects[0].featuresPage, null)
})

const WIKI_DOC = 'https://wiki.appitech.hevs.ch/doc/a-aaaaaaaaaa'

test('projectRepos lists the primary repository first and skips empty entries', () => {
  assert.deepEqual(projectRepos({ orcaProjectId: 'repo:1', gitlabUrl: null, repos: [{ orcaProjectId: null, gitlabUrl: 'https://gitlab.com/example/api' }, { orcaProjectId: null, gitlabUrl: null }] }), [
    { orcaProjectId: 'repo:1', gitlabUrl: null },
    { orcaProjectId: null, gitlabUrl: 'https://gitlab.com/example/api' }
  ])
  assert.deepEqual(projectRepos({ orcaProjectId: null, gitlabUrl: null, repos: [] }), [])
  assert.deepEqual(projectRepos({ orcaProjectId: 'repo:1' }), [{ orcaProjectId: 'repo:1', gitlabUrl: null }])
})

test('repos are validated', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A', orcaProjectId: 'repo:1' })
  const upd = (id: string, repos: unknown[]) => store.ops.updateProject(d, { id, patch: { repos } })
  assert.throws(() => upd(p.id, [{ gitlabUrl: 'http://gitlab.com/x/y' }]), /GitLab project URL/)
  assert.deepEqual(upd(p.id, [{ orcaProjectId: null, gitlabUrl: null }]).repos, [])
  assert.throws(() => upd(p.id, [{ orcaProjectId: 'repo:1' }]), /already linked/)
  assert.throws(() => upd(p.id, [{ orcaProjectId: 'repo:2' }, { orcaProjectId: 'repo:2' }]), /already linked/)
  const q = store.ops.addProject(d, { name: 'B', orcaProjectId: 'repo:3' })
  assert.throws(() => upd(p.id, [{ orcaProjectId: 'repo:3' }]), /already linked/)
  upd(q.id, [{ orcaProjectId: 'repo:4' }])
  assert.throws(() => upd(p.id, [{ orcaProjectId: 'repo:4' }]), /already linked/)
  assert.throws(() => upd(p.id, Array.from({ length: 21 }, (_, i) => ({ gitlabUrl: `https://gitlab.com/example/r${i}` }))), /20/)
  assert.deepEqual(upd(p.id, [{ orcaProjectId: 'repo:2', gitlabUrl: 'https://gitlab.com/example/api/' }]).repos, [{ orcaProjectId: 'repo:2', gitlabUrl: 'https://gitlab.com/example/api' }])
  const legacy = store.normalize({ ...store.emptyData(), projects: [{ id: 'proj_legacy', name: 'Old' }] })
  assert.deepEqual(legacy.projects[0].repos, [])
  assert.equal(legacy.projects[0].meetingNotes, null)
  assert.deepEqual(legacy.projects[0].featureWorkspaces, {})
  assert.deepEqual(store.ops.addProject(d, { name: 'C' }).repos, [])
})

test("findProject finds a project by an additional repository's Orca id", () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A' })
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ orcaProjectId: 'repo:7' }] } })
  assert.equal(store.findProject(d, 'repo:7').id, p.id)
})

test('linking an Orca project as an additional repository stops ignoring it', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A' })
  store.ops.ignoreOrcaProject(d, { orcaProjectId: 'repo:8' })
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ orcaProjectId: 'repo:8' }] } })
  assert.deepEqual(d.ignoredOrcaProjects, [])
})

test('meetingNotes accepts only wiki document URLs', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A', meetingNotes: WIKI_DOC })
  assert.equal(p.meetingNotes, WIKI_DOC)
  assert.throws(() => store.ops.updateProject(d, { id: p.id, patch: { meetingNotes: 'https://wiki.appitech.hevs.ch/collection/x-1234567890' } }), /meeting notes/)
  assert.equal(store.ops.updateProject(d, { id: p.id, patch: { meetingNotes: '' } }).meetingNotes, null)
  assert.equal(store.ops.addProject(d, { name: 'B' }).meetingNotes, null)
})

test('setFeatureWorkspace sets and clears one entry', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A' })
  const touched = p.touchedAt = 5
  store.ops.setFeatureWorkspace(d, { project: p.id, feature: WIKI_DOC, workspaceId: 'ws9' })
  assert.deepEqual(p.featureWorkspaces, { [WIKI_DOC]: 'ws9' })
  store.ops.setFeatureWorkspace(d, { project: p.id, feature: WIKI_DOC, workspaceId: null })
  assert.deepEqual(p.featureWorkspaces, {})
  assert.equal(p.touchedAt, touched)
  assert.throws(() => store.ops.setFeatureWorkspace(d, { project: 'nope', feature: WIKI_DOC, workspaceId: 'ws9' }), /No project/)
})

test('a primary Orca project cannot already be an additional repository', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A' })
  const q = store.ops.addProject(d, { name: 'B' })
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ orcaProjectId: 'repo:5' }] } })
  assert.throws(() => store.ops.addProject(d, { name: 'C', orcaProjectId: 'repo:5' }), /already linked to "A"/)
  assert.throws(() => store.ops.updateProject(d, { id: q.id, patch: { orcaProjectId: 'repo:5' } }), /already linked to "A"/)
  assert.throws(() => store.ops.updateProject(d, { id: p.id, patch: { orcaProjectId: 'repo:5' } }), /already linked to "A"/)
  assert.equal(store.ops.updateProject(d, { id: q.id, patch: { orcaProjectId: 'repo:6' } }).orcaProjectId, 'repo:6')
})

test('gitlabAutoSync stays on while any linked repository has a GitLab URL', () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'A' })
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ gitlabUrl: 'https://gitlab.com/example/api' }], gitlabAutoSync: true } })
  assert.equal(p.gitlabAutoSync, true)
  store.ops.updateProject(d, { id: p.id, patch: { goal: 'Ship' } })
  assert.equal(p.gitlabAutoSync, true)
  store.ops.updateProject(d, { id: p.id, patch: { repos: [] } })
  assert.equal(p.gitlabAutoSync, false)
})

test('project launchers are per project, safe and stable', () => {
  const dir = temp()
  const a = { id: 'prj_aaaaaa111111', name: 'XR & Lab: v2/beta' }
  const b = { id: 'prj_bbbbbb222222', name: 'xr lab v2 beta' }
  const pa = store.ensureProjectLauncher(dir, a)
  const pb = store.ensureProjectLauncher(dir, b)
  assert.notEqual(pa, pb)
  for (const [p, project] of [[pa, a], [pb, b]] as const) {
    assert.match(path.basename(p), /^[a-z0-9-]+\.orcadash$/)
    assert.equal(path.dirname(p), path.join(store.resolveDir(dir), 'projects'))
    assert.equal(store.projectIdFromLauncher(fs.readFileSync(p, 'utf8')), project.id)
  }
  const before = fs.statSync(pa).mtimeMs
  assert.equal(store.ensureProjectLauncher(dir, a), pa)
  assert.equal(fs.statSync(pa).mtimeMs, before)
  assert.equal(store.ensureProjectLauncher(dir, { id: 'prj_cccccc333333', name: '!!!' }).endsWith(`${path.sep}project-333333.orcadash`), true)
  assert.equal(store.projectIdFromLauncher('Dashboard OS launcher.\n'), null)
})

test('workspace launchers sit in .orca/ and are hidden from git once', () => {
  const root = temp()
  fs.mkdirSync(path.join(root, '.git', 'info'), { recursive: true })
  fs.writeFileSync(path.join(root, '.git', 'info', 'exclude'), '# local excludes\nbuild/')
  const project = { id: 'prj_aaaaaa111111', name: 'Client Portal' }
  const rel = store.ensureWorkspaceLauncher(root, project)
  assert.equal(rel, '.orca/client-portal-111111.orcadash')
  assert.equal(store.projectIdFromLauncher(fs.readFileSync(path.join(root, rel), 'utf8')), project.id)
  assert.equal(store.ensureWorkspaceLauncher(root, project), rel)
  const exclude = fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8')
  assert.equal(exclude, '# local excludes\nbuild/\n/.orca/*.orcadash\n')
})

test('workspace launchers in a git worktree are hidden through the main repository', () => {
  const main = temp()
  const worktree = temp()
  const gitDir = path.join(main, '.git', 'worktrees', 'feature')
  fs.mkdirSync(gitDir, { recursive: true })
  fs.writeFileSync(path.join(gitDir, 'commondir'), '../..\n')
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${gitDir}\n`)
  store.ensureWorkspaceLauncher(worktree, { id: 'prj_aaaaaa111111', name: 'P' })
  assert.equal(fs.readFileSync(path.join(main, '.git', 'info', 'exclude'), 'utf8'), '/.orca/*.orcadash\n')
})

test('workspace launchers in a plain folder leave no git files', () => {
  const root = temp()
  const rel = store.ensureWorkspaceLauncher(root, { id: 'prj_aaaaaa111111', name: 'P' })
  assert.ok(fs.existsSync(path.join(root, rel)))
  assert.equal(fs.existsSync(path.join(root, '.git')), false)
})

test('addProject keeps additional repositories and refuses an Orca project linked elsewhere', () => {
  const d = store.emptyData()
  store.ops.addProject(d, { name: 'First', orcaProjectId: 'repo:1' })
  const p = store.ops.addProject(d, { name: 'Second', orcaProjectId: 'repo:2', repos: [{ orcaProjectId: 'repo:3', gitlabUrl: 'https://gitlab.com/example/api' }] })
  assert.deepEqual(p.repos, [{ orcaProjectId: 'repo:3', gitlabUrl: 'https://gitlab.com/example/api' }])
  assert.throws(() => store.ops.addProject(d, { name: 'Third', repos: [{ orcaProjectId: 'repo:1' }] }), /already linked to "First"/)
  assert.equal(d.projects.length, 2)
})

test('addProject allows auto-sync when only an additional repository has a GitLab URL', () => {
  const d = store.emptyData()
  const a = store.ops.addProject(d, { name: 'A', gitlabAutoSync: true, repos: [{ gitlabUrl: 'https://gitlab.com/example/api' }] })
  assert.equal(a.gitlabAutoSync, true)
  assert.equal(store.ops.addProject(d, { name: 'B', gitlabAutoSync: true }).gitlabAutoSync, false)
})

const shared = (name: string, more: Record<string, unknown> = {}) => ({
  name, space: null, status: 'active', goal: '', gitlabUrl: null, gitlabAutoSync: false, repos: [] as string[],
  featuresPage: null, wikiPages: [] as string[], meetingNotes: null, phases: [] as string[], phase: '', ...more
})

test('importing projects adds new ones, links them to Orca repos and never touches existing ones', () => {
  const dir = temp()
  store.apply(dir, 'addProject', { name: 'Existing', gitlabUrl: 'https://gitlab.com/g/old', orcaProjectId: 'o9', next: 'keep me' })
  const existing = store.read(dir).projects[0]
  const { result } = store.apply(dir, 'importProjects', {
    projects: [
      shared('A', { gitlabUrl: 'https://gitlab.com/g/a', repos: ['https://gitlab.com/g/a-api'], gitlabAutoSync: true }),
      shared('B', { gitlabUrl: 'https://gitlab.com/g/b' }),
      shared('existing', { gitlabUrl: 'https://gitlab.com/g/new' }),
      shared('C', { gitlabUrl: 'https://gitlab.com/G/old.git' }),
      shared('Local', { phases: ['Plan'], phase: 'Plan', space: 'Day work' }),
      shared('Odd', { space: 'Nope' })
    ],
    links: { 'gitlab.com/g/a': 'o1', 'gitlab.com/g/a-api': 'o2', 'gitlab.com/g/b': 'o9' }
  })
  assert.deepEqual(result.added, ['A', 'B', 'Local', 'Odd'])
  assert.deepEqual(result.linked, ['A'])
  assert.deepEqual(result.sync, ['A', 'B'].map((n) => store.read(dir).projects.find((p: any) => p.name === n).id))
  assert.deepEqual(result.unlinked, [
    { name: 'B', reason: 'no matching Orca repo' },
    { name: 'Local', reason: 'no GitLab link' },
    { name: 'Odd', reason: 'no GitLab link' }
  ])
  assert.deepEqual(result.skipped, [
    { name: 'existing', reason: 'already on your dashboard' },
    { name: 'C', reason: 'its GitLab project is already on your dashboard' }
  ])
  const data = store.read(dir)
  const byName = (n: string) => data.projects.find((p: any) => p.name === n)
  assert.equal(byName('A').orcaProjectId, 'o1')
  assert.equal(byName('A').repos[0].orcaProjectId, 'o2')
  assert.equal(byName('A').gitlabAutoSync, true)
  assert.equal(byName('B').orcaProjectId, null)
  assert.deepEqual(byName('Local').phases, ['Plan'])
  assert.equal(byName('Local').space, 'work')
  assert.equal(byName('Odd').space, null)
  assert.equal(byName('Existing').next, 'keep me')
  assert.deepEqual(byName('Existing'), existing)
  assert.equal(data.projects.length, 5)
})

test('a project that cannot be added is skipped and the rest go in', () => {
  const dir = temp()
  const { result } = store.apply(dir, 'importProjects', {
    projects: [shared('Bad', { gitlabUrl: 'https://gitlab.com/g/bad', phases: ['X'], phase: 'X' }), shared('Good')]
  })
  assert.equal(result.skipped.length, 1)
  assert.equal(result.skipped[0].name, 'Bad')
  assert.match(result.skipped[0].reason, /Sync GitLab epics/)
  assert.deepEqual(result.added, ['Good'])
  assert.throws(() => store.apply(dir, 'importProjects', { projects: 'nope' }), /projects must be a list/)
})
