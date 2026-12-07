// The UI <-> worker contract, declared once: ui/*.ts and src/worker.ts both read it.
import type { FeaturesResult } from '../lib/outline.mjs'
import type { MergeRequest } from '../lib/gitlab.mjs'

export type { FeaturesResult, MergeRequest }

export type View = 'panel' | 'full' | 'project'

export interface OrcaSnapshot {
  projects: { id: string; name: string; kind: string; hostId?: string | null; path: string; hidden?: boolean }[]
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
    'dash.get': { input: { view: View; gitlabOnly?: boolean }; output: { data: any; orca: OrcaSnapshot; file: string } }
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
    'dash.openGitlab': { input: { url: string }; output: { opened: boolean } }
    'dash.openWiki': { input: { url: string }; output: { opened: boolean; message?: string } }
    /** Links the dash CLI into ~/.local/bin. */
    'dash.installCli': { input: {}; output: { installed: boolean; message: string } }
    /** Starts an agent on a task in that project's most recent workspace. */
    'dash.sendToAgent': { input: { taskId: string }; output: { started: boolean; message?: string } }
    /** Merge requests of every GitLab repository the project links, read live; a failing repository is named in `errors`. */
    'dash.projectWork': { input: { projectId: string }; output: { mergeRequests: MergeRequest[]; errors: string[] } }
    /** Starts an agent on a Features page row (`feature` is its `featureKey`): in its workspace, or in a new one. */
    'dash.startFeatureAgent': { input: { projectId: string; feature: string; orcaProjectId?: string }; output: { started: boolean; message?: string; workspaceId?: string } }
    /** Resumes the latest agent session of a workspace. */
    'dash.resumeAgent': { input: { workspaceId: string }; output: { started: boolean; message?: string } }
    /** Starts an agent that proposes Features page changes from the project's meeting notes. */
    'dash.planFeatures': { input: { projectId: string }; output: { started: boolean; message?: string } }
  }
  interface PluginPanelEvents {
    /** The data file changed (from the UI, the CLI, a bot or an agent). */
    'dash.changed': { rev: number }
    /** Orca's projects, workspaces or agents changed. */
    'orca.changed': { at: number }
  }
}
