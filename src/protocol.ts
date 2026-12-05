// The UI <-> worker contract, declared once: ui/*.ts and src/worker.ts both read it.
import type { FeaturesResult } from '../lib/outline.mjs'

export type { FeaturesResult }

export type View = 'panel' | 'full' | 'project'

export interface OrcaSnapshot {
  projects: { id: string; name: string; kind: string; path: string; hidden?: boolean }[]
  workspaces: {
    id: string
    name: string
    projectId: string | null
    hostId?: string | null
    branch: string | null
    path: string
    state: string | null
    lastActivityAt: number | null
  }[]
  sessions: {
    sessionId: string
    agent: string
    title: string
    workspaceId: string | null
    branch: string | null
    updatedAt: number
    messageCount: number
    running: boolean
  }[]
  errors: string[]
}

declare module 'orca' {
  interface PluginRequests {
    /** The dashboard data plus a live snapshot of Orca. */
    'dash.get': { input: { view: View }; output: { data: any; orca: OrcaSnapshot; file: string } }
    /** Runs one store operation (addTask, updateIdea, ...) and answers the new data. */
    'dash.op': { input: { op: string; args: Record<string, unknown> }; output: { result: any; data: any; file: string } }
    'dash.syncGitlab': { input: { projectId: string }; output: { added: number; updated: number; failed: { url: string; message: string }[] } }
    /** Opens the full dashboard in Orca's main area. */
    'dash.openFull': { input: {}; output: { opened: boolean; message?: string } }
    /** Opens a project's page (its launcher file) in Orca's main area. */
    'dash.openProject': { input: { projectId: string }; output: { opened: boolean; message?: string } }
    /** Fetches a project's wiki Features page as table rows; the last copy when the wiki is unreachable. */
    'dash.projectFeatures': { input: { projectId: string }; output: FeaturesResult }
    /** Shows a project's most recent workspace in Orca. */
    'dash.openWorkspace': { input: { orcaProjectId?: string; workspaceId?: string }; output: { opened: boolean; message?: string } }
    /** Shows an Appitech wiki link in Orca's built-in browser (a split on the right, reused). */
    'dash.openWiki': { input: { url: string }; output: { opened: boolean; message?: string } }
    /** Links the dash CLI into ~/.local/bin. */
    'dash.installCli': { input: {}; output: { installed: boolean; message: string } }
    /** Starts an agent on a task in that project's most recent workspace. */
    'dash.sendToAgent': { input: { taskId: string }; output: { started: boolean; message?: string } }
  }
  interface PluginPanelEvents {
    /** The data file changed (from the UI, the CLI, a bot or an agent). */
    'dash.changed': { rev: number }
    /** Orca's projects, workspaces or agents changed. */
    'orca.changed': { at: number }
  }
}
