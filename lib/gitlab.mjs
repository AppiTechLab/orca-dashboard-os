import { findProject, gitlabProjectUrl, mutate, ops, read } from './store.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Keep the CLI credential in its own store. Only call the CLI for the configured token host.
async function glabFetch(url) {
  const endpoint = url.pathname.slice('/api/v4/'.length) + url.search
  try {
    const { stdout } = await run('glab', ['api', '--hostname', url.host, '--method', 'GET', endpoint], {
      windowsHide: true, timeout: 30_000, maxBuffer: 32 * 1024 * 1024
    })
    return new Response(stdout)
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Private GitLab projects need DASH_GITLAB_TOKEN or a signed-in glab CLI.')
    throw new Error(`GitLab CLI could not read ${url.host}. Check the project URL and run glab auth status.`)
  }
}

async function get(url, token, fetcher) {
  const response = await fetcher(url, {
    headers: token ? { 'PRIVATE-TOKEN': token } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) {
    const hint = [401, 403, 404].includes(response.status) ? ' Check the project URL and token access.' : ''
    throw Object.assign(new Error(`GitLab returned HTTP ${response.status} for ${url.host}.${hint}`), { status: response.status })
  }
  return response
}

/** Fetch all pages before taking the store lock, then merge against the latest local data. */
export async function syncGitlab(dir, projectRef, fetcher = fetch) {
  const project = findProject(read(dir), projectRef)
  if (!project) throw new Error('Choose an existing dashboard project to sync')
  const source = gitlabProjectUrl(project.gitlabUrl)
  if (!source) throw new Error('Add a GitLab project URL in the project editor first')
  const url = new URL(source)
  // A project URL is editable dashboard data. Only the separately configured host gets credentials.
  const tokenHost = (process.env.DASH_GITLAB_HOST || 'gitlab.com').toLowerCase()
  const token = url.host === tokenHost ? process.env.DASH_GITLAB_TOKEN : undefined
  const userUrl = new URL('/api/v4/user', url)
  let user = token ? await (await get(userUrl, token, fetcher)).json() : null
  const projectPath = encodeURIComponent(url.pathname.slice(1))
  const endpoint = new URL(`/api/v4/projects/${projectPath}/issues?scope=all&state=all&order_by=created_at&sort=asc&per_page=100`, url)
  const issues = new Map()
  let page = 1
  for (;;) {
    endpoint.searchParams.set('page', String(page))
    let response
    try {
      response = await get(endpoint, token, fetcher)
    } catch (error) {
      if (page !== 1 || token || url.host !== tokenHost || ![401, 403, 404].includes(error.status)) throw error
      fetcher = glabFetch
      user = await (await glabFetch(userUrl)).json()
      response = await glabFetch(endpoint)
    }
    const rows = await response.json()
    if (!Array.isArray(rows)) throw new Error('GitLab returned an invalid issues page')
    for (const issue of rows) {
      if (!Number.isSafeInteger(issue?.id) || !Number.isSafeInteger(issue.iid) || typeof issue.title !== 'string' ||
          !issue.title.trim() || !['opened', 'closed'].includes(issue.state) || !Number.isFinite(Date.parse(issue.updated_at))) {
        throw new Error('GitLab returned an invalid issue')
      }
      issues.set(issue.id, issue)
    }
    const next = response.headers.get('x-next-page')
    if (next === '' || (next === null && rows.length < 100)) break
    const nextPage = next === null ? page + 1 : Number(next)
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) throw new Error('GitLab returned an invalid next page')
    page = nextPage
  }

  return mutate(dir, (data) => {
    const current = data.projects.find((p) => p.id === project.id)
    if (!current || current.gitlabUrl !== source) throw new Error('The project link changed during sync. Sync again.')
    const tasks = new Map(data.tasks.filter((t) => t.gitlab?.linkedProject === project.id && t.gitlab.host === url.host)
      .map((t) => [t.gitlab.id, t]))
    let added = 0
    let updated = 0
    for (const issue of issues.values()) {
      let task = tasks.get(issue.id)
      const previous = task?.gitlab
      const updatedAt = Date.parse(issue.updated_at)
      if (previous && previous.updatedAt > updatedAt) continue
      const assignees = (issue.assignees || []).map((a) => a.username)
      const assignee = user && assignees.includes(user.username) ? 'me' : assignees.length ? '@' + assignees[0] : 'Unassigned'
      const gitlab = {
        linkedProject: project.id, host: url.host, id: issue.id, iid: issue.iid,
        url: `${source}/-/issues/${issue.iid}`, state: issue.state, updatedAt,
        title: issue.title, due: issue.due_date || null, assignee,
        description: issue.description || '', labels: issue.labels || [],
        milestone: issue.milestone?.title || '', assignees
      }
      const status = issue.state === 'closed' ? 'done' : 'todo'
      if (!task) {
        task = ops.addTask(data, { title: gitlab.title, due: gitlab.due, assignee, projectId: project.id, status, by: 'GitLab' })
        task.createdAt = Date.parse(issue.created_at) || updatedAt
        task.updatedAt = updatedAt
        added++
      } else {
        if (JSON.stringify(previous) === JSON.stringify(gitlab)) continue
        // Apply remote field changes, preserving local edits to unrelated fields.
        const patch = {}
        for (const key of ['title', 'due', 'assignee']) {
          if (gitlab[key] !== previous[key]) patch[key] = gitlab[key]
        }
        if (previous.state !== issue.state) patch.status = status
        const lastEdit = task.updatedAt
        ops.updateTask(data, { id: task.id, patch })
        task.updatedAt = Math.max(lastEdit, updatedAt)
        updated++
      }
      task.gitlab = gitlab
      if (status === 'done' && (!previous || previous.state !== issue.state)) task.doneAt = Date.parse(issue.closed_at) || updatedAt
    }
    current.gitlabLastSyncedAt = Date.now()
    return { added, updated }
  }).result
}
