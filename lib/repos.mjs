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
