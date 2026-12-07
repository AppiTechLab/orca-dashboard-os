export type Repo = { orcaProjectId: string | null; gitlabUrl: string | null }
export function projectRepos(project: any): Repo[]
