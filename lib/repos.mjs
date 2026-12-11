// The repositories a dashboard project links. No Node imports: the browser UI imports this too.

/**
 * The project's repositories: the primary pair (orcaProjectId, gitlabUrl) first when either is
 * set, then `project.repos`. Entries with neither value are dropped.
 */
export function projectRepos(project) {
  const clean = (r) => ({
    orcaProjectId: typeof r?.orcaProjectId === 'string' && r.orcaProjectId ? r.orcaProjectId : null,
    gitlabUrl: typeof r?.gitlabUrl === 'string' && r.gitlabUrl ? r.gitlabUrl : null
  })
  const extra = Array.isArray(project?.repos) ? project.repos : []
  return [clean(project), ...extra.map(clean)].filter((r) => r.orcaProjectId || r.gitlabUrl)
}

/**
 * One comparable key for a GitLab project, from its HTTPS link or a git remote:
 * `host/group/project` in lower case, without user, port, trailing slash or `.git`.
 * HTTPS, ssh:// and scp-like (`git@host:group/project.git`) forms are accepted; anything else is null.
 */
export function remoteKey(url) {
  if (typeof url !== 'string') return null
  const value = url.trim()
  let host
  let path
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(value)
  if (scp) [, host, path] = scp
  else {
    const parsed = URL.canParse(value) ? new URL(value) : null
    if (!parsed || !['https:', 'ssh:'].includes(parsed.protocol) || !parsed.hostname) return null
    host = parsed.hostname
    path = parsed.pathname
  }
  path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  if (!path || !path.includes('/')) return null
  return `${host}/${path}`.toLowerCase()
}
