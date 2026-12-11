import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import * as store from '../lib/store.mjs'
import { exportProjects, readOrcaRemotes, readProjectExport } from '../lib/project-share.mjs'
import { remoteKey } from '../lib/repos.mjs'

test('remote keys match HTTPS links and SSH remotes of the same GitLab project', () => {
  const key = 'gitlab.com/appitech/internal/heds/careconverse'
  for (const url of [
    'https://gitlab.com/appitech/internal/heds/careconverse',
    'https://gitlab.com/Appitech/internal/heds/careconverse.git',
    'https://oauth2@gitlab.com/appitech/internal/heds/careconverse/',
    'git@gitlab.com:appitech/internal/heds/careconverse.git',
    'ssh://git@gitlab.com:22/appitech/internal/heds/careconverse.git'
  ]) assert.equal(remoteKey(url), key, url)
  for (const bad of ['', 'D:/Projects/careconverse', 'file:///tmp/x.git', 'https://gitlab.com/', 42 as any]) {
    assert.equal(remoteKey(bad), null, String(bad))
  }
})

const shareDirs: string[] = []
afterEach(() => { for (const dir of shareDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
function sharedDashboard() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-share-'))
  shareDirs.push(dir)
  const lab = store.apply(dir, 'addProject', {
    name: 'Lab app', space: 'work', goal: 'Ship it', next: 'secret next step',
    orcaProjectId: 'o1', gitlabUrl: 'https://gitlab.com/g/a', gitlabAutoSync: true,
    repos: [{ orcaProjectId: 'o2', gitlabUrl: 'https://gitlab.com/g/a-api' }],
    featuresPage: 'https://wiki.appitech.hevs.ch/doc/features-abc123',
    wikiPages: ['https://wiki.appitech.hevs.ch/doc/lab-app-def456']
  }).result
  store.apply(dir, 'addTask', { title: 'Private task title', project: lab.id })
  store.apply(dir, 'addProject', { name: 'Local', space: 'home', phases: ['Plan', 'Build'], phase: 'Build', orcaProjectId: 'o3' })
  return store.read(dir)
}

test('exports only what can be shared', () => {
  const data = sharedDashboard()
  const file = exportProjects(data, [])
  assert.equal(file.kind, 'dashboard-os-projects')
  assert.equal(file.version, 1)
  const [lab, local] = file.projects
  assert.deepEqual(lab, {
    name: 'Lab app', space: 'Day work', status: 'active', goal: 'Ship it',
    gitlabUrl: 'https://gitlab.com/g/a', gitlabAutoSync: true, repos: ['https://gitlab.com/g/a-api'],
    featuresPage: 'https://wiki.appitech.hevs.ch/doc/features-abc123',
    wikiPages: ['https://wiki.appitech.hevs.ch/doc/lab-app-def456'], meetingNotes: null, phases: [], phase: ''
  })
  assert.equal(local.space, 'Home & side')
  assert.deepEqual(local.phases, ['Plan', 'Build'])
  assert.equal(local.phase, 'Build')
  const text = JSON.stringify(file)
  for (const secret of ['orcaProjectId', 'o1', 'secret next step', 'Private task title']) assert.equal(text.includes(secret), false, secret)
  assert.deepEqual(exportProjects(data, ['local']).projects.map((p) => p.name), ['Local'])
  assert.throws(() => exportProjects(data, ['nope']), /No project matches/)
})

test('reading an export refuses other files', () => {
  const data = sharedDashboard()
  const file = exportProjects(data, [])
  assert.deepEqual(readProjectExport(JSON.stringify(file)), file.projects)
  for (const bad of ['{', JSON.stringify(data), '{"kind":"dashboard-os-projects","version":1}']) {
    assert.throws(() => readProjectExport(bad), /not a Dashboard OS project export/)
  }
  assert.throws(() => readProjectExport(JSON.stringify({ ...file, version: 2 })), /newer Dashboard OS/)
})

test('Orca repos are found by their git remotes', () => {
  const calls: string[] = []
  const remote = 'origin\tgit@gitlab.com:g/a.git (fetch)\norigin\tgit@gitlab.com:g/a.git (push)\n'
  const exec = (file: string, args: string[]) => {
    calls.push([file, ...args].join(' '))
    if (file === 'orca') {
      return JSON.stringify({ ok: true, result: { repos: [
        { id: 'o1', kind: 'git', path: 'A' }, { id: 'o2', kind: 'folder', path: 'B' },
        { id: 'o3', kind: 'git', path: 'C' }, { id: 'o4', kind: 'git', path: 'D' }
      ] } })
    }
    if (args[1] === 'C') throw new Error('not a git repository')
    return remote
  }
  assert.deepEqual(readOrcaRemotes(exec), { links: { 'gitlab.com/g/a': 'o1' }, error: null })
  assert.equal(calls.some((c) => c.includes(' B ')), false)
  const down = readOrcaRemotes(() => { throw new Error('spawn orca ENOENT') })
  assert.deepEqual(down.links, {})
  assert.match(down.error ?? '', /Orca could not be reached/)
})
