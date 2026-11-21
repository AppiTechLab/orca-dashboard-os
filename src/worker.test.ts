// Runs src/worker.ts over a mock Orca host, against a throwaway data folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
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

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'))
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
