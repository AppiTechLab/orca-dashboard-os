import { test, assert } from 'orca/testing'
import { featureKey, joinFeatures } from '../lib/features.mjs'

const R1 = 'https://gitlab.com/example/one'
const R2 = 'https://gitlab.com/example/two'
const ws = (id: string, projectId: string | null, branch: string | null, lastActivityAt: number | null = 1, state: string | null = null) =>
  ({ id, name: id, projectId, branch, path: '/' + id, state, lastActivityAt })
const feat = (over: Record<string, unknown> = {}) => ({
  state: '🔧', name: 'Search', url: 'https://wiki.example/doc/search', branch: 'feat/search',
  issueUrl: null, issueLabel: null, done: false, ...over
})
const group = (...features: any[]) => [{ title: 'G', note: null, noteUrl: null, features }]
const snap = (workspaces: any[], sessions: any[] = [], projects?: any[]) => ({
  projects: projects ?? [{ id: 'repo:1', name: 'One', kind: 'git', path: '/1' }, { id: 'repo:2', name: 'Two', kind: 'git', path: '/2' }],
  workspaces, sessions, errors: []
})
const mr = (over: Record<string, unknown> = {}) => ({
  iid: 1, title: 't', state: 'opened', draft: false, url: R1 + '/-/merge_requests/1', sourceBranch: 'feat/search', updatedAt: 1, repoUrl: R1, ...over
})
const one = { id: 'p', orcaProjectId: 'repo:1', gitlabUrl: R1, repos: [], featureWorkspaces: {} }
const two = { ...one, repos: [{ orcaProjectId: 'repo:2', gitlabUrl: R2 }] }
const join = (o: any): any[] => joinFeatures({ project: one, groups: [], orca: snap([]), mergeRequests: [], tasks: [], ...o })
const rowOf = (o: any): any => join(o)[0].rows[0]

test('featureKey is the wiki url, else the lowercased trimmed name', () => {
  assert.equal(featureKey({ url: 'https://w/x', name: 'A' }), 'https://w/x')
  assert.equal(featureKey({ url: null, name: '  Dark Mode ' }), 'name:dark mode')
})

test('a saved workspace wins over the branch match and gives the row its real branch', () => {
  const key = featureKey(feat())
  const row = rowOf({
    project: { ...one, featureWorkspaces: { [key]: 'a' } },
    groups: group(feat({ branch: 'feat/ci' })),
    orca: snap([ws('a', 'repo:1', 'feat/ci-2'), ws('b', 'repo:1', 'feat/ci')]),
    mergeRequests: [mr({ sourceBranch: 'feat/ci-2', iid: 5 }), mr({ sourceBranch: 'feat/ci', iid: 6 })]
  })
  assert.equal(row.workspace.id, 'a')
  assert.equal(row.branch, 'feat/ci-2')
  assert.equal(row.mergeRequest.iid, 5)
})

test('a saved workspace that no longer exists is ignored', () => {
  const key = featureKey(feat())
  const row = rowOf({ project: { ...one, featureWorkspaces: { [key]: 'ws-gone' } }, groups: group(feat()), orca: snap([ws('b', 'repo:1', 'feat/search')]) })
  assert.equal(row.workspace.id, 'b')
})

test('a workspace of an unlinked Orca project is never used', () => {
  const key = featureKey(feat())
  const orca = snap([ws('x', 'repo:9', 'feat/search')])
  const groups = join({ project: { ...one, featureWorkspaces: { [key]: 'x' } }, groups: group(feat()), orca })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].rows[0].workspace, null)
})

test('the most recent workspace on the branch is chosen', () => {
  const row = rowOf({ groups: group(feat()), orca: snap([ws('old', 'repo:1', 'feat/search', 5), ws('new', 'repo:1', 'feat/search', 9)]) })
  assert.equal(row.workspace.id, 'new')
})

test('agent follows the workspace state', () => {
  const agentOf = (state: string | null) => rowOf({ groups: group(feat()), orca: snap([ws('a', 'repo:1', 'feat/search', 1, state)]) }).agent
  assert.equal(agentOf('working'), 'working')
  assert.equal(agentOf('permission'), 'needs-you')
  assert.equal(agentOf('done'), 'done')
  assert.equal(agentOf('idle'), null)
  assert.equal(agentOf(null), null)
})

test('session is the latest one of the workspace', () => {
  const row = rowOf({
    groups: group(feat()),
    orca: snap([ws('a', 'repo:1', 'feat/search')], [
      { sessionId: 's1', agent: 'claude', title: '', workspaceId: 'a', branch: null, updatedAt: 1, messageCount: 1, running: false },
      { sessionId: 's2', agent: 'codex', title: '', workspaceId: 'a', branch: null, updatedAt: 9, messageCount: 1, running: false },
      { sessionId: 's3', agent: 'codex', title: '', workspaceId: 'other', branch: null, updatedAt: 99, messageCount: 1, running: false }
    ])
  })
  assert.deepEqual(row.session, { sessionId: 's2', agent: 'codex' })
  assert.equal(row.canResume, true)
})

test('the same branch in two repositories takes the latest workspace and that repository\'s merge request', () => {
  const row = rowOf({
    project: two, groups: group(feat({ branch: 'feat/x' })),
    orca: snap([ws('ws1', 'repo:1', 'feat/x', 10), ws('ws2', 'repo:2', 'feat/x', 20)]),
    mergeRequests: [
      mr({ iid: 1, sourceBranch: 'feat/x', repoUrl: R1, updatedAt: 50 }),
      mr({ iid: 2, sourceBranch: 'feat/x', repoUrl: R2, updatedAt: 40 })
    ]
  })
  assert.equal(row.workspace.id, 'ws2')
  assert.equal(row.mergeRequest.iid, 2)
})

test('merge request match ignores a trailing slash and host case, and the newest wins', () => {
  const row = rowOf({
    groups: group(feat()), orca: snap([ws('a', 'repo:1', 'feat/search')]),
    mergeRequests: [mr({ iid: 1, repoUrl: 'https://GitLab.com/example/one/', updatedAt: 9 }), mr({ iid: 2, updatedAt: 5 }), mr({ iid: 3, sourceBranch: 'other', updatedAt: 99 })]
  })
  assert.equal(row.mergeRequest.iid, 1)
})

test('without a workspace any linked repository\'s merge request counts, other repositories do not', () => {
  const p = { ...one, orcaProjectId: null }
  const row = rowOf({ project: p, groups: group(feat()), mergeRequests: [mr({ iid: 1, repoUrl: 'https://gitlab.com/example/else' }), mr({ iid: 2 })] })
  assert.equal(row.mergeRequest.iid, 2)
})

test('a project with no Orca project still gets merge request and issue', () => {
  const p = { id: 'p', orcaProjectId: null, gitlabUrl: R1, repos: [], featureWorkspaces: {} }
  const row = rowOf({
    project: p, groups: group(feat({ issueUrl: R1 + '/-/work_items/4', issueLabel: '#4' })),
    mergeRequests: [mr()], tasks: [{ status: 'done', gitlab: { url: R1 + '/-/issues/4', state: 'closed' } }]
  })
  assert.equal(row.workspace, null)
  assert.deepEqual(row.startIn, [])
  assert.equal(row.canStart, false)
  assert.equal(row.mergeRequest.iid, 1)
  assert.deepEqual(row.issue, { label: '#4', url: R1 + '/-/work_items/4', state: 'closed' })
})

test('issue state comes from the synced task naming the same repository and number', () => {
  const issueOf = (tasks: any[]) => rowOf({ groups: group(feat({ issueUrl: R1 + '/-/work_items/4', issueLabel: '#4' })), tasks }).issue.state
  assert.equal(issueOf([{ status: 'todo', gitlab: { url: 'https://GitLab.com/example/one/-/issues/4', state: 'opened' } }]), 'open')
  assert.equal(issueOf([{ status: 'done', gitlab: { url: R1 + '/-/issues/4', state: 'closed' } }]), 'closed')
  assert.equal(issueOf([{ status: 'done', gitlab: { url: R1 + '/-/issues/5', state: 'closed' } }]), null)
  assert.equal(issueOf([{ status: 'done', gitlab: { url: R2 + '/-/issues/4', state: 'closed' } }]), null)
  assert.equal(issueOf([{ status: 'done', gitlab: { url: R1 + '//-/issues/4', state: 'closed' } }]), 'closed')
  // The state is GitLab's, not the dashboard task's: marking the task done by hand does not close the issue.
  assert.equal(issueOf([{ status: 'done', gitlab: { url: R1 + '/-/issues/4', state: 'opened' } }]), 'open')
  assert.equal(issueOf([{ status: 'todo', gitlab: { url: R1 + '/-/issues/4', state: 'closed' } }]), 'closed')
  assert.equal(issueOf([]), null)
  assert.equal(rowOf({ groups: group(feat()) }).issue, null)
})

test('wikiBehind flags an idea with work and an unrecorded merge', () => {
  const orca = snap([ws('a', 'repo:1', 'feat/search')])
  assert.equal(rowOf({ groups: group(feat({ state: '💡' })), orca }).wikiBehind, 'The wiki says idea, but work has started.')
  assert.equal(rowOf({ groups: group(feat({ state: '💡' })) }).wikiBehind, null)
  assert.equal(rowOf({ groups: group(feat({ state: '💡' })), orca, mergeRequests: [mr({ state: 'merged' })] }).wikiBehind, 'The wiki has not recorded the merge.')
  assert.equal(rowOf({ groups: group(feat({ state: '🔧' })), mergeRequests: [mr({ state: 'merged' })], orca }).wikiBehind, 'The wiki has not recorded the merge.')
  assert.equal(rowOf({ groups: group(feat({ state: '🔀' })), mergeRequests: [mr({ state: 'merged' })], orca }).wikiBehind, null)
})

test('canStart and canResume follow the rules', () => {
  const orca = (state: string | null) => snap([ws('a', 'repo:1', 'feat/search', 1, state)], [{ sessionId: 's', agent: 'claude', title: '', workspaceId: 'a', branch: null, updatedAt: 1, messageCount: 1, running: false }])
  const r = (o: any) => rowOf({ groups: group(feat(o.feature ?? {})), orca: o.orca ?? snap([]), mergeRequests: o.mrs ?? [] })
  assert.equal(r({}).canStart, true)
  assert.equal(r({ feature: { done: true } }).canStart, false)
  assert.equal(r({ feature: { state: '🚀' } }).canStart, false)
  assert.equal(r({ mrs: [mr({ state: 'merged' })] }).canStart, false)
  assert.equal(r({ orca: orca('working') }).canStart, false)
  assert.equal(r({ orca: orca('permission') }).canStart, false)
  assert.equal(r({ orca: orca('permission') }).canResume, false)
  assert.equal(r({ orca: orca('done') }).canStart, true)
  assert.equal(r({ orca: orca('done') }).canResume, true)
  assert.equal(r({}).canResume, false)
})

test('startIn lists the linked Orca projects that exist, and suggested prefers the merge request\'s repository', () => {
  const orca = snap([], [], [{ id: 'repo:1', name: 'One', kind: 'git', path: '/1' }, { id: 'repo:2', name: 'Two', kind: 'git', path: '/2' }])
  const base = { project: two, groups: group(feat()), orca }
  let row = rowOf(base)
  assert.deepEqual(row.startIn, [{ orcaProjectId: 'repo:1', name: 'One' }, { orcaProjectId: 'repo:2', name: 'Two' }])
  assert.equal(row.suggested, 'repo:1')
  row = rowOf({ ...base, mergeRequests: [mr({ repoUrl: R2 })] })
  assert.equal(row.suggested, 'repo:2')
  row = rowOf({ ...base, groups: group(feat({ issueUrl: R2 + '/-/work_items/3', issueLabel: '#3' })) })
  assert.equal(row.suggested, 'repo:2')
  row = rowOf({ ...base, orca: snap([], [], [{ id: 'repo:2', name: 'Two', kind: 'git', path: '/2' }]) })
  assert.deepEqual(row.startIn, [{ orcaProjectId: 'repo:2', name: 'Two' }])
  assert.equal(rowOf({ project: { ...one, orcaProjectId: null }, groups: group(feat()) }).suggested, null)
  const withWs = rowOf({ ...base, orca: snap([ws('a', 'repo:1', 'feat/search')]) })
  assert.deepEqual(withWs.startIn, [])
  assert.equal(withWs.suggested, null)
})

test('repo is named only when several Orca projects are linked', () => {
  const orca = snap([ws('a', 'repo:1', 'feat/search')])
  assert.equal(rowOf({ project: two, groups: group(feat()), orca }).repo, 'One')
  assert.equal(rowOf({ project: one, groups: group(feat()), orca }).repo, null)
})

test('two features naming one branch do not share a workspace', () => {
  const groups = group(feat({ name: 'A', url: 'u/a' }), feat({ name: 'B', url: 'u/b' }))
  const rows = join({ groups, orca: snap([ws('a', 'repo:1', 'feat/search')]) })[0].rows
  assert.equal(rows[0].workspace.id, 'a')
  assert.equal(rows[1].workspace, null)
})

test('unlisted workspaces form a last group, most recent first, omitted when empty', () => {
  const orca = snap([ws('a', 'repo:1', 'feat/search', 1), ws('old', 'repo:1', 'x', 2), ws('new', 'repo:1', 'y', 8), ws('foreign', 'repo:9', 'z', 99)])
  const groups = join({ groups: group(feat()), orca })
  assert.equal(groups.length, 2)
  const last = groups[1]
  assert.equal(last.title, 'Workspaces not on the Features page')
  assert.deepEqual(last.rows.map((r: any) => r.key), ['ws:new', 'ws:old'])
  assert.equal(last.rows[0].kind, 'workspace')
  assert.equal(last.rows[0].name, '')
  assert.equal(last.rows[0].canStart, false)
  assert.equal(join({ groups: group(feat()), orca: snap([ws('a', 'repo:1', 'feat/search')]) }).length, 1)
})

test('with no feature groups every linked workspace is listed', () => {
  const groups = join({ groups: [], orca: snap([ws('a', 'repo:1', 'p', 1), ws('b', 'repo:1', 'q', 2), ws('c', 'repo:9', 'r', 3)]) })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].title, 'Workspaces not on the Features page')
  assert.deepEqual(groups[0].rows.map((r: any) => r.workspace.id), ['b', 'a'])
  assert.ok(groups[0].rows.every((r: any) => r.canStart === false))
})

test('group order and done rows are kept as the wiki gives them', () => {
  const g = [{ title: 'X', note: 'n', noteUrl: 'u', features: [feat({ name: 'Z', url: null, branch: null }), feat({ name: 'A', url: null, branch: null, done: true })] }]
  const out = join({ groups: g })
  assert.deepEqual(out[0].rows.map((r: any) => r.name), ['Z', 'A'])
  assert.equal(out[0].note, 'n')
  assert.equal(out[0].rows[0].key, 'name:z')
  assert.equal(out[0].rows[0].workspace, null)
})

test('a feature with no branch and no saved workspace has no workspace and no merge request', () => {
  const row = rowOf({
    groups: group(feat({ branch: null })),
    orca: snap([ws('a', 'repo:1', null)]),
    mergeRequests: [mr({ sourceBranch: null }), mr({ sourceBranch: '' })]
  })
  assert.equal(row.workspace, null)
  assert.equal(row.mergeRequest, null)
})

test('two features saved to one workspace: only the first gets it', () => {
  const a = feat({ name: 'A', url: 'u/a', branch: null })
  const b = feat({ name: 'B', url: 'u/b', branch: null })
  const rows = join({
    project: { ...one, featureWorkspaces: { 'u/a': 'w', 'u/b': 'w' } },
    groups: group(a, b),
    orca: snap([ws('w', 'repo:1', 'x')])
  })[0].rows
  assert.equal(rows[0].workspace.id, 'w')
  assert.equal(rows[1].workspace, null)
})
