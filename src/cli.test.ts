import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assert, test, afterEach } from 'orca/testing'
import * as store from '../lib/store.mjs'

const dirs: string[] = []
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-cli-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const cli = fileURLToPath(new URL('../bin/dash.mjs', import.meta.url))
function run(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, DASH_DIR: dir, DASH_BY: 'bot:test' } })
}
const json = (dir: string, ...args: string[]) => { const r = run(dir, ...args, '--json'); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout) }

test('CLI booleans before positionals, -- separator and identity round-trip', () => {
  const dir = temp()
  const t = json(dir, 'task', '--focus', 'Keep this title')
  assert.equal(t.title, 'Keep this title')
  assert.equal(t.focus, true)
  assert.equal(t.by, 'bot:test')
  const idea = JSON.parse(run(dir, 'idea', '--json', '--', '--this is text').stdout)
  assert.equal(idea.text, '--this is text')
  assert.equal(json(dir, 'done', t.id).status, 'done')
  assert.equal(json(dir, 'start', t.id).doneAt, null)
})

test('legacy phases and repeatable CLI phase additions survive reload and current-phase changes', () => {
  const dir = temp()
  fs.writeFileSync(store.dataPath(dir), JSON.stringify({ projects: [{ id: 'p1', name: 'Portal', phase: 'Discovery' }] }))
  assert.deepEqual(json(dir, 'list', 'projects')[0].phases, ['Discovery'])
  const p = json(dir, 'update-project', 'Portal', '--add-phase', 'Build', '--add-phase', 'User testing')
  assert.deepEqual(p.phases, ['Discovery', 'Build', 'User testing'])
  assert.equal(p.phase, 'Discovery')
  assert.equal(json(dir, 'update-project', p.id, '--phase', 'Build', '--add-phase', 'Build').phase, 'Build')
  assert.deepEqual(json(dir, 'brief').projects[0].phases, p.phases)
  assert.throws(() => store.apply(dir, 'updateProject', { id: p.id, patch: { phases: ['Build', 'Build'] } }), /different name/)
  assert.deepEqual(store.read(dir).projects[0].phases, p.phases)
  const cleared = store.apply(dir, 'updateProject', { id: p.id, patch: { phases: [] } }).result
  assert.equal(cleared.phase, '')
  assert.deepEqual(cleared.phases, [])
})

test('CLI list and brief resolve project IDs, prefixes, space names and all', () => {
  const dir = temp()
  const p = json(dir, 'project', 'Client portal', '--space', 'Day work')
  const t = json(dir, 'task', 'Ship', '--project', p.id)
  json(dir, 'task', 'Other', '--space', 'home')
  assert.deepEqual(json(dir, 'list', 'tasks', '--project', p.id).map((x: any) => x.id), [t.id])
  assert.equal(json(dir, 'list', 'tasks', '--project', 'Client').length, 1)
  assert.equal(json(dir, 'list', 'projects', '--project', p.id).length, 1)
  assert.equal(json(dir, 'list', 'tasks', '--space', 'all').length, 2)
  assert.equal(json(dir, 'brief', '--space', 'Day work').outstanding.length, 1)
})

test('CLI task phases are scoped to the project, filterable, and cleared on a move', () => {
  const dir = temp()
  const p = json(dir, 'project', 'One', '--phase', 'Plan', '--add-phase', 'Build')
  const q = json(dir, 'project', 'Two', '--phase', 'Build')
  const t = json(dir, 'task', 'Draft', '--project', p.id, '--phase', 'Plan')
  assert.equal(t.phase, 'Plan')
  assert.equal(json(dir, 'update-task', t.id, '--phase', 'Build').phase, 'Build')
  assert.equal(json(dir, 'list', 'tasks', '--phase', 'Build').length, 1)
  assert.equal(run(dir, 'update-task', t.id, '--project', q.id, '--phase', 'Plan').status, 1)
  assert.equal(store.read(dir).tasks[0].projectId, p.id)
  assert.equal(json(dir, 'update-task', t.id, '--project', q.id).phase, '')
})

test('CLI rejects missing option values, unknown options, missing IDs and ambiguous projects', () => {
  const dir = temp()
  json(dir, 'project', 'Alpha one')
  json(dir, 'project', 'Alpha two')
  for (const args of [['task', 'x', '--by'], ['task', 'x', '--oops'], ['done'], ['task', 'x', '--project', 'Al'], ['list', 'tasks', '--project', 'absent']]) {
    const r = run(dir, ...args)
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stderr, /requires a value|Unknown option|required|Ambiguous|No project/)
  }
  assert.equal(store.read(dir).tasks.length, 0)
})

test('CLI works when invoked via an external symlink and preserves shell metacharacters', () => {
  const dir = temp()
  const link = path.join(temp(), 'dash')
  fs.symlinkSync(cli, link)
  const text = 'A "quote", $(not-a-command), `literal`, <b> and newline\nnext'
  const r = spawnSync(process.execPath, [link, 'task', text, '--json'], { encoding: 'utf8', env: { ...process.env, DASH_DIR: dir } })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).title, text)
})

test('CLI links and clears a project Features page', () => {
  const dir = temp()
  json(dir, 'project', 'Portal')
  const page = 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm'
  assert.equal(json(dir, 'update-project', 'Portal', '--features', page).featuresPage, page)
  assert.equal(json(dir, 'update-project', 'Portal', '--features', '').featuresPage, null)
  assert.match(run(dir, 'update-project', 'Portal', '--features', 'https://example.org/doc/x').stderr, /document/)
})

test('CLI links repositories and meeting notes', () => {
  const dir = temp()
  json(dir, 'project', 'Portal')
  const added = json(dir, 'update-project', 'Portal', '--add-repo', 'repo:2,https://gitlab.com/example/api')
  assert.deepEqual(added.repos, [{ orcaProjectId: 'repo:2', gitlabUrl: 'https://gitlab.com/example/api' }])
  assert.deepEqual(json(dir, 'update-project', 'Portal', '--remove-repo', 'repo:2').repos, [])
  json(dir, 'update-project', 'Portal', '--add-repo', 'https://gitlab.com/example/web')
  assert.deepEqual(json(dir, 'update-project', 'Portal', '--remove-repo', 'https://gitlab.com/example/web').repos, [])
  // Any part with :// is the GitLab URL, so a plain-HTTP one is refused instead of stored as an Orca project id.
  const insecure = run(dir, 'update-project', 'Portal', '--add-repo', 'repo:3,http://gitlab.com/example/api')
  assert.equal(insecure.status, 1, insecure.stdout)
  assert.match(insecure.stderr, /HTTPS GitLab project URL/)
  assert.deepEqual(store.read(dir).projects[0].repos, [])
  const page = 'https://wiki.appitech.hevs.ch/doc/meetings-ER1YNUgpcm'
  assert.equal(json(dir, 'update-project', 'Portal', '--notes', page).meetingNotes, page)
  assert.equal(json(dir, 'update-project', 'Portal', '--notes', '').meetingNotes, null)
})

test('CLI exports a project list and imports it into another dashboard once', () => {
  const mine = temp()
  const theirs = temp()
  json(mine, 'project', 'A', '--gitlab', 'https://gitlab.com/g/a')
  json(mine, 'project', 'Local', '--phase', 'Plan', '--space', 'home')
  json(mine, 'task', 'My own task', '--project', 'Local')
  const exported = run(mine, 'export-projects')
  assert.equal(exported.status, 0, exported.stderr)
  const file = path.join(temp(), 'lab-projects.json')
  fs.writeFileSync(file, exported.stdout)
  // No orca and no git on PATH: projects still go in, unlinked, and the report says why.
  const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'))
  const importInto = (file: string) => spawnSync(process.execPath, [cli, 'import-projects', file], {
    encoding: 'utf8', env: { ...env, PATH: temp(), DASH_DIR: theirs, DASH_BY: 'bot:test' }
  })
  const first = importInto(file)
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /2 added/)
  assert.match(first.stdout, /Orca could not be reached/)
  assert.match(first.stdout, /Fetch their GitLab issues and epics \(A\):\n  dash sync-gitlab --project proj_[0-9a-f]+\n/)
  assert.equal(first.stdout.match(/dash sync-gitlab/g)?.length, 1)
  assert.deepEqual(json(theirs, 'list', 'projects').map((p: any) => p.name), ['A', 'Local'])
  assert.deepEqual(json(theirs, 'list', 'tasks'), [])
  const again = importInto(file)
  assert.match(again.stdout, /0 added/)
  assert.match(again.stdout, /Skipped: A \(already on your dashboard\), Local \(already on your dashboard\)/)
  const wrong = importInto(store.dataPath(mine))
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /not a Dashboard OS project export/)
  assert.equal(json(theirs, 'list', 'projects').length, 2)
})

test('CLI imports files saved by PowerShell and survives entries that are not projects', () => {
  const mine = temp()
  json(mine, 'project', 'A', '--gitlab', 'https://gitlab.com/g/a')
  const file = JSON.parse(run(mine, 'export-projects').stdout)
  file.projects.push({ name: 5 }, null)
  const text = JSON.stringify(file, null, 2)
  const folder = temp()
  const withBom = path.join(folder, 'bom.json')
  fs.writeFileSync(withBom, '\uFEFF' + text, 'utf8')
  const utf16 = path.join(folder, 'utf16.json')
  fs.writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
  for (const source of [withBom, utf16]) {
    const theirs = temp()
    const r = run(theirs, 'import-projects', source)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /1 added/)
    assert.match(r.stdout, /Skipped: \(no name\)/)
    assert.deepEqual(json(theirs, 'list', 'projects').map((p: any) => p.name), ['A'])
  }
})
