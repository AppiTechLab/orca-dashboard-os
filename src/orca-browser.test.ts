import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { cliEnv, openWikiInOrca, orcaCli, wikiLinkUrl } from '../lib/orca-browser.mjs'

const page = 'https://wiki.appitech.hevs.ch/doc/xrxp-fUqALHRcAx'
const focused = 'D:/Projects/xrxp'
const ok = (result: unknown) => JSON.stringify({ ok: true, result })

function fakeCli(tabs: unknown[]) {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    return args[0] === 'tab' && args[1] === 'list' ? ok({ tabs }) : ok({})
  }
  return { calls, run }
}

test('opens a wiki page in a new split tab when the worktree has no wiki tab', async () => {
  const { calls, run } = fakeCli([{ browserPageId: 'p1', url: 'https://example.org/' }])
  assert.deepEqual(await openWikiInOrca(page, focused, run), { opened: true, reused: false })
  assert.deepEqual(calls.at(-1), ['tab', 'create', '--url', page, '--split', 'right', '--focus', '--worktree', `path:${focused}`, '--json'])
})

test('reuses the wiki tab already open in the worktree', async () => {
  const { calls, run } = fakeCli([{ browserPageId: 'w1', url: 'https://wiki.appitech.hevs.ch/doc/other-1234567890' }])
  assert.deepEqual(await openWikiInOrca(page, focused, run), { opened: true, reused: true })
  assert.deepEqual(calls.slice(1).map((a) => a.slice(0, 2)), [['goto', '--url'], ['tab', 'switch']])
  assert.ok(calls[1].includes('w1') && calls[2].includes('--focus'))
})

test('only wiki pages and wiki searches are accepted', async () => {
  assert.equal(wikiLinkUrl('https://wiki.appitech.hevs.ch/search?q=XRXP'), 'https://wiki.appitech.hevs.ch/search?q=XRXP')
  assert.equal(wikiLinkUrl('https://wiki.appitech.hevs.ch.evil.org/doc/x-1234567890'), null)
  assert.equal(wikiLinkUrl('https://user:pw@wiki.appitech.hevs.ch/search?q=x'), null)
  await assert.rejects(openWikiInOrca('https://example.org/', focused, fakeCli([]).run), /Only Appitech wiki links/)
})

// `--worktree active` resolves from the worker's own folder, not the workspace on screen, so
// pages landed in a hidden tab of whatever workspace held the worker's cwd.
test('targets the focused workspace by path and refuses when none is focused', async () => {
  const { calls, run } = fakeCli([])
  await openWikiInOrca(page, focused, run)
  assert.ok(calls.every((args) => args.includes(`path:${focused}`) && !args.includes('active')))
  await assert.rejects(openWikiInOrca(page, null, fakeCli([]).run), /Open a workspace in Orca/)
})

test('reports a missing orca command and never runs a .cmd wrapper', async () => {
  const missing = async () => { throw Object.assign(new Error('spawn orca ENOENT'), { code: 'ENOENT' }) }
  await assert.rejects(openWikiInOrca(page, focused, missing), /orca command is not available/)
  const none = () => false
  assert.equal(orcaCli({ ORCA_CLI_COMMAND: 'C:\\orca\\bin\\orca.exe' }, 'x', none), 'C:\\orca\\bin\\orca.exe')
  assert.equal(orcaCli({ ORCA_CLI_COMMAND: 'C:\\orca\\bin\\orca.cmd' }, 'x', none), 'orca')
  assert.equal(orcaCli({}, 'x', none), 'orca')
})

test('finds the CLI shipped with the running app and strips the Electron-as-Node switch', () => {
  const app = path.join('Programs', 'orca', 'Orca.exe')
  const cli = path.join('Programs', 'orca', 'resources', 'bin', 'orca.exe')
  assert.equal(orcaCli({}, app, (f) => f === cli), cli)
  const env = cliEnv({ PATH: 'p', ELECTRON_RUN_AS_NODE: '1' })
  assert.deepEqual(env, { PATH: 'p' })
})
