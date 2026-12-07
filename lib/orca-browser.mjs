// Opens Appitech wiki links in Orca's own browser, through the `orca` CLI: the plugin API can
// only hand a URL to the system browser. One wiki tab per worktree is reused, so clicking
// several links does not pile up tabs.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { wikiPageUrl } from './wiki.mjs'

const origin = 'https://wiki.appitech.hevs.ch'
const exec = promisify(execFile)

/** A wiki page, collection or search URL on the Appitech wiki; null for anything else. */
export function wikiLinkUrl(value) {
  const page = wikiPageUrl(value)
  if (page) return page
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.origin === origin && !url.username && !url.password && url.pathname === '/search' ? url.href : null
}

/**
 * The Orca CLI: the executable Orca advertises, else the one shipped next to the running app.
 * A bare `orca` is the last resort: on Windows the worker's folder holds the app's own Orca.exe,
 * which a PATH lookup would find first and launch as a second window.
 */
export function orcaCli(env = process.env, execPath = process.execPath, exists = fs.existsSync) {
  const advertised = env.ORCA_CLI_COMMAND
  // Never a .cmd/.bat wrapper: cmd.exe would re-parse the URL argument.
  if (advertised && !/\.(cmd|bat)$/i.test(advertised)) return advertised
  const app = path.dirname(execPath)
  const shipped = [
    path.join(app, 'resources', 'bin', 'orca.exe'), // Windows, Linux unpacked
    path.join(app, 'resources', 'bin', 'orca'),
    path.join(app, '..', 'Resources', 'bin', 'orca') // macOS: Orca.app/Contents/MacOS/..
  ].find((candidate) => exists(candidate))
  return shipped || 'orca'
}

/** The worker runs inside Electron as Node; the Orca CLI must not inherit that switch. */
export function cliEnv(env = process.env) {
  const clean = { ...env }
  delete clean.ELECTRON_RUN_AS_NODE
  delete clean.ELECTRON_NO_ATTACH_CONSOLE
  return clean
}

async function defaultRun(args) {
  const { stdout } = await exec(orcaCli(), args, { env: cliEnv(), windowsHide: true, timeout: 15_000, maxBuffer: 4 * 1024 * 1024 })
  return stdout
}

/** The CLI's own error message (it prints JSON on stdout even when it fails), kept short. */
function cliError(error) {
  // A killed CLI may leave half its JSON on stdout; report the timeout, not the fragment.
  if (error?.code === 'ETIMEDOUT' || error?.killed) return 'timed out'
  for (const text of [error?.stdout, error?.stderr]) {
    if (typeof text !== 'string' || !text.trim()) continue
    try {
      const message = JSON.parse(text).error?.message
      if (message) return String(message).slice(0, 200)
    } catch { /* not JSON: use the raw text */ }
    return text.trim().split(/\r?\n/)[0].slice(0, 200)
  }
  return `exit ${error?.code ?? 'unknown'}`
}

async function cli(run, worktree, args) {
  let out
  try {
    out = await run([...args, '--worktree', worktree, '--json'])
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('The orca command is not available to the plugin.')
    throw new Error(`Orca could not open the page in its browser (${cliError(error)}).`)
  }
  const reply = JSON.parse(out)
  if (reply.ok === false) throw new Error(reply.error?.message || 'Orca could not open the page in its browser.')
  return reply.result
}

/**
 * Shows `value` in the wiki tab of the workspace at `workspacePath` (the one on screen), creating
 * one in a split on the right if needed. The path is required: the CLI's `--worktree active`
 * means the workspace holding the caller's current folder, which for the plugin worker is not
 * the one the user is looking at.
 */
export async function openWikiInOrca(value, workspacePath, run = defaultRun) {
  const url = wikiLinkUrl(value)
  if (!url) throw new Error('Only Appitech wiki links open here.')
  return openTab(url, workspacePath, run)
}

export function openGitlabInOrca(value, origins, workspacePath, run = defaultRun) {
  const url = URL.canParse(value) && new URL(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || !origins.includes(url.origin)) throw new Error('Choose a link on a connected GitLab host.')
  return openTab(url.href, workspacePath, run)
}

async function openTab(url, workspacePath, run) {
  const origin = new URL(url).origin
  if (typeof workspacePath !== 'string' || !workspacePath) throw new Error('Open a workspace in Orca to show the page beside it.')
  const worktree = `path:${workspacePath}`
  const { tabs = [] } = await cli(run, worktree, ['tab', 'list'])
  const tab = tabs.find((t) => typeof t.url === 'string' && URL.canParse(t.url) && new URL(t.url).origin === origin)
  if (tab) {
    await cli(run, worktree, ['goto', '--url', url, '--page', tab.browserPageId])
    await cli(run, worktree, ['tab', 'switch', '--page', tab.browserPageId, '--focus'])
    return { opened: true, reused: true }
  }
  await cli(run, worktree, ['tab', 'create', '--url', url, '--split', 'right', '--focus'])
  return { opened: true, reused: false }
}
