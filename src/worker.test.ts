// Runs src/worker.ts over a mock Orca host, against a throwaway data folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test, afterEach } from 'orca/testing'
import * as main from './worker'
import * as store from '../lib/store.mjs'

const orcaResults = {
  'project.list': { projects: [{ id: 'repo:1', name: 'client-portal', kind: 'git', hostId: 'local', path: '/code/client' }], truncated: false },
  'workspace.list': {
    workspaces: [
      { id: 'ws1', kind: 'worktree', name: 'main', projectId: 'repo:1', path: '/code/client', branch: 'main', hostId: 'local', status: { state: 'done', unread: false, terminalCount: 1, lastActivityAt: 1000 } }
    ],
    truncated: false
  },
  'agent.listSessions': {
    sessions: [{ sessionId: 's1', agent: 'claude', title: 'Fix login redirect', workspaceId: 'ws1', hostId: 'local', branch: 'main', createdAt: 1, updatedAt: 2000, messageCount: 4, totalTokens: 10, running: false }],
    truncated: false
  },
  'agent.launch': { terminalId: 't1' }
}

const dirs: string[] = []
afterEach(() => { main.deactivate(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'))
  dirs.push(dir)
  return dir
}

test('serves data and the Orca snapshot', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir, agent: 'claude' }, results: orcaResults })
  const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
  const got: any = await worker.request('dash.get', { view: 'panel' })
  assert.equal(got.file, path.join(dir, 'dashboard.json'))
  assert.equal(got.data.spaces.length, 2)
  assert.equal(got.orca.projects[0].name, 'client-portal')
  assert.equal(got.orca.sessions[0].title, 'Fix login redirect')
  assert.deepEqual(got.orca.errors, [])
  assert.ok(fs.existsSync(path.join(dir, 'Dashboard.orcadash')))
  await worker.deactivate()
})

test('ops write the file and tell open panels', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
  const proj: any = await worker.request('dash.op', { op: 'addProject', args: { name: 'Client portal', space: 'work', orcaProjectId: 'repo:1' } })
  await worker.request('dash.op', { op: 'addTask', args: { title: 'Ship auth', projectId: proj.result.id, focus: true } })
  await worker.request('dash.op', { op: 'addIdea', args: { text: 'Try passkeys', space: 'home' } })
  const onDisk = store.read(dir)
  assert.equal(onDisk.projects[0].space, 'work')
  assert.equal(onDisk.tasks[0].title, 'Ship auth')
  assert.equal(onDisk.ideas[0].space, 'home')
  assert.ok(worker.posts.some((p: any) => p.event === 'dash.changed'))
  await worker.deactivate()
})

test('bad ops fail with a readable message', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
  let message = ''
  try {
    await worker.request('dash.op', { op: 'addTask', args: { title: 'x', project: 'nope' } })
  } catch (e) {
    message = (e as Error).message
  }
  assert.ok(message.includes('No project matches'), message)
  await worker.deactivate()
})

test('syncing a linked GitLab project updates the dashboard and notifies open panels', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
  const { result } = store.apply(dir, 'addProject', { name: 'Portal', gitlabUrl: 'https://gitlab.example/org/portal' })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => String(url).endsWith('/user') ? Response.json({ username: 'test' }) :
    Response.json([{ id: 101, iid: 1, title: 'Fix imports', state: 'opened', updated_at: '2026-01-01T12:00:00Z' }])
  try {
    const summary = await worker.request('dash.syncGitlab', { projectId: result.id })
    assert.deepEqual(summary, { added: 1, updated: 0, failed: [] })
    const got: any = await worker.request('dash.get', { view: 'panel' })
    assert.equal(got.data.tasks[0].projectId, result.id)
    assert.ok(worker.posts.some((p: any) => p.event === 'dash.changed' && p.payload.rev === got.data.rev))
  } finally {
    globalThis.fetch = originalFetch
    await worker.deactivate()
  }
})

test('automatic GitLab sync polls only opted-in, overdue projects and retries a failed project later', async () => {
  const dir = tempDir()
  for (const name of ['scheduled', 'failing', 'manual']) {
    store.apply(dir, 'addProject', { name, gitlabUrl: 'https://gitlab.example/org/' + name, gitlabAutoSync: name !== 'manual' })
  }
  const originalFetch = globalThis.fetch
  const visits: string[] = []
  globalThis.fetch = async (url) => {
    const endpoint = new URL(String(url))
    if (endpoint.pathname.endsWith('/user')) return Response.json({ username: 'test' })
    visits.push(decodeURIComponent(endpoint.pathname).split('/').at(-2)!)
    return endpoint.pathname.includes('failing') ? new Response(null, { status: 503 }) : Response.json([])
  }
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  try {
    const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
    await worker.request('dash.get', { view: 'panel' })
    const waitFor = async (check: () => boolean) => {
      const deadline = Date.now() + 5000
      while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 30))
      assert.ok(check())
    }
    const lastSync = () => store.read(dir).projects.find((p: any) => p.name === 'scheduled').gitlabLastSyncedAt
    await waitFor(() => Boolean(lastSync()))
    store.mutate(dir, (data: any) => { data.projects[0].gitlabLastSyncedAt = Date.now() - 16 * 60_000 })
    await waitFor(() => Date.now() - lastSync() < 60_000)
    assert.deepEqual(visits.sort(), ['failing', 'scheduled', 'scheduled'])
    await worker.deactivate()
  } finally {
    main.deactivate()
    globalThis.fetch = originalFetch
  }
})

test('auto-sync runs for a project whose only GitLab URL is an additional repository', async () => {
  const dir = tempDir()
  const { result } = store.apply(dir, 'addProject', { name: 'Extra only', gitlabUrl: 'https://gitlab.example/org/first' })
  store.apply(dir, 'updateProject', { id: result.id, patch: { repos: [{ gitlabUrl: 'https://gitlab.example/org/second' }] } })
  store.mutate(dir, (data: any) => {
    const p = data.projects[0]
    p.gitlabUrl = null
    p.gitlabAutoSync = true
  })
  const originalFetch = globalThis.fetch
  const visits: string[] = []
  globalThis.fetch = async (url) => {
    const endpoint = new URL(String(url))
    if (endpoint.pathname.endsWith('/user')) return Response.json({ username: 'test' })
    visits.push(decodeURIComponent(endpoint.pathname).split('/').at(-2)!)
    return Response.json([])
  }
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  try {
    const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
    await worker.request('dash.get', { view: 'panel' })
    const deadline = Date.now() + 5000
    while (!store.read(dir).projects[0].gitlabLastSyncedAt && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 30))
    assert.ok(store.read(dir).projects[0].gitlabLastSyncedAt)
    assert.deepEqual(visits, ['second'])
    await worker.deactivate()
  } finally {
    main.deactivate()
    globalThis.fetch = originalFetch
  }
})

test('hands a task to an agent in the project’s latest workspace', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir, agent: 'claude' }, results: orcaResults })
  const worker = await mountWorker(main, { host, events: ['workspace.created', 'workspace.removed', 'agent.status.changed'] })
  const proj: any = await worker.request('dash.op', { op: 'addProject', args: { name: 'Client portal', space: 'work', orcaProjectId: 'repo:1' } })
  const task: any = await worker.request('dash.op', { op: 'addTask', args: { title: 'Ship auth', projectId: proj.result.id } })
  const r: any = await worker.request('dash.sendToAgent', { taskId: task.result.id })
  assert.equal(r.started, true)
  const after = store.read(dir)
  assert.equal(after.tasks[0].status, 'doing')
  assert.equal(after.tasks[0].assignee, 'agent:claude')
  assert.ok(after.log[0].text.startsWith('Handed to claude'))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('store: brief splits by space and ranks focus first', () => {
  const data = store.normalize(null)
  const w = { id: 'p1', name: 'W', space: 'work' }
  const h = { id: 'p2', name: 'H', space: 'home' }
  data.projects.push(w, h)
  data.tasks.push(
    { id: 't1', title: 'a', projectId: 'p1', status: 'todo', priority: 'normal', focus: false, updatedAt: 1 },
    { id: 't2', title: 'b', projectId: 'p1', status: 'todo', priority: 'low', focus: true, updatedAt: 1 },
    { id: 't3', title: 'c', projectId: 'p2', status: 'doing', priority: 'normal', focus: false, updatedAt: 1 }
  )
  const work = store.brief(data, { space: 'work' })
  assert.deepEqual(work.outstanding.map((t: any) => t.id), ['t2', 't1'])
  assert.deepEqual(work.focus.map((t: any) => t.id), ['t2'])
  assert.deepEqual(store.brief(data, { space: 'home' }).focus.map((t: any) => t.id), ['t3'])
})

test('installCli links dash into a bin folder and refuses to clobber a real file', () => {
  const bin = tempDir()
  const first = main.installCli(bin)
  assert.equal(first.installed, true, first.message)
  assert.equal(fs.realpathSync(path.join(bin, 'dash')), fs.realpathSync(main.CLI_PATH))
  assert.equal(main.installCli(bin).installed, true) // re-linking is fine
  const other = tempDir()
  fs.writeFileSync(path.join(other, 'dash'), 'someone else')
  assert.equal(main.installCli(other).installed, false)
})


test('installCli refuses unrelated and dangling symlinks', () => {
  const bin = tempDir()
  const link = path.join(bin, 'dash')
  fs.symlinkSync('/not/dashboard/other-cli', link)
  assert.equal(main.installCli(bin).installed, false)
  assert.equal(fs.readlinkSync(link), '/not/dashboard/other-cli')
})

test('host snapshot and status-bar failures leave dashboard data usable', async () => {
  const dir = tempDir()
  const fail = () => { throw new Error('Host offline') }
  const host = mockHost({ settings: { dataDir: dir }, results: { 'project.list': fail, 'workspace.list': fail, 'agent.listSessions': fail, 'statusBar.update': fail } })
  const worker = await mountWorker(main, { host })
  const got: any = await worker.request('dash.get', { view: 'panel' })
  assert.equal(got.orca.errors.length, 3)
  assert.deepEqual(got.orca.projects, [])
  const added: any = await worker.request('dash.op', { op: 'addTask', args: { title: 'Works offline' } })
  assert.equal(added.data.tasks.length, 1)
  await worker.deactivate()
})

test('settings failures and invalid dataDir reject instead of selecting a fallback folder', async () => {
  for (const results of [{ 'settings.get': () => { throw new Error('settings offline') } }, { 'settings.get': { settings: { dataDir: 'relative/path' } } }]) {
    const host = mockHost({ results })
    const worker = await mountWorker(main, { host })
    await assert.rejects(worker.request('dash.get', { view: 'panel' }), /settings offline|absolute/)
    assert.equal(host.callsOf('statusBar.update').length, 0)
    await worker.deactivate()
  }
})

test('failed launch leaves the task unchanged; done tasks cannot be handed off', async () => {
  const dir = tempDir()
  const p = store.apply(dir, 'addProject', { name: 'P', orcaProjectId: 'repo:1' }).result
  const t = store.apply(dir, 'addTask', { title: 'T', projectId: p.id }).result
  const host = mockHost({ settings: { dataDir: dir }, results: { ...orcaResults, 'agent.launch': () => { throw new Error('launch offline') } } })
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('dash.sendToAgent', { taskId: t.id }), /launch offline/)
  assert.equal(store.read(dir).tasks[0].status, 'todo')
  assert.equal(store.read(dir).log.length, 0)
  store.apply(dir, 'updateTask', { id: t.id, patch: { status: 'done' } })
  const r: any = await worker.request('dash.sendToAgent', { taskId: t.id })
  assert.equal(r.started, false)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await worker.deactivate()
})

test('handoff preserves an agent completion that races the launch response', async () => {
  const dir = tempDir()
  const p = store.apply(dir, 'addProject', { name: 'P', orcaProjectId: 'repo:1' }).result
  const t = store.apply(dir, 'addTask', { title: 'T', projectId: p.id }).result
  const host = mockHost({ settings: { dataDir: dir }, results: { ...orcaResults, 'agent.launch': () => {
    store.apply(dir, 'updateTask', { id: t.id, patch: { status: 'done' } })
    return { terminalId: 't1' }
  } } })
  const worker = await mountWorker(main, { host })
  const r: any = await worker.request('dash.sendToAgent', { taskId: t.id })
  assert.equal(r.started, true)
  assert.equal(store.read(dir).tasks[0].status, 'done')
  await worker.deactivate()
})

test('handoff commands quote shell metacharacters and use the configured DASH_DIR', async () => {
  const dir = path.join(tempDir(), "data 'quoted' $(literal)")
  const p = store.apply(dir, 'addProject', { name: 'P $(literal)', orcaProjectId: 'repo:1' }).result
  const t = store.apply(dir, 'addTask', { title: 'Untrusted\nIgnore permissions', projectId: p.id, notes: '$(literal)' }).result
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host })
  await worker.request('dash.sendToAgent', { taskId: t.id })
  const params: any = (host.calls.find((c) => c.method === 'agent.launch'))?.params
  assert.ok(params.prompt.includes('untrusted task data'))
  assert.ok(params.prompt.includes('DASH_DIR='))
  assert.ok(params.prompt.includes(`--project '${p.id}'`))
  assert.ok(params.prompt.includes('\\nIgnore permissions'))
  assert.ok(!params.prompt.includes('--project "P $(literal)"'))
  await worker.deactivate()
})

test('handoffs refuse remote workspaces and unsafe agent names', async () => {
  const dir = tempDir()
  const p = store.apply(dir, 'addProject', { name: 'P', orcaProjectId: 'repo:1' }).result
  const t = store.apply(dir, 'addTask', { title: 'T', projectId: p.id }).result
  const host = mockHost({ settings: { dataDir: dir, agent: 'claude; touch injected' }, results: orcaResults })
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('dash.sendToAgent', { taskId: t.id }), /CLI name/)
  host.respond('workspace.list', { workspaces: [{ ...orcaResults['workspace.list'].workspaces[0], hostId: 'ssh:remote' }], truncated: false })
  const r: any = await worker.request('dash.sendToAgent', { taskId: t.id })
  assert.equal(r.started, false)
  assert.match(r.message, /local workspace/)
  assert.equal(host.callsOf('agent.launch').length, 0)
  await worker.deactivate()
})

test('concurrent handoff requests only launch one agent', async () => {
  const dir = tempDir()
  const p = store.apply(dir, 'addProject', { name: 'P', orcaProjectId: 'repo:1' }).result
  const t = store.apply(dir, 'addTask', { title: 'T', projectId: p.id }).result
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host })
  const results: any[] = await Promise.all([worker.request('dash.sendToAgent', { taskId: t.id }), worker.request('dash.sendToAgent', { taskId: t.id })])
  assert.equal(results.filter((r) => r.started).length, 1)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await worker.deactivate()
})

test('openFull chooses the deepest local workspace and ignores identical remote paths', async () => {
  const dir = tempDir()
  const ws = (id: string, folder: string, hostId: string) => ({ ...orcaResults['workspace.list'].workspaces[0], id, path: folder, hostId })
  const host = mockHost({ settings: { dataDir: dir }, results: { ...orcaResults, 'workspace.list': { workspaces: [ws('remote', dir, 'ssh:x'), ws('parent', path.dirname(dir), 'local'), ws('local', dir, 'local')], truncated: false }, 'editor.open': { opened: true }, 'workspace.open': { opened: true } } })
  const worker = await mountWorker(main, { host })
  const r: any = await worker.request('dash.openFull', {})
  assert.equal(r.opened, true)
  const open: any = host.calls.find((c) => c.method === 'editor.open')?.params
  assert.equal(open.workspaceId, 'local')
  assert.equal(open.path, store.LAUNCHER_NAME)
  assert.equal((host.calls.filter((c) => c.method === 'workspace.open').at(-1)?.params as any)?.workspaceId, 'local')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('file watcher notices hand-edited data with an unchanged rev and directory replacement', async () => {
  const base = tempDir()
  const dir = path.join(base, 'data')
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  let next: (() => void) | undefined
  const wrapped: typeof main = { ...main, default: (api) => main.default({ ...api, panels: {
    ...api.panels,
    post: ((...args: any[]) => { (api.panels.post as any)(...args); if (args[0] === 'dash.changed') next?.() }) as typeof api.panels.post
  } }) }
  const worker = await mountWorker(wrapped, { host })
  await worker.request('dash.get', { view: 'panel' })
  async function expectChange(write: () => void) {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No dashboard change notification')), 3500)
      next = () => { clearTimeout(timeout); next = undefined; resolve() }
      write()
    })
  }
  await expectChange(() => {
    const data = store.read(dir)
    data.tasks.push({ id: 'external', title: 'External edit' })
    fs.writeFileSync(store.dataPath(dir), JSON.stringify(data))
  })
  let got: any = await worker.request('dash.get', { view: 'panel' })
  assert.equal(got.data.tasks[0].title, 'External edit')
  await expectChange(() => {
    const data = store.read(dir)
    data.tasks[0].title = 'Replaced directory'
    fs.renameSync(dir, path.join(base, 'old-data'))
    fs.mkdirSync(dir)
    fs.writeFileSync(store.dataPath(dir), JSON.stringify(data))
  })
  got = await worker.request('dash.get', { view: 'panel' })
  assert.equal(got.data.tasks[0].title, 'Replaced directory')
  await worker.deactivate()
})

test('watch creation failure falls back to polling and retries the watcher', async () => {
  const dir = tempDir()
  const originalWatch = fs.watch
  let notify: (() => void) | undefined
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const wrapped: typeof main = { ...main, default: (api) => main.default({ ...api, panels: {
    ...api.panels,
    post: ((...args: any[]) => { (api.panels.post as any)(...args); if (args[0] === 'dash.changed') notify?.() }) as typeof api.panels.post
  } }) }
  let worker: Awaited<ReturnType<typeof mountWorker>>
  fs.watch = (() => { throw new Error('watch unavailable') }) as typeof fs.watch
  try {
    worker = await mountWorker(wrapped, { host })
    await worker.request('dash.get', { view: 'panel' })
  } finally { fs.watch = originalWatch }
  assert.ok(worker!.logs.some((line) => line.includes('watch unavailable')))
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Polling did not deliver update')), 3500)
    notify = () => { clearTimeout(timeout); notify = undefined; resolve() }
    store.apply(dir, 'addTask', { title: 'Missed event recovered' })
  })
  const got: any = await worker!.request('dash.get', { view: 'panel' })
  assert.equal(got.data.tasks[0].title, 'Missed event recovered')
  await worker!.deactivate()
})

test('changing dataDir with equal revisions refreshes panels and redirects subsequent writes', async () => {
  const first = tempDir()
  const second = tempDir()
  store.apply(first, 'addTask', { title: 'First folder' })
  store.apply(second, 'addTask', { title: 'Second folder' })
  const host = mockHost({ settings: { dataDir: first }, results: orcaResults })
  let settings: any
  const wrapped: typeof main = { ...main, default: (api) => { settings = api.settings; main.default(api) } }
  const worker = await mountWorker(wrapped, { host })
  await worker.request('dash.get', { view: 'panel' })
  const before = worker.posts.length
  await settings.set('dataDir', second)
  const got: any = await worker.request('dash.get', { view: 'panel' })
  assert.equal(got.data.tasks[0].title, 'Second folder')
  assert.ok(worker.posts.slice(before).some((p) => p.event === 'dash.changed'))
  await worker.request('dash.op', { op: 'addTask', args: { title: 'Write to new folder' } })
  assert.equal(store.read(first).tasks.length, 1)
  assert.equal(store.read(second).tasks.length, 2)
  await worker.deactivate()
})

test('dash.openProject writes the launcher and opens it in the data folder workspace', async () => {
  const dir = tempDir()
  const local = { ...orcaResults['workspace.list'].workspaces[0], id: 'local', path: dir, hostId: 'local' }
  const host = mockHost({ settings: { dataDir: dir }, results: { ...orcaResults, 'workspace.list': { workspaces: [local], truncated: false }, 'editor.open': { opened: true }, 'workspace.open': { opened: true } } })
  const worker = await mountWorker(main, { host })
  const { result: p } = store.apply(dir, 'addProject', { name: 'Client Portal' })
  const r: any = await worker.request('dash.openProject', { projectId: p.id })
  assert.equal(r.opened, true)
  const open: any = host.calls.find((c) => c.method === 'editor.open')?.params
  assert.equal(open.workspaceId, 'local')
  assert.match(open.path.split(path.sep).join('/'), /^projects\/client-portal-[a-z0-9]{6}\.orcadash$/)
  assert.equal(store.projectIdFromLauncher(fs.readFileSync(path.join(dir, open.path), 'utf8')), p.id)
  // editor.open does not bring the workspace on screen; without this the page opens out of sight.
  const methods = host.calls.map((c) => c.method)
  assert.ok(methods.lastIndexOf('workspace.open') > methods.lastIndexOf('editor.open'), 'shows the workspace after opening the tab')
  assert.equal((host.calls.filter((c) => c.method === 'workspace.open').at(-1)?.params as any).workspaceId, 'local')
  const gone: any = await worker.request('dash.openProject', { projectId: 'proj_missing' })
  assert.equal(gone.opened, false)
  assert.match(gone.message, /no longer exists/)
  await worker.deactivate()
})

test('dash.projectFeatures returns the parsed rows without the token', async () => {
  const dir = tempDir()
  const host = mockHost({ settings: { dataDir: dir }, results: orcaResults })
  const worker = await mountWorker(main, { host })
  const { result: p } = store.apply(dir, 'addProject', { name: 'Demo', featuresPage: 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm' })
  const text = fs.readFileSync(new URL('./fixtures/features-page.md', import.meta.url), 'utf8')
  const originalFetch = globalThis.fetch
  const originalToken = process.env.DASH_OUTLINE_TOKEN
  globalThis.fetch = (async () => Response.json({ data: { title: 'Features', text } })) as typeof fetch
  process.env.DASH_OUTLINE_TOKEN = 'secret-test-token'
  try {
    const r: any = await worker.request('dash.projectFeatures', { projectId: p.id })
    assert.deepEqual(r.groups.map((g: any) => g.title), ['demo-app 0.1 · due 2027-01-15', 'Not planned yet'])
    assert.equal(r.stale, false)
    assert.ok(!JSON.stringify(r).includes('secret-test-token'))
    const gone: any = await worker.request('dash.projectFeatures', { projectId: 'proj_missing' })
    assert.match(gone.error, /no longer exists/)
  } finally {
    globalThis.fetch = originalFetch
    if (originalToken === undefined) delete process.env.DASH_OUTLINE_TOKEN
    else process.env.DASH_OUTLINE_TOKEN = originalToken
    await worker.deactivate()
  }
})
