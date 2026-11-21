// Dashboard OS worker. Owns reads and writes of dashboard.json for the UI, merges in a live
// snapshot of Orca, watches the file so CLI / bot / agent writes appear at once, and keeps the
// status bar item current. A status bar item keeps this worker running while the plugin is on.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import * as store from '../lib/store.mjs'
import type { OrcaSnapshot } from './protocol'

const SNAPSHOT_TTL = 4000
/** bin/dash.mjs inside this plugin's own folder, wherever Orca installed it. */
export const CLI_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dash.mjs')

/** Links the dash CLI into ~/.local/bin so people, bots and agents can run `dash`. */
export function installCli(binDir = path.join(os.homedir(), '.local', 'bin')): { installed: boolean; message: string } {
  if (!fs.existsSync(CLI_PATH)) return { installed: false, message: `Cannot find the CLI at ${CLI_PATH}.` }
  fs.mkdirSync(binDir, { recursive: true })
  const link = path.join(binDir, 'dash')
  try {
    const existing = fs.lstatSync(link)
    if (!existing.isSymbolicLink()) {
      return { installed: false, message: `${link} exists and is not a Dashboard OS link; leaving it alone.` }
    }
    fs.rmSync(link)
  } catch {
    // Nothing there yet.
  }
  fs.chmodSync(CLI_PATH, 0o755)
  fs.symlinkSync(CLI_PATH, link)
  const onPath = (process.env.PATH || '').split(path.delimiter).includes(binDir)
  return {
    installed: true,
    message: onPath
      ? `Installed: run \`dash help\` in any terminal.`
      : `Installed ${link}. Add ${binDir} to your PATH (e.g. in ~/.zshrc: export PATH="$HOME/.local/bin:$PATH"), then run \`dash help\`.`
  }
}
let stop: (() => void) | null = null

export default function activate(orca: OrcaWorkerApi): void {
  let dir: string | undefined
  let lastRev = -1
  let snapshot: { at: number; value: OrcaSnapshot } | null = null
  let watcher: fs.FSWatcher | null = null
  let debounce: ReturnType<typeof setTimeout> | null = null
  stop = () => {
    watcher?.close()
    watcher = null
    if (debounce) clearTimeout(debounce)
  }

  const call = orca.host.call.bind(orca.host) as (m: string, p?: unknown) => Promise<any>

  async function loadDir(): Promise<string> {
    try {
      const { settings } = await call('settings.get', {})
      const chosen = typeof settings?.dataDir === 'string' ? settings.dataDir.trim() : ''
      dir = store.resolveDir(chosen || undefined)
    } catch {
      dir = store.resolveDir(undefined)
    }
    store.ensure(dir)
    return dir
  }

  async function agentName(): Promise<string> {
    try {
      const { settings } = await call('settings.get', {})
      return (typeof settings?.agent === 'string' && settings.agent.trim()) || 'claude'
    } catch {
      return 'claude'
    }
  }

  function watch(): void {
    watcher?.close()
    try {
      watcher = fs.watch(dir!, { persistent: false }, (_event, name) => {
        if (name && name !== store.FILE_NAME) return
        if (debounce) clearTimeout(debounce)
        debounce = setTimeout(() => void changed(), 120)
      })
    } catch (error) {
      orca.log(`watch failed: ${(error as Error).message}`)
    }
  }

  async function changed(): Promise<void> {
    let data
    try {
      data = store.read(dir)
    } catch (error) {
      orca.log((error as Error).message)
      return
    }
    if (data.rev === lastRev) return
    lastRev = data.rev
    orca.panels.post('dash.changed', { rev: data.rev })
    void updateStatus(data)
  }

  async function updateStatus(data: any): Promise<void> {
    const open = data.tasks.filter((t: any) => t.status !== 'done')
    const focus = open.filter((t: any) => t.focus || t.status === 'doing').length
    const inbox = data.ideas.filter((i: any) => i.status === 'inbox').length
    const blocked = open.filter((t: any) => t.status === 'blocked').length
    try {
      await call('statusBar.update', {
        id: 'dash',
        text: `${focus} focus · ${inbox} inbox`,
        tone: blocked ? 'warning' : 'neutral',
        tooltip: `Dashboard OS: ${open.length} open tasks${blocked ? `, ${blocked} blocked` : ''}, ${inbox} ideas waiting. Click to open.`
      })
    } catch {
      // Status bar is desktop-only; nothing to do elsewhere.
    }
  }

  async function orcaSnapshot(force = false): Promise<OrcaSnapshot> {
    if (!force && snapshot && Date.now() - snapshot.at < SNAPSHOT_TTL) return snapshot.value
    const errors: string[] = []
    const settle = async <T>(label: string, p: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await p
      } catch (error) {
        errors.push(`${label}: ${(error as any).code || (error as Error).message}`)
        return fallback
      }
    }
    const [projects, workspaces, sessions] = await Promise.all([
      settle('projects', call('project.list', {}), { projects: [] }),
      settle('workspaces', call('workspace.list', { includeStatus: true }), { workspaces: [] }),
      settle('sessions', call('agent.listSessions', { limit: 40 }), { sessions: [] })
    ])
    const value: OrcaSnapshot = {
      projects: (projects.projects || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        path: p.path,
        hidden: p.hidden
      })),
      workspaces: (workspaces.workspaces || []).map((w: any) => ({
        id: w.id,
        name: w.name,
        projectId: w.projectId ?? null,
        branch: w.branch,
        path: w.path,
        state: w.status?.state ?? null,
        lastActivityAt: w.status?.lastActivityAt ?? null
      })),
      sessions: (sessions.sessions || []).map((s: any) => ({
        sessionId: s.sessionId,
        agent: s.agent,
        title: s.title,
        workspaceId: s.workspaceId,
        branch: s.branch,
        updatedAt: s.updatedAt,
        messageCount: s.messageCount,
        running: s.running
      })),
      errors
    }
    snapshot = { at: Date.now(), value }
    return value
  }

  function latestWorkspace(snap: OrcaSnapshot, orcaProjectId: string) {
    return snap.workspaces
      .filter((w) => w.projectId === orcaProjectId)
      .sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0))[0]
  }

  const ready = loadDir().then(() => {
    const data = store.read(dir)
    lastRev = data.rev
    watch()
    void updateStatus(data)
  })

  orca.settings.onDidChange(() => {
    void loadDir().then(() => {
      watch()
      void changed()
    })
  })

  orca.panels.handle('dash.get', async () => {
    await ready
    const [data, snap] = await Promise.all([Promise.resolve(store.read(dir)), orcaSnapshot()])
    return { data, orca: snap, file: store.dataPath(dir) }
  })

  orca.panels.handle('dash.op', async ({ op, args }) => {
    await ready
    try {
      const { result, data } = store.apply(dir, op, args || {})
      lastRev = data.rev
      orca.panels.post('dash.changed', { rev: data.rev })
      void updateStatus(data)
      return { result, data }
    } catch (error) {
      const e = new Error((error as Error).message) as Error & { code: string }
      e.code = 'action_failed'
      throw e
    }
  })

  async function openFull(): Promise<{ opened: boolean; message?: string }> {
    await ready
    const { launcher } = store.ensure(dir)
    const snap = await orcaSnapshot(true)
    const real = fs.realpathSync(launcher)
    const home = snap.workspaces
      .filter((w) => w.path && (real === w.path || real.startsWith(w.path.endsWith(path.sep) ? w.path : w.path + path.sep)))
      .sort((a, b) => b.path.length - a.path.length)[0]
    if (!home) {
      return {
        opened: false,
        message: `Add ${path.dirname(real)} to Orca as a folder project to open the full dashboard (orca repo add --path "${path.dirname(real)}" --kind folder).`
      }
    }
    await call('editor.open', { workspaceId: home.id, path: real })
    return { opened: true }
  }

  orca.panels.handle('dash.openFull', openFull)

  orca.panels.handle('dash.openWorkspace', async ({ orcaProjectId, workspaceId }) => {
    const snap = await orcaSnapshot(true)
    const target = workspaceId || (orcaProjectId ? latestWorkspace(snap, orcaProjectId)?.id : undefined)
    if (!target) return { opened: false, message: 'No Orca workspace for this project yet.' }
    await call('workspace.open', { workspaceId: target })
    return { opened: true }
  })

  orca.panels.handle('dash.sendToAgent', async ({ taskId }) => {
    await ready
    const data = store.read(dir)
    const task = data.tasks.find((t: any) => t.id === taskId)
    if (!task) return { started: false, message: 'Task not found.' }
    const project = data.projects.find((p: any) => p.id === task.projectId)
    if (!project?.orcaProjectId) {
      return { started: false, message: 'Link this task’s project to an Orca project first.' }
    }
    const snap = await orcaSnapshot(true)
    const ws = latestWorkspace(snap, project.orcaProjectId)
    if (!ws) return { started: false, message: 'No Orca workspace for this project yet.' }
    const agent = await agentName()
    const cli = CLI_PATH
    const prompt = [
      `Task from my Dashboard OS (project "${project.name}"): ${task.title}`,
      task.notes ? `Notes: ${task.notes}` : '',
      '',
      `Keep the dashboard current with its CLI: node "${cli}" (always pass --by agent:${agent}).`,
      `When you start: node "${cli}" start ${task.id} --by agent:${agent}`,
      `Log progress or decisions: node "${cli}" log "..." --project "${project.name}" --kind progress --by agent:${agent}`,
      `When finished: node "${cli}" done ${task.id} --by agent:${agent}`
    ]
      .filter((l, i, a) => l || a[i - 1])
      .join('\n')
    await call('agent.launch', { workspaceId: ws.id, agent, prompt })
    store.apply(dir, 'updateTask', { id: task.id, patch: { status: 'doing', assignee: `agent:${agent}` } })
    store.apply(dir, 'log', { text: `Handed to ${agent}: ${task.title}`, projectId: project.id, by: 'me', kind: 'progress' })
    void changed()
    return { started: true }
  })

  orca.panels.handle('dash.installCli', async () => installCli())
  orca.commands.register('dashboard.installCli', async () => installCli().message)

  orca.commands.register('dashboard.open', async () => {
    const r = await openFull()
    return r.opened ? 'Opened Dashboard OS.' : r.message || 'Could not open the dashboard.'
  })

  const orcaChanged = () => {
    snapshot = null
    orca.panels.post('orca.changed', { at: Date.now() })
  }
  orca.events.on('workspace.created', orcaChanged)
  orca.events.on('workspace.removed', orcaChanged)
  orca.events.on('agent.status.changed', (e) => {
    if (e.state === 'done' || e.state === 'working') orcaChanged()
  })
}

export function deactivate(): void {
  stop?.()
  stop = null
}
