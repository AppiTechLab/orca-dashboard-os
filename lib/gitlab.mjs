import { findProject, gitlabProjectUrl, mutate, ops, read } from './store.mjs'
import { projectRepos } from './repos.mjs'
import { refreshEpicPhases } from './epics.mjs'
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

/**
 * One GitLab project: its URL, and the token and fetcher to read it with. A project URL is editable
 * dashboard data, so only the separately configured host gets credentials.
 */
function connect(source, fetcher) {
  const url = new URL(source)
  const tokenHost = (process.env.DASH_GITLAB_HOST || 'gitlab.com').toLowerCase()
  const token = url.host === tokenHost ? process.env.DASH_GITLAB_TOKEN : undefined
  return { source, url, token, tokenHost, fetcher, glab: false }
}

/** First request to a project: without a token on the token host, retry once through the glab CLI. */
async function getFirst(conn, endpoint) {
  try {
    return await get(endpoint, conn.token, conn.fetcher)
  } catch (error) {
    if (conn.token || conn.url.host !== conn.tokenHost || ![401, 403, 404].includes(error.status)) throw error
    conn.fetcher = glabFetch
    conn.glab = true
    return glabFetch(endpoint)
  }
}

async function currentUser(conn) {
  const userUrl = new URL('/api/v4/user', conn.url)
  if (conn.glab) return (await glabFetch(userUrl)).json()
  return conn.token ? (await get(userUrl, conn.token, conn.fetcher)).json() : null
}

const projectApi = (conn, tail) =>
  new URL(`/api/v4/projects/${encodeURIComponent(conn.url.pathname.slice(1))}/${tail}`, conn.url)

async function* pages(conn, endpoint) {
  let page = 1
  for (;;) {
    endpoint.searchParams.set('page', String(page))
    const response = page === 1 ? await getFirst(conn, endpoint) : await get(endpoint, conn.token, conn.fetcher)
    const rows = await response.json()
    if (!Array.isArray(rows)) throw new Error('GitLab returned an invalid page')
    yield rows
    const next = response.headers.get('x-next-page')
    if (next === '' || (next === null && rows.length < 100)) break
    const nextPage = next === null ? page + 1 : Number(next)
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) throw new Error('GitLab returned an invalid next page')
    page = nextPage
  }
}

async function readIssues(conn) {
  const endpoint = projectApi(conn, 'issues?scope=all&state=all&order_by=created_at&sort=asc&per_page=100')
  const issues = new Map()
  for await (const rows of pages(conn, endpoint)) {
    for (const issue of rows) {
      if (!Number.isSafeInteger(issue?.id) || !Number.isSafeInteger(issue.iid) || typeof issue.title !== 'string' ||
          !issue.title.trim() || !['opened', 'closed'].includes(issue.state) || !Number.isFinite(Date.parse(issue.updated_at))) {
        throw new Error('GitLab returned an invalid issue')
      }
      issues.set(issue.id, issue)
    }
  }
  return { issues, user: await currentUser(conn) }
}

function epicRecord(row, origin) {
  if (!Number.isSafeInteger(row?.id) || !Number.isSafeInteger(row.iid) || !row.title?.trim()) {
    throw new Error('GitLab returned an invalid epic')
  }
  const href = row.web_url || row.url
  const url = href && URL.canParse(href, origin) ? new URL(href, origin) : null
  return { key: origin.host + '/' + row.id, iid: row.iid, title: row.title.trim(),
    url: url?.origin === origin.origin && !url.username && !url.password ? url.href : null,
    ...(EPIC_STATES.includes(row.state) ? { state: row.state } : {}) }
}

const EPIC_STATES = ['opened', 'closed']

/** The state of one epic, for parents that come from another group and so arrive without one. */
async function readEpicState(conn, epic) {
  const url = new URL('/api/v4/groups/' + encodeURIComponent(epic.group_id) + '/epics/' + epic.iid, conn.url)
  const row = await (await get(url, conn.token, conn.fetcher)).json()
  if (!EPIC_STATES.includes(row?.state)) throw new Error('GitLab returned an invalid epic')
  return row.state
}

async function readGroupEpics(conn) {
  const group = conn.url.pathname.slice(1, conn.url.pathname.lastIndexOf('/'))
  const endpoint = new URL('/api/v4/groups/' + encodeURIComponent(group) +
    '/epics?include_descendant_groups=false&include_ancestor_groups=false&per_page=100', conn.url)
  const epics = []
  for await (const rows of pages(conn, endpoint)) {
    for (const row of rows) epics.push(epicRecord(row, conn.url))
  }
  return epics
}

/**
 * Fetch every linked GitLab project's issues before taking the store lock, then merge against the
 * latest local data. A failing repository is reported and does not stop the others.
 */
export async function syncGitlab(dir, projectRef, fetcher = fetch) {
  const project = findProject(read(dir), projectRef)
  if (!project) throw new Error('Choose an existing dashboard project to sync')
  const links = [...new Set(projectRepos(project).map((r) => r.gitlabUrl).filter(Boolean))]
  if (!links.length) throw new Error('Add a GitLab project URL in the project editor first')
  const fetched = []
  const failed = []
  const seen = new Set()
  for (const link of links) {
    try {
      // A hand-edited URL can be invalid: that fails this repository only.
      const source = gitlabProjectUrl(link)
      if (seen.has(source)) continue
      seen.add(source)
      const conn = connect(source, fetcher)
      const { issues, user } = await readIssues(conn)
      const parents = new Map()
      for (const issue of issues.values()) {
        if (issue.epic) parents.set(issue.epic.id, { raw: issue.epic, record: epicRecord(issue.epic, conn.url) })
      }
      let group
      try {
        group = await readGroupEpics(conn)
      } catch (error) {
        failed.push({ url: link, message: 'Group epics: ' + error.message })
      }
      // Epics of another group arrive as parents without a state: ask for each once.
      const known = new Set((group ?? project.epicCatalog?.[link]?.group ?? []).map((epic) => epic.key))
      let stateError = null
      for (const { raw, record } of parents.values()) {
        if (known.has(record.key) || !Number.isSafeInteger(raw.group_id)) continue
        try { record.state = await readEpicState(conn, raw) }
        catch (error) { stateError ??= error }
      }
      if (stateError) failed.push({ url: link, message: 'Epic states: ' + stateError.message })
      let mergeRequests
      try { mergeRequests = await readMergeRequests(conn) }
      catch (error) { failed.push({ url: link, message: 'Merge requests: ' + error.message }) }
      fetched.push({ link, conn, issues, user, group, mergeRequests, parents: [...parents.values()].map((p) => p.record) })
    } catch (error) {
      failed.push({ url: link, message: error.message })
    }
  }
  if (!fetched.length) {
    throw new Error(links.length > 1 ? failed.map((f) => `${f.url}: ${f.message}`).join('; ') : failed[0].message)
  }

  return mutate(dir, (data) => {
    const current = data.projects.find((p) => p.id === project.id)
    const linked = current ? projectRepos(current).map((r) => r.gitlabUrl) : []
    if (!fetched.every(({ link }) => linked.includes(link))) throw new Error('The project link changed during sync. Sync again.')
    let added = 0
    let updated = 0
    current.epicCatalog ||= {}
    for (const { link, conn, issues, user, group, parents, mergeRequests } of fetched) {
      current.gitlabMergeRequests ||= {}
      if (mergeRequests) current.gitlabMergeRequests[link] = mergeRequests
      current.gitlabIssueIds ||= {}
      current.gitlabIssueIds[link] = [...issues.keys()]
      current.epicCatalog[link] = { group: group ?? current.epicCatalog[link]?.group ?? [], parents }
      const { source, url } = conn
      const tasks = new Map(data.tasks.filter((t) => t.gitlab?.linkedProject === project.id && t.gitlab.host === url.host)
        .map((t) => [t.gitlab.id, t]))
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
          milestone: issue.milestone?.title || '', assignees, ...(issue.updated_by?.username ? { updatedBy: issue.updated_by.username } : {}),
          ...(issue.state === 'closed' && issue.closed_by?.username ? { closedBy: issue.closed_by.username } : {}),
          epicKey: issue.epic ? url.host + '/' + issue.epic.id : null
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
    }
    refreshEpicPhases(current, data.tasks)
    current.gitlabLastSyncedAt = Date.now()
    current.gitlabSyncFailed = failed
    return { added, updated, failed }
  }).result
}

/** The newest 100 merge requests of one GitLab project, in the order GitLab returns them (newest first). */
export async function fetchMergeRequests(gitlabUrl, fetcher = fetch) {
  const source = gitlabProjectUrl(gitlabUrl)
  if (!source) throw new Error('Enter an HTTPS GitLab project URL, such as https://gitlab.com/group/project')
  return readMergeRequests(connect(source, fetcher))
}

async function readMergeRequests(conn) {
  const { source } = conn
  const response = await getFirst(conn, projectApi(conn, 'merge_requests?state=all&order_by=updated_at&sort=desc&per_page=100'))
  const rows = await response.json()
  if (!Array.isArray(rows)) throw new Error('GitLab returned an invalid merge requests page')
  const result = []
  for (const row of rows) {
    const updatedAt = Date.parse(row?.updated_at)
    if (!Number.isSafeInteger(row?.iid) || typeof row.source_branch !== 'string' || !row.source_branch ||
        !['opened', 'closed', 'merged', 'locked'].includes(row.state) || typeof row.title !== 'string' || !Number.isFinite(updatedAt)) continue
    const web = typeof row.web_url === 'string' && URL.canParse(row.web_url) ? new URL(row.web_url) : null
    const mergedAt = Date.parse(row.merged_at)
    const mergedBy = row.merged_by?.username || row.merge_user?.username
    result.push({
      iid: row.iid, title: row.title, state: row.state, draft: row.draft === true,
      url: web && web.protocol === 'https:' && web.host === conn.url.host ? web.href : `${source}/-/merge_requests/${row.iid}`,
      sourceBranch: row.source_branch, updatedAt, repoUrl: source, ...(row.author?.username ? { author: row.author.username } : {}),
      ...(Number.isFinite(mergedAt) ? { mergedAt } : {}), ...(typeof mergedBy === 'string' && mergedBy ? { mergedBy } : {})
    })
  }
  return result
}
