import type { OrcaSnapshot } from '../src/protocol'
import type { FeatureGroup } from './outline.mjs'
import type { MergeRequest } from './gitlab.mjs'

export type AgentState = 'working' | 'needs-you' | 'done' | null
export type Row = {
  key: string
  kind: 'feature' | 'workspace'
  name: string
  url: string | null
  done: boolean
  branch: string | null
  repo: string | null
  workspace: { id: string; name: string; orcaProjectId: string | null; lastActivityAt: number | null } | null
  agent: AgentState
  session: { sessionId: string; agent: string } | null
  mergeRequest: { iid: number; state: 'opened' | 'closed' | 'merged' | 'locked'; draft: boolean; url: string } | null
  issue: { label: string; url: string; state: 'open' | 'closed' | null } | null
  wikiBehind: string | null
  canStart: boolean
  canResume: boolean
  startIn: { orcaProjectId: string; name: string }[]
  suggested: string | null
}
export type RowGroup = { title: string; note: string | null; noteUrl: string | null; rows: Row[] }
export function featureKey(feature: { url: string | null; name: string }): string
export function joinFeatures(input: {
  project: any
  groups: FeatureGroup[]
  orca: OrcaSnapshot
  mergeRequests: MergeRequest[]
  tasks: any[]
}): RowGroup[]
