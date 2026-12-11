export type ExportedProject = {
  name: string
  space: string | null
  status: string
  goal: string
  gitlabUrl: string | null
  gitlabAutoSync: boolean
  repos: string[]
  featuresPage: string | null
  wikiPages: string[]
  meetingNotes: string | null
  phases: string[]
  phase: string
}
export type ProjectExport = { kind: 'dashboard-os-projects'; version: 1; exportedAt: string; projects: ExportedProject[] }
export function exportProjects(data: any, names?: string[]): ProjectExport
export function readProjectExport(text: string): ExportedProject[]
export function readOrcaRemotes(exec: (file: string, args: string[]) => string): { links: Record<string, string>; error: string | null }
