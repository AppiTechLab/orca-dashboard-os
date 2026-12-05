import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test, afterEach } from 'orca/testing'
import { loadFeatures, parseFeatures } from '../lib/outline.mjs'
import { featuresPageFor } from '../lib/wiki.mjs'

const dirs: string[] = []
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-outline-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

const fixture = fs.readFileSync(new URL('./fixtures/features-page.md', import.meta.url), 'utf8')

test('parses groups, rows and links from a Features page', () => {
  const groups = parseFeatures(fixture)
  assert.deepEqual(groups.map((g) => g.title), ['demo-app 0.1 · due 2027-01-15', 'Not planned yet'])
  const [planned, later] = groups
  assert.equal(planned.note, 'Milestone 0.1 — First playable room.')
  assert.equal(planned.noteUrl, 'https://gitlab.com/example/demo-app/-/milestones/1')
  assert.deepEqual(planned.features[0], {
    state: '🔀', name: 'Room placement', url: 'https://wiki.appitech.hevs.ch/doc/room-placement-AbCdE12345',
    branch: 'claude/x', issueUrl: 'https://gitlab.com/example/demo-app/-/work_items/1', issueLabel: '#1', done: false
  })
  assert.equal(planned.features[1].url, 'https://wiki.appitech.hevs.ch/doc/score-logging-BBBBBBBBBB')
  assert.equal(planned.features.at(-1)!.name, 'Splash screen')
  assert.equal(planned.features.at(-1)!.done, true)
  assert.equal(planned.features.at(-1)!.state, '🚀')
  assert.deepEqual(later.features.map((f) => [f.state, f.name, f.url, f.branch]), [
    ['💡', 'CI pipeline', null, 'feat/ci'],
    ['💡', 'Hand tracking', null, null]
  ])
  const all = groups.flatMap((g) => g.features.map((f) => f.name))
  assert.ok(!all.includes('Not a row') && !all.some((n) => /headset/.test(n)))
})

const featureOf = (line: string) => parseFeatures(`## G\n\n${line}\n`)[0].features[0]

test('a feature line gives its branch', () => {
  const feature = featureOf('- [ ] 🔧 [**Room placement**](/doc/room-placement-aaaaaaaaaa) — branch `claude/room-placement`, tested on device #PM/feature')
  assert.equal(feature.branch, 'claude/room-placement')
  const [planned, later] = parseFeatures(fixture)
  assert.deepEqual(planned.features.map((f) => f.branch), ['claude/x', 'feat/score', null])
  assert.deepEqual(later.features.map((f) => f.branch), ['feat/ci', null])
})

test('the branch is the code span after the word branch, not any code span', () => {
  assert.equal(featureOf('- [ ] 🔧 **Room** — uses `RoomKit`, branch `feat/x` #PM/feature').branch, 'feat/x')
  assert.equal(featureOf('- [ ] 🔧 **Room** — uses `RoomKit` only #PM/feature').branch, null)
  assert.equal(featureOf('- [ ] 🔧 **Room** #PM/feature').branch, null)
})

test('a page without feature lines parses to no groups', () => {
  assert.deepEqual(parseFeatures('## Notes\n\n- [ ] just a todo\n'), [])
  assert.deepEqual(parseFeatures(''), [])
})

const page = 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm'
const project = { id: 'proj_demo', name: 'Demo', featuresPage: page }
const env = { DASH_OUTLINE_TOKEN: 'secret-test-token' }
function fakeWiki(status = 200) {
  const calls: { url: string; init: any }[] = []
  const fetcher = (async (url: string, init: any) => {
    calls.push({ url: String(url), init })
    return status === 200
      ? Response.json({ data: { title: 'Features', text: fixture, updatedAt: '2026-12-01T10:00:00Z' } })
      : new Response('{}', { status })
  }) as unknown as typeof fetch
  return { calls, fetcher }
}

test('featuresPageFor prefers the explicit link, then a pinned features- page', () => {
  const pinned = 'https://wiki.appitech.hevs.ch/doc/features-ZZZZZZZZZZ'
  assert.equal(featuresPageFor({ featuresPage: page, wikiPages: [pinned] }), page)
  assert.equal(featuresPageFor({ wikiPages: ['https://wiki.appitech.hevs.ch/doc/other-1234567890', pinned] }), pinned)
  assert.equal(featuresPageFor({ wikiPages: ['https://wiki.appitech.hevs.ch/doc/other-1234567890'] }), null)
  assert.equal(featuresPageFor({}), null)
})

test('loadFeatures fetches with the token, caches, and never sends the token elsewhere', async () => {
  const dir = temp()
  const { calls, fetcher } = fakeWiki()
  const result = await loadFeatures(dir, project, { fetcher, env, now: () => 1000 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://wiki.appitech.hevs.ch/api/documents.info')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-test-token')
  assert.deepEqual(JSON.parse(calls[0].init.body), { id: 'ER1YNUgpcm' })
  assert.deepEqual(result, { page, title: 'Features', groups: parseFeatures(fixture), fetchedAt: 1000, stale: false, error: null, needsToken: false })
  const cache = fs.readFileSync(path.join(dir, 'wiki-cache.json'), 'utf8')
  assert.ok(!cache.includes('secret-test-token'))
  assert.ok(!JSON.stringify(result).includes('secret-test-token'))
})

test('loadFeatures serves the stale copy with a token message on 401', async () => {
  const dir = temp()
  await loadFeatures(dir, project, { fetcher: fakeWiki().fetcher, env, now: () => 1000 })
  const result = await loadFeatures(dir, project, { fetcher: fakeWiki(401).fetcher, env, now: () => 2000 })
  assert.equal(result.stale, true)
  assert.equal(result.fetchedAt, 1000)
  assert.deepEqual(result.groups, parseFeatures(fixture))
  assert.match(result.error!, /refused the token: check DASH_OUTLINE_TOKEN/)
  const missing = await loadFeatures(temp(), project, { fetcher: fakeWiki(404).fetcher, env })
  assert.deepEqual([missing.stale, missing.groups], [false, []])
  assert.match(missing.error!, /not found/)
  const relinked = await loadFeatures(dir, { ...project, featuresPage: 'https://wiki.appitech.hevs.ch/doc/features-OTHER12345' }, { fetcher: fakeWiki(500).fetcher, env })
  assert.deepEqual([relinked.stale, relinked.groups], [false, []], 'a cached copy of a different page is never shown')
})

test('loadFeatures without a token or page does not fetch', async () => {
  const { calls, fetcher } = fakeWiki()
  const noToken = await loadFeatures(temp(), project, { fetcher, env: {} })
  assert.equal(noToken.needsToken, true)
  assert.match(noToken.error!, /DASH_OUTLINE_TOKEN/)
  const noPage = await loadFeatures(temp(), { id: 'p', name: 'P' }, { fetcher, env })
  assert.deepEqual(noPage, { page: null, title: null, groups: [], fetchedAt: null, stale: false, error: null, needsToken: false })
  assert.equal(calls.length, 0)
})

test('a fresh fetch is returned even when the cache cannot be written', async () => {
  const dir = temp()
  fs.mkdirSync(path.join(dir, 'wiki-cache.json'))
  const result = await loadFeatures(dir, project, { fetcher: fakeWiki().fetcher, env, now: () => 1000 })
  assert.deepEqual([result.stale, result.error, result.groups.length], [false, null, 2])
})

test('a cached copy without branch reads as null', async () => {
  const dir = temp()
  const feature = { state: '🔧', name: 'A', url: null, issueUrl: null, issueLabel: null, done: false }
  fs.writeFileSync(path.join(dir, 'wiki-cache.json'), JSON.stringify({ proj_demo: { page, title: 'T', fetchedAt: 1, groups: [
    { title: 'G', features: [feature, { ...feature, name: 'B', branch: 7 }, { ...feature, name: 'C', branch: 'feat/c' }] }
  ] } }))
  const result = await loadFeatures(dir, project, { fetcher: fakeWiki().fetcher, env: {} })
  assert.deepEqual(result.groups[0].features.map((f) => f.branch), [null, null, 'feat/c'])
})

test('a corrupted cache is cleaned before it is shown', async () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'wiki-cache.json'), JSON.stringify({ proj_demo: { page, title: 7, fetchedAt: 'x', groups: [
    { title: 'Bad', features: 'nope' },
    { title: 'Ok', note: 3, features: [{ state: '<img src=x onerror=alert(1)>', name: 5, url: 'javascript:alert(1)', description: null, issueUrl: 'http://x', done: 'yes' }] },
    'junk'
  ] } }))
  const result = await loadFeatures(dir, project, { fetcher: fakeWiki(401).fetcher, env })
  assert.equal(result.stale, true)
  assert.deepEqual(result.groups, [{ title: 'Ok', note: null, noteUrl: null, features: [{ state: null, name: '5', url: null, branch: null, issueUrl: null, issueLabel: null, done: true }] }])
  assert.deepEqual([result.title, result.fetchedAt], [null, null])
})

test('features no longer carry a description, and an old cache entry with one still loads', async () => {
  const parsed = parseFeatures(fixture).flatMap((g) => g.features)
  assert.ok(parsed.length > 0)
  assert.ok(parsed.every((f) => !('description' in f)))
  const dir = temp()
  const old = { state: '🔧', name: 'Old row', url: null, description: 'text the wiki had', branch: 'feat/old', issueUrl: null, issueLabel: null, done: false }
  fs.writeFileSync(path.join(dir, 'wiki-cache.json'), JSON.stringify({ proj_demo: { page, title: 'Features', fetchedAt: 5, groups: [{ title: 'G', note: null, noteUrl: null, features: [old] }] } }))
  const result = await loadFeatures(dir, project, { fetcher: fakeWiki().fetcher, env: {} })
  assert.equal(result.stale, true)
  assert.deepEqual(result.groups, [{ title: 'G', note: null, noteUrl: null, features: [{ state: '🔧', name: 'Old row', url: null, branch: 'feat/old', issueUrl: null, issueLabel: null, done: false }] }])
  const fresh = temp()
  await loadFeatures(fresh, project, { fetcher: fakeWiki().fetcher, env, now: () => 1 })
  assert.ok(!fs.readFileSync(path.join(fresh, 'wiki-cache.json'), 'utf8').includes('"description"'))
})
