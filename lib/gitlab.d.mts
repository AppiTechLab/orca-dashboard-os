export function syncGitlab(dir: string | undefined, projectRef: string, fetcher?: typeof fetch): Promise<{ added: number; updated: number }>
