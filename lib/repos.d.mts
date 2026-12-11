export type Repo = { orcaProjectId: string | null; gitlabUrl: string | null }
export function projectRepos(project: any): Repo[]

/** `host/group/project` in lower case for an HTTPS GitLab link or a git remote; null otherwise. */
export function remoteKey(url: string): string | null
