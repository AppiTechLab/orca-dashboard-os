export function workspaceName(row: { branch: string | null; name: string }): string
export function featurePrompt(input: {
  project: string
  feature: string
  featureUrl: string | null
  featuresPage: string | null
  branch: string | null
  gitlabUrl: string | null
  issueUrl: string | null
}): string
export function planPrompt(input: {
  project: string
  meetingNotes: string | null
  featuresPage: string | null
  repos: { name: string | null; gitlabUrl: string | null }[]
}): string
