export type MergeRequest = {
  iid: number
  title: string
  state: 'opened' | 'closed' | 'merged' | 'locked'
  draft: boolean
  url: string
  sourceBranch: string
  updatedAt: number
  repoUrl: string
  author?: string
  /** When GitLab merged it; absent until a sync after this field was added. */
  mergedAt?: number
  mergedBy?: string
}
export function syncGitlab(dir: string | undefined, projectRef: string, fetcher?: typeof fetch): Promise<{ added: number; updated: number; failed: { url: string; message: string }[] }>
export function fetchMergeRequests(gitlabUrl: string, fetcher?: typeof fetch): Promise<MergeRequest[]>
