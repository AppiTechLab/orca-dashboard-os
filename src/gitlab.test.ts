import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, assert, afterEach } from 'orca/testing'
import { syncGitlab } from '../lib/gitlab.mjs'
import * as store from '../lib/store.mjs'

const source = 'https://gitlab.example/team/subgroup/portal'
const dirs: string[] = []
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-gitlab-test-'))
  dirs.push(dir)
  const { result } = store.apply(dir, 'addProject', { name: 'Portal', gitlabUrl: source })
  return { dir, projectId: result.id }
}
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

const issue = {
  id: 123, iid: 7, title: 'Fix search', state: 'opened', updated_at: '2026-01-01T12:00:00Z',
  description: 'Results are missing', assignees: [{ username: 'alice' }], labels: ['bug'],
  milestone: { title: 'January' }, due_date: '2026-01-10'
}
const page = (rows: unknown[], next = '') => Response.json(rows, { headers: { 'x-next-page': next } })

test('GitLab pulls all pages, matches stable IDs and preserves local workflow across pulls', async () => {
  const { dir, projectId } = setup()
  const closed = { ...issue, id: 124, iid: 8, state: 'closed', closed_at: '2026-01-01T11:00:00Z' }
  const pages: typeof fetch = async (input) => {
    const url = new URL(String(input))
    assert.equal(url.pathname, '/api/v4/projects/team%2Fsubgroup%2Fportal/issues')
    return url.searchParams.get('page') === '1' ? page([issue], '2') : page([closed])
  }
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 2, updated: 0 })
  const tasks = store.read(dir).tasks
  const open = tasks.find((t: any) => t.gitlab.iid === 7)
  assert.equal(open.gitlab.url, source + '/-/issues/7')
  assert.equal(open.assignee, '@alice')
  assert.equal(tasks.find((t: any) => t.gitlab.iid === 8).doneAt, Date.parse(closed.closed_at))
  store.apply(dir, 'updateTask', { id: open.id, patch: { status: 'doing', priority: 'high', notes: 'Reproduce locally', focus: true } })
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 0, updated: 0 })
  const changed = { ...issue, title: 'Fix empty search', state: 'closed', updated_at: '2026-01-02T12:00:00Z' }
  assert.deepEqual(await syncGitlab(dir, projectId, async () => page([changed])), { added: 0, updated: 1 })
  const done = store.read(dir).tasks.find((t: any) => t.id === open.id)
  assert.equal(done.status, 'done')
  assert.equal(done.title, changed.title)
  assert.equal(done.priority, 'high')
  assert.equal(done.notes, 'Reproduce locally')
  assert.equal(done.focus, false)
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 0, updated: 0 })
  await syncGitlab(dir, projectId, async () => page([{ ...issue, updated_at: '2026-01-03T12:00:00Z' }]))
  assert.equal(store.read(dir).tasks.find((t: any) => t.id === open.id).status, 'todo')
})

test('GitLab page errors and project relinks during a pull leave imported tasks untouched', async () => {
  const { dir, projectId } = setup()
  const before = fs.readFileSync(store.dataPath(dir), 'utf8')
  await assert.rejects(syncGitlab(dir, projectId, async (url) => String(url).endsWith('page=1')
    ? page([issue], '2') : new Response(null, { status: 403 })), /HTTP 403/)
  assert.equal(fs.readFileSync(store.dataPath(dir), 'utf8'), before)
  await assert.rejects(syncGitlab(dir, projectId, async () => {
    store.apply(dir, 'updateProject', { id: projectId, patch: { gitlabUrl: null } })
    return page([issue])
  }), /link changed/)
  assert.equal(store.read(dir).tasks.length, 0)
})

test('GitLab credentials are host-scoped and personal assignments map to Mine', async () => {
  const { dir, projectId } = setup()
  const token = process.env.DASH_GITLAB_TOKEN
  const host = process.env.DASH_GITLAB_HOST
  try {
    process.env.DASH_GITLAB_TOKEN = 'test-only'
    process.env.DASH_GITLAB_HOST = 'another.example'
    await syncGitlab(dir, projectId, async (_url, options) => {
      assert.equal(new Headers(options?.headers).has('PRIVATE-TOKEN'), false)
      return page([issue])
    })
    process.env.DASH_GITLAB_HOST = 'gitlab.example'
    await syncGitlab(dir, projectId, async (url, options) => {
      assert.equal(new Headers(options?.headers).get('PRIVATE-TOKEN'), 'test-only')
      assert.equal(options?.redirect, 'error')
      return String(url).endsWith('/user') ? Response.json({ username: 'alice' }) : page([issue])
    })
    assert.equal(store.read(dir).tasks[0].assignee, 'me')
    assert.ok(!JSON.stringify(store.read(dir)).includes('test-only'))
    assert.throws(() => store.apply(dir, 'updateProject', { id: projectId, patch: { gitlabUrl: 'https://alice:secret@example.org/a/b' } }), /project URL/)
  } finally {
    if (token === undefined) delete process.env.DASH_GITLAB_TOKEN
    else process.env.DASH_GITLAB_TOKEN = token
    if (host === undefined) delete process.env.DASH_GITLAB_HOST
    else process.env.DASH_GITLAB_HOST = host
  }
})
