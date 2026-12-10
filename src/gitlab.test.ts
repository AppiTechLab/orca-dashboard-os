import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, assert, afterEach } from 'orca/testing'
import { syncGitlab, fetchMergeRequests } from '../lib/gitlab.mjs'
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
    if (/\/(epics|merge_requests)$/.test(url.pathname)) return page([])
    assert.equal(url.pathname, '/api/v4/projects/team%2Fsubgroup%2Fportal/issues')
    return url.searchParams.get('page') === '1' ? page([issue], '2') : page([closed])
  }
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 2, updated: 0, failed: [] })
  const tasks = store.read(dir).tasks
  const open = tasks.find((t: any) => t.gitlab.iid === 7)
  assert.equal(open.gitlab.url, source + '/-/issues/7')
  assert.equal(open.assignee, '@alice')
  assert.equal(tasks.find((t: any) => t.gitlab.iid === 8).doneAt, Date.parse(closed.closed_at))
  store.apply(dir, 'updateTask', { id: open.id, patch: { status: 'doing', priority: 'high', notes: 'Reproduce locally', focus: true } })
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 0, updated: 0, failed: [] })
  const changed = { ...issue, title: 'Fix empty search', state: 'closed', updated_at: '2026-01-02T12:00:00Z' }
  assert.deepEqual(await syncGitlab(dir, projectId, async () => page([changed])), { added: 0, updated: 1, failed: [] })
  const done = store.read(dir).tasks.find((t: any) => t.id === open.id)
  assert.equal(done.status, 'done')
  assert.equal(done.title, changed.title)
  assert.equal(done.priority, 'high')
  assert.equal(done.phase, '')
  assert.equal(done.notes, 'Reproduce locally')
  assert.equal(done.focus, false)
  assert.deepEqual(await syncGitlab(dir, projectId, pages), { added: 0, updated: 0, failed: [] })
  await syncGitlab(dir, projectId, async () => page([{ ...issue, updated_at: '2026-01-03T12:00:00Z' }]))
  assert.equal(store.read(dir).tasks.find((t: any) => t.id === open.id).status, 'todo')
})

test('empty group epics, duplicate titles, renamed epics and issue parent changes survive repeated sync', async () => {
  const { dir, projectId } = setup()
  const epic = (id: number, title: string) => ({ id, iid: id, title, web_url: 'https://gitlab.example/groups/team/subgroup/-/epics/' + id })
  let catalog = [epic(1, 'Pilot'), epic(2, 'Pilot')]
  let parent: ReturnType<typeof epic> | null = catalog[0]
  let groupFailure = false
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/issues')) return page([{ ...issue, epic: parent }])
    if (url.pathname.endsWith('/merge_requests')) return page([])
    assert.equal(url.pathname, '/api/v4/groups/team%2Fsubgroup/epics')
    if (groupFailure) return new Response(null, { status: 503 })
    return url.searchParams.get('page') === '1' ? page(catalog.slice(0, 1), '2') : page(catalog.slice(1))
  }
  await syncGitlab(dir, projectId, fetcher)
  const p = store.read(dir).projects[0]
  assert.equal(p.phases.length, 2)
  const [first, second] = p.phases
  assert.notEqual(first, second)
  const imported = store.read(dir).tasks[0]
  assert.equal(imported.phase, first)
  assert.throws(() => store.apply(dir, 'updateTask', { id: imported.id, phase: second }), /parent epic/)
  assert.throws(() => store.apply(dir, 'updateProject', { id: projectId, addPhases: ['Fiction'] }), /GitLab epic/)
  store.apply(dir, 'addTask', { projectId, title: 'Local work', phase: second })
  store.apply(dir, 'updateProject', { id: projectId, phase: second })
  catalog = [epic(1, 'Pilot'), epic(2, 'Rollout')]
  parent = catalog[1]
  await syncGitlab(dir, projectId, fetcher)
  assert.deepEqual(store.read(dir).tasks.map((t: any) => t.phase), ['Rollout', 'Rollout'])
  assert.equal(store.read(dir).projects[0].phase, 'Rollout')
  groupFailure = true
  parent = null
  const result = await syncGitlab(dir, projectId, fetcher)
  assert.match(result.failed[0].message, /Group epics/)
  assert.deepEqual(store.read(dir).projects[0].phases, ['Pilot', 'Rollout'])
  assert.equal(store.read(dir).tasks.find((t: any) => t.id === imported.id).phase, '')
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

function twoRepos() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-gitlab-test-'))
  dirs.push(dir)
  const { result } = store.apply(dir, 'addProject', { name: 'Shop', gitlabUrl: 'https://gitlab.com/example/app' })
  store.apply(dir, 'updateProject', { id: result.id, patch: { repos: [{ gitlabUrl: 'https://gitlab.com/example/api' }] } })
  return { dir, projectId: result.id }
}

test('syncs issues from every linked GitLab project', async () => {
  const { dir, projectId } = twoRepos()
  const byRepo: typeof fetch = async (input) => {
    const url = new URL(String(input))
    return page([{ ...issue, id: url.pathname.includes('example%2Fapi') ? 2 : 1, iid: 1 }])
  }
  const summary = await syncGitlab(dir, projectId, byRepo)
  assert.deepEqual(summary, { added: 2, updated: 0, failed: [] })
  const urls = store.read(dir).tasks.map((t: any) => t.gitlab.url).sort()
  assert.deepEqual(urls, ['https://gitlab.com/example/api/-/issues/1', 'https://gitlab.com/example/app/-/issues/1'])
})

// Failing repositories answer 5xx: a 401/403/404 from the token host without a token would fall back
// to the real glab CLI, a live call with the developer's credentials.
test('one failing repository does not stop the others, and the project remembers which failed', async () => {
  const { dir, projectId } = twoRepos()
  const summary = await syncGitlab(dir, projectId, async (input) =>
    String(input).includes('example%2Fapi') ? new Response(null, { status: 500 }) : page([issue]))
  assert.equal(summary.added, 1)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].url, 'https://gitlab.com/example/api')
  const project = store.read(dir).projects[0]
  assert.ok(project.gitlabLastSyncedAt)
  assert.deepEqual(project.gitlabSyncFailed, [{ url: 'https://gitlab.com/example/api', message: 'GitLab returned HTTP 500 for gitlab.com.' }])
  await syncGitlab(dir, projectId, async () => page([issue]))
  assert.deepEqual(store.read(dir).projects[0].gitlabSyncFailed, [])
})

test('sync failures are normalized to a list of url and message', () => {
  const data = store.normalize({ projects: [
    { id: 'a' },
    { id: 'b', gitlabSyncFailed: 'broken' },
    { id: 'c', gitlabSyncFailed: [{ url: 'https://gitlab.com/example/api', message: 'down', extra: 1 }, { url: 3 }, null] }
  ] })
  assert.deepEqual(data.projects.map((p: any) => p.gitlabSyncFailed), [[], [], [{ url: 'https://gitlab.com/example/api', message: 'down' }]])
})

test('an invalid hand-edited repository URL fails only that repository', async () => {
  const { dir, projectId } = twoRepos()
  store.mutate(dir, (data: any) => { data.projects[0].repos[0].gitlabUrl = 'http://gitlab.com/example/api' })
  const summary = await syncGitlab(dir, projectId, async () => page([issue]))
  assert.equal(summary.added, 1)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].url, 'http://gitlab.com/example/api')
  assert.match(summary.failed[0].message, /HTTPS GitLab project URL/)
})

test('syncing throws when every repository fails, naming the repository when several are linked', async () => {
  const { dir, projectId } = twoRepos()
  await assert.rejects(syncGitlab(dir, projectId, async () => new Response(null, { status: 503 })),
    (error) => (error as Error).message.startsWith('https://gitlab.com/example/app: GitLab returned HTTP 503'))
  assert.equal(store.read(dir).projects[0].gitlabLastSyncedAt ?? null, null)
  const single = setup()
  await assert.rejects(syncGitlab(single.dir, single.projectId, async () => new Response(null, { status: 503 })),
    (error) => (error as Error).message === 'GitLab returned HTTP 503 for gitlab.example.')
})

const mr = (iid: number, extra: Record<string, unknown> = {}) => ({
  iid, title: 'Change ' + iid, state: 'opened', draft: false, web_url: `https://gitlab.com/example/app/-/merge_requests/${iid}`,
  source_branch: 'feature/thing', updated_at: '2026-02-01T10:00:00Z', ...extra
})

test('reads merge requests newest first with their source branch', async () => {
  const token = process.env.DASH_GITLAB_TOKEN
  const host = process.env.DASH_GITLAB_HOST
  const seen: { url: string; token: string | null }[] = []
  const fetcher: typeof fetch = async (input, options) => {
    seen.push({ url: String(input), token: new Headers(options?.headers).get('PRIVATE-TOKEN') })
    return Response.json([
      mr(9, { state: 'merged', source_branch: 'feature/a', updated_at: '2026-02-02T10:00:00Z' }),
      mr(8, { draft: true, source_branch: 'feature/b' }),
      mr(7, { source_branch: '' })
    ])
  }
  try {
    process.env.DASH_GITLAB_TOKEN = 'test-only'
    process.env.DASH_GITLAB_HOST = 'another.example'
    const rows = await fetchMergeRequests('https://gitlab.com/example/app', fetcher)
    assert.deepEqual(rows, [
      { iid: 9, title: 'Change 9', state: 'merged', draft: false, url: 'https://gitlab.com/example/app/-/merge_requests/9',
        sourceBranch: 'feature/a', updatedAt: Date.parse('2026-02-02T10:00:00Z'), repoUrl: 'https://gitlab.com/example/app' },
      { iid: 8, title: 'Change 8', state: 'opened', draft: true, url: 'https://gitlab.com/example/app/-/merge_requests/8',
        sourceBranch: 'feature/b', updatedAt: Date.parse('2026-02-01T10:00:00Z'), repoUrl: 'https://gitlab.com/example/app' }
    ])
    assert.equal(seen.length, 1)
    assert.ok(seen[0].url.includes('merge_requests?state=all') && seen[0].url.includes('per_page=100'), seen[0].url)
    assert.equal(seen[0].token, null)
    process.env.DASH_GITLAB_HOST = 'gitlab.com'
    await fetchMergeRequests('https://gitlab.com/example/app', fetcher)
    assert.equal(seen[1].token, 'test-only')
  } finally {
    if (token === undefined) delete process.env.DASH_GITLAB_TOKEN
    else process.env.DASH_GITLAB_TOKEN = token
    if (host === undefined) delete process.env.DASH_GITLAB_HOST
    else process.env.DASH_GITLAB_HOST = host
  }
})

test('a merge request web_url on another host is replaced', async () => {
  const rows = await fetchMergeRequests('https://gitlab.com/example/app',
    async () => Response.json([mr(7, { web_url: 'https://evil.example/x' })]))
  assert.equal(rows[0].url, 'https://gitlab.com/example/app/-/merge_requests/7')
})

test('sync keeps who closed an issue', async () => {
  const { dir, projectId } = setup()
  const closed = { ...issue, state: 'closed', closed_at: '2026-01-01T11:00:00Z', closed_by: { username: 'bob' } }
  await syncGitlab(dir, projectId, async (input) => /\/(epics|merge_requests)$/.test(new URL(String(input)).pathname) ? page([]) : page([closed]))
  assert.equal(store.read(dir).tasks[0].gitlab.closedBy, 'bob')
})

test('merge requests keep when and by whom they were merged', async () => {
  const rows = await fetchMergeRequests('https://gitlab.com/example/app', async () => Response.json([
    mr(9, { state: 'merged', merged_at: '2026-02-02T09:00:00Z', merged_by: { username: 'carol' } }),
    mr(8, { state: 'merged', merge_user: { username: 'dan' } })
  ]))
  assert.equal(rows[0].mergedAt, Date.parse('2026-02-02T09:00:00Z'))
  assert.equal(rows[0].mergedBy, 'carol')
  assert.equal(rows[1].mergedBy, 'dan')
  assert.ok(!('mergedAt' in rows[1]))
})

test('epics keep their GitLab state, and parent epics from other groups are looked up once', async () => {
  const { dir, projectId } = setup()
  const pilot = { id: 1, iid: 1, title: 'Pilot', web_url: 'https://gitlab.example/groups/team/subgroup/-/epics/1' }
  const issues = [
    { ...issue, epic: { id: 1, iid: 1, title: 'Pilot', url: '/groups/team/subgroup/-/epics/1', group_id: 50 } },
    { ...issue, id: 124, iid: 8, epic: { id: 9, iid: 4, title: 'Research', url: '/groups/team/-/epics/4', group_id: 40 } }
  ]
  let requested: string[] = []
  let lookupFails = false
  let groupFails = false
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    requested.push(url.pathname)
    if (url.pathname.endsWith('/issues')) return page(issues)
    if (url.pathname.endsWith('/merge_requests')) return page([])
    if (url.pathname === '/api/v4/groups/40/epics/4') {
      if (lookupFails) return new Response(null, { status: 503 })
      return Response.json({ id: 9, iid: 4, title: 'Research', state: 'opened', web_url: 'https://gitlab.example/groups/team/-/epics/4' })
    }
    assert.equal(url.pathname, '/api/v4/groups/team%2Fsubgroup/epics')
    if (groupFails) return new Response(null, { status: 503 })
    return page([{ ...pilot, state: 'closed' }])
  }
  const lookups = () => requested.filter((p) => /\/epics\/\d+$/.test(p))
  const epic = (title: string) => store.read(dir).projects[0].gitlabEpics.find((e: any) => e.title === title)

  assert.deepEqual((await syncGitlab(dir, projectId, fetcher)).failed, [])
  assert.equal(epic('Pilot').state, 'closed')
  assert.equal(epic('Research').state, 'opened')
  assert.deepEqual(lookups(), ['/api/v4/groups/40/epics/4'])

  lookupFails = true
  requested = []
  const result = await syncGitlab(dir, projectId, fetcher)
  assert.equal(result.failed.length, 1)
  assert.match(result.failed[0].message, /^Epic states: /)
  assert.equal(epic('Research').state, undefined)
  assert.equal(store.read(dir).tasks.length, 2)

  lookupFails = false
  groupFails = true
  requested = []
  await syncGitlab(dir, projectId, fetcher)
  assert.deepEqual(lookups(), ['/api/v4/groups/40/epics/4'])
  assert.equal(epic('Pilot').state, 'closed')
  assert.equal(epic('Research').state, 'opened')
})
