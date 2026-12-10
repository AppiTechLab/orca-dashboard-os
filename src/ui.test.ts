import fs from 'node:fs'
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { start, toJson } from '../ui/app'
import * as store from '../lib/store.mjs'
import { parseFeatures } from '../lib/outline.mjs'
import { gitlabView } from '../lib/gitlab-view.mjs'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// The real bridge rejects undefined, NaN, functions and non-plain values before transport.
function assertJson(value: any): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value)) return
  if (Array.isArray(value)) { value.forEach(assertJson); return }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    Object.values(value).forEach(assertJson); return
  }
  throw new Error('input: Invalid input')
}

type AppOpts = {
  view?: 'full' | 'project'
  projectId?: string
  features?: any
  /** Orca snapshot answered by dash.get; read on every call, so tests can change it. */
  orca?: any
  work?: any
  /** Answers a request before the defaults; return undefined to fall through. */
  respond?: (name: string, input: any) => any
  /** Leave the question dialog open for the test to answer itself. */
  manualAsk?: boolean
}

async function withApp(data: any, run: (ctx: any) => Promise<void>, opts: AppOpts = {}) {
  const win = new Window({ url: 'https://dashboard.test' })
  const keys = ['window', 'document', 'CSS', 'FormData', 'AbortController', 'matchMedia', 'orca', 'confirm']
  const saved = keys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k))
  const requests: { name: string; input: any }[] = []
  const handlers: Record<string, ((payload: any) => void)[]> = {}
  const confirms: string[] = []
  let confirmAnswer = true
  let failWrites = false
  const globals: Record<string, any> = {
    window: win, document: win.document, CSS: win.CSS, FormData: win.FormData,
    AbortController: win.AbortController, matchMedia: win.matchMedia.bind(win),
    // Orca turns dialogs off in plugin frames: window.confirm always answers false there.
    confirm: () => false,
    orca: { host: { call: async (name: string, input: any) => { requests.push({ name, input }); return { opened: true } } }, plugin: {
      on: (name: string, fn: (payload: any) => void) => { (handlers[name] ??= []).push(fn); return { dispose() {} } },
      request: async (name: string, input: any) => {
        assertJson(input)
        requests.push({ name, input })
        const answer = await opts.respond?.(name, input)
        if (answer !== undefined) return structuredClone(answer)
        if (name === 'dash.get') return { data: structuredClone(data), file: '/temporary-ui-fixture/dashboard.json', orca: structuredClone(opts.orca ?? { projects: [], workspaces: [], sessions: [], errors: [] }) }
        if (name === 'dash.projectWork') return structuredClone(opts.work ?? { mergeRequests: [], errors: [] })
        if (name === 'dash.op') {
          if (failWrites) throw new Error('Disk unavailable')
          const result = store.ops[input.op](data, input.args)
          data.rev += 1
          return { result, data: structuredClone(data) }
        }
        if (name === 'dash.syncGitlab') return { added: 0, updated: 0, failed: [] }
        if (name === 'dash.projectFeatures') return structuredClone(opts.features)
        return { opened: true }
      }
    } }
  }
  for (const k of keys) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: globals[k] })
  // Answers the app's own question dialog the way a person would, a moment after it opens.
  const showModal = win.HTMLDialogElement.prototype.showModal
  win.HTMLDialogElement.prototype.showModal = function (this: any) {
    showModal.call(this)
    if (this.id !== 'ask' || opts.manualAsk) return
    confirms.push(this.querySelector('#ask-message').textContent)
    queueMicrotask(() => this.querySelector(`button[value="${confirmAnswer ? 'ok' : 'cancel'}"]`).click())
  }
  const dispose = start(opts.view ?? 'full', opts.projectId ? { projectId: opts.projectId } : undefined)
  try {
    await tick()
    await run({
      document: win.document, win, data, requests, confirms,
      failWrites: () => { failWrites = true },
      answerConfirm: (value: boolean) => { confirmAnswer = value },
      emit: (name: string, payload: any) => { for (const fn of handlers[name] ?? []) fn(payload) }
    })
  } finally {
    dispose()
    // Dialog classes are shared between windows: put the real showModal back for the next test.
    win.HTMLDialogElement.prototype.showModal = showModal
    await win.happyDOM.close()
    keys.forEach((k, i) => saved[i] ? Object.defineProperty(globalThis, k, saved[i]!) : Reflect.deleteProperty(globalThis, k))
  }
}

test('toJson strips optional undefined fields before crossing the Orca bridge', () => {
  assert.deepEqual(toJson({ projectId: undefined, patch: { due: null, focus: false, title: 'x', absent: undefined } }), { patch: { due: null, focus: false, title: 'x' } })
})

test('project wiki shows pinned and referenced pages once, opens links and scopes searches', async () => {
  const d = store.emptyData()
  const page = 'https://wiki.appitech.hevs.ch/doc/test-page-Ab123Cd456'
  const second = 'https://wiki.appitech.hevs.ch/doc/second-page-ZX123ab456'
  const p = store.ops.addProject(d, { name: 'XR & Lab', wikiPages: [page] })
  const t = store.ops.addTask(d, { title: 'Docs', projectId: p.id, notes: page })
  t.gitlab = { description: `Read [the second page](${second}).` }
  store.ops.addTask(d, { title: 'Elsewhere', notes: 'https://wiki.appitech.hevs.ch/doc/unrelated-1234567890' })
  assert.throws(() => store.ops.updateProject(d, { id: p.id, patch: { wikiPages: ['https://wiki.appitech.hevs.ch.fake.org/doc/x'] } }), /wiki/)
  await withApp(d, async ({ document, requests }: any) => {
    document.querySelector('[data-act=project-wiki]').click()
    const links = [...document.querySelectorAll('[data-act=wiki-open]')] as any[]
    assert.deepEqual(links.map((a) => a.textContent), ['Test page', 'Second page'])
    links[1].click()
    document.querySelector('[data-act=wiki-search]').click()
    await tick()
    const calls = requests.filter((r: any) => r.name === 'dash.openWiki')
    assert.equal(calls[0].input.url, second)
    assert.equal(new URL(calls[1].input.url).searchParams.get('q'), 'XR & Lab')
    assert.equal(requests.filter((r: any) => r.name === 'shell.openExternal').length, 0, 'opened in Orca, not the system browser')
  })
})

test('capture ideas, tasks, logs and quick tasks with no project send valid JSON', async () => {
  await withApp(store.emptyData(), async ({ document, win, data, requests }: any) => {
    for (const kind of ['idea', 'task', 'log']) {
      document.querySelector(`[data-kind=${kind}]`).click()
      document.querySelector('#capture-text').value = `New ${kind}`
      document.querySelector('#capture-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }))
      await tick()
    }
    const input = document.querySelector('#quick-task')
    input.value = 'Quick task'
    input.focus()
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()
    assert.equal(data.ideas.length, 1)
    assert.equal(data.tasks.length, 2)
    assert.equal(data.log.length, 1)
    assert.equal(requests.filter((r: any) => r.name === 'dash.op').length, 4)
    for (const r of requests) assertJson(r.input)
  })
})

test('record IDs, names, notes and people are escaped in rendered markup and attributes', async () => {
  const evil = '\"><img src=x onerror="injected()"><script>injected()</script>'
  const d = store.normalize({
    projects: [{ id: 'p' + evil, name: evil, phase: evil, next: evil, space: 'work' }],
    tasks: [{ id: 't' + evil, title: evil, notes: evil, projectId: 'p' + evil, focus: true, assignee: 'bot:' + evil }],
    ideas: [{ id: 'i' + evil, text: evil, by: 'bot:' + evil }],
    people: [{ id: 'bot:' + evil, name: evil, kind: evil }]
  })
  await withApp(d, async ({ document }: any) => {
    assert.equal(document.querySelectorAll('img, script, [onerror], [onclick]').length, 0)
    assert.ok(document.body.textContent.includes(evil))
    const task = [...document.querySelectorAll('[data-act=task-edit]')].find((el: any) => el.dataset.id === 't' + evil) as any
    assert.ok(task)
    task.click()
    assert.equal(document.querySelector('#f-title').value, evil)
    assert.equal(document.querySelectorAll('img, script, [onerror]').length, 0)
  })
})

test('refresh preserves an empty focused quick-task field and applies after blur', async () => {
  await withApp(store.emptyData(), async ({ document, data }: any) => {
    const input = document.querySelector('#quick-task')
    input.focus()
    data.tasks.push({ id: 'task_external', title: 'External update', status: 'todo', priority: 'normal', by: 'me', assignee: 'me' })
    data.rev += 1
    document.querySelector('[data-act=refresh]').click()
    await tick()
    assert.equal(document.querySelector('#quick-task'), input)
    assert.equal(document.activeElement, input)
    input.blur()
    await tick()
    assert.ok(document.body.textContent.includes('External update'))
  })
})

test('failed saves keep the dialog open and retain its fields with an announced error', async () => {
  const d = store.normalize({ tasks: [{ id: 'task_x', title: 'Original' }] })
  await withApp(d, async ({ document, win, failWrites }: any) => {
    document.querySelector('[data-act=task-edit]').click()
    document.querySelector('#f-title').value = 'My draft'
    failWrites()
    const form = document.querySelector('#dlg form')
    form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
    await tick()
    assert.equal(document.querySelector('#dlg').open, true)
    assert.equal(document.querySelector('#f-title').value, 'My draft')
    assert.equal(document.querySelector('#dialog-error').getAttribute('role'), 'alert')
    assert.match(document.querySelector('#dialog-error').textContent, /Disk unavailable/)
  })
})

test('renders 600 tasks across projects without dropping outstanding items', async () => {
  const d = store.emptyData()
  for (let i = 0; i < 20; i++) d.projects.push({ id: `p${i}`, name: `Project ${i}`, status: 'active' })
  for (let i = 0; i < 600; i++) d.tasks.push({ id: `t${i}`, title: `Task ${i}`, projectId: `p${i % 20}`, status: 'todo', priority: 'normal', focus: i < 3 })
  await withApp(store.normalize(d), async ({ document }: any) => {
    assert.equal(document.querySelectorAll('.w-outstanding [data-act=task-edit]').length, 600)
    assert.equal(document.querySelectorAll('.card').length, 20)
    document.querySelector('[data-act=filter][data-id=blocked]').click()
    assert.equal(document.querySelectorAll('.w-outstanding [data-act=task-edit]').length, 0)
    assert.equal(document.activeElement, document.body)
  })
})

test('project, idea, task, layout and space edit paths all send plain JSON', async () => {
  await withApp(store.emptyData(), async ({ document, win, data, requests }: any) => {
    const submit = async () => {
      const form = document.querySelector('#dlg form')
      form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
      await tick()
    }
    document.querySelector('[data-act=project-new]').click()
    document.querySelector('#p-name').value = 'Client project'
    document.querySelector('#p-gitlab').value = 'https://gitlab.com/group/project'
    document.querySelector('[name=gitlabAutoSync]').checked = true
    await submit()
    assert.equal(data.projects.length, 1)
    assert.equal(data.projects[0].gitlabAutoSync, true)
    document.querySelector('[data-act=gitlab-sync]').click()
    await tick()
    assert.ok(requests.some((r: any) => r.name === 'dash.syncGitlab' && r.input.projectId === data.projects[0].id))
    document.querySelector('[data-act=task-new]').click()
    document.querySelector('#f-title').value = 'Task from dialog'
    await submit()
    assert.equal(data.tasks.length, 1)
    document.querySelector('[data-act=task-edit]').click()
    document.querySelector('#f-notes').value = 'Edited notes'
    await submit()
    assert.equal(data.tasks[0].notes, 'Edited notes')
    document.querySelector('#capture-text').value = 'Idea to edit'
    document.querySelector('#capture-form').dispatchEvent(new win.Event('submit', { cancelable: true }))
    await tick()
    document.querySelector('[data-act=idea-edit]').click()
    document.querySelector('#i-text').value = 'Edited idea'
    await submit()
    assert.equal(data.ideas[0].text, 'Edited idea')
    document.querySelector('[data-act=space][data-id=work]').click()
    await tick()
    document.querySelector('[data-act=customize]').click()
    document.querySelector('[data-act=widget-hide]').click()
    await tick()
    document.querySelector('[data-act=widget-show]').click()
    await tick()
    document.querySelector('[data-act=spaces-edit]').click()
    document.querySelector('#s-work').value = 'Day job'
    await submit()
    assert.equal(data.spaces[0].name, 'Day job')
    assert.ok(requests.some((r: any) => r.input.op === 'renameSpace'))
    for (const r of requests) assertJson(r.input)
  })
})

test('checkbox completion renders immediately and keyboard shortcut focuses capture', async () => {
  const d = store.normalize({ tasks: [{ id: 'task_toggle', title: 'Complete me', focus: true }] })
  await withApp(d, async ({ document, win }: any) => {
    const checkbox = document.querySelector('.w-outstanding [data-act=task-toggle]')
    checkbox.focus()
    checkbox.click()
    await tick()
    assert.equal(document.querySelectorAll('[data-act=task-toggle]').length, 0)
    assert.equal(document.activeElement, document.querySelector('#root'))
    document.querySelector('#root').dispatchEvent(new win.KeyboardEvent('keydown', { key: '/', bubbles: true }))
    assert.equal(document.activeElement, document.querySelector('#capture-text'))
  })
})

test('hand to an agent asks in the page, because Orca answers no to window.confirm', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Portal', orcaProjectId: 'repo:1' })
  const t = store.ops.addTask(d, { title: 'Fix <login>', projectId: p.id, notes: 'line one\nline two' })
  const sent = (requests: any[]) => requests.filter((r: any) => r.name === 'dash.sendToAgent').map((r: any) => r.input)
  await withApp(d, async ({ document, requests }: any) => {
    const ask = document.querySelector('#ask')
    document.querySelector('[data-act=task-agent]').click()
    await tick()
    assert.equal(ask.open, true)
    assert.match(ask.querySelector('#ask-message').textContent, /Start an agent on “Fix <login>”[\s\S]*line one\nline two/)
    assert.equal(ask.querySelector('#ask-message').children.length, 0)
    assert.deepEqual(sent(requests), [])
    ask.querySelector('button[value="cancel"]').click()
    await tick()
    assert.equal(ask.open, false)
    assert.deepEqual(sent(requests), [])
    document.querySelector('[data-act=task-agent]').click()
    await tick()
    ask.querySelector('button[value="ok"]').click()
    await tick()
    assert.equal(ask.open, false)
    assert.deepEqual(sent(requests), [{ taskId: t.id }])
  }, { manualAsk: true, orca: { projects: [{ id: 'repo:1', name: 'portal', kind: 'git', path: '/code/portal' }], workspaces: [], sessions: [], errors: [] } })
})

const featuresFixture = fs.readFileSync(new URL('./fixtures/features-page.md', import.meta.url), 'utf8')
const featuresPage = 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm'
const featuresResult = (extra: any = {}) => ({ page: featuresPage, title: 'Features', groups: parseFeatures(featuresFixture), fetchedAt: Date.now() - 60_000, stale: false, error: null, needsToken: false, ...extra })

test('project card title opens the project page', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Portal' })
  await withApp(d, async ({ document, requests }: any) => {
    document.querySelector('[data-act=project-page]').click()
    await tick()
    assert.deepEqual(requests.filter((r: any) => r.name === 'dash.openProject').map((r: any) => r.input), [{ projectId: p.id }])
  })
})

const GL = 'https://gitlab.com/example/demo-app'
const GL_API = 'https://gitlab.com/example/demo-api'
const ROOM_URL = 'https://wiki.appitech.hevs.ch/doc/room-placement-AbCdE12345'
const roomPage = (state = '🔧', name = '[**Room placement**](/doc/room-placement-AbCdE12345)', branch = 'feat/room') =>
  `## Planned\n\n- [ ] ${state} ${name} — branch \`${branch}\`, anchors the room to the floor · [#1](${GL}/-/work_items/1) #PM/feature #PM/project/Demo\n`
const orcaProject = (id: string, name: string) => ({ id, name, kind: 'git', path: '/' + name })
const workspace = (id: string, branch: string | null, state: string | null = null, projectId = 'repo:1') =>
  ({ id, name: id, projectId, branch, path: '/' + id, state, lastActivityAt: Date.now() - 5 * 60_000 })
const snapshot = (workspaces: any[], sessions: any[] = [], projects = [orcaProject('repo:1', 'demo-app')]) => ({ projects, workspaces, sessions, errors: [] })
const session = (workspaceId: string) => ({ sessionId: 's-' + workspaceId, agent: 'claude', title: 'Work', workspaceId, branch: null, updatedAt: 1, messageCount: 3, running: false })
const mergeRequest = (over: any = {}) => ({ iid: 12, title: 'Room', state: 'opened', draft: false, url: GL + '/-/merge_requests/12', sourceBranch: 'feat/room', updatedAt: 1, repoUrl: GL, ...over })
const rowNamed = (document: any, name: string) => [...document.querySelectorAll('table.features tbody tr')].find((tr: any) => tr.querySelector('td.name')?.textContent.trim() === name) as any
/** Polls until `check` holds (the app reloads 150ms after an Orca event), failing after two seconds. */
async function waitFor(check: () => boolean, what: string) {
  const end = Date.now() + 2000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
/** A request answer the test releases when it wants. */
function deferred() {
  let resolve!: (value: any) => void
  const promise = new Promise<any>((r) => { resolve = r })
  return { promise, resolve }
}
const submitDialog = (document: any, win: any) => {
  const form = document.querySelector('#dlg form')
  form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
}

function demoProject(extra: any = {}) {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Demo', goal: 'Ship the first room', featuresPage, gitlabUrl: GL, orcaProjectId: 'repo:1', ...extra })
  if (p.gitlabUrl) {
    p.gitlabEpics = [{ key: 'gitlab.com/123', title: 'Build', label: 'Build', url: 'https://gitlab.com/groups/example/-/epics/1' }]
    p.phase = 'Build'
    p.phases = ['Build']
  }
  return { d, p }
}

test('project phase editor adds, renames, reorders and removes phases while keeping the current marker', async () => {
  const { d, p } = demoProject({ gitlabUrl: null, phase: 'Build' })
  const task = store.ops.addTask(d, { title: 'Build mockup', projectId: p.id, phase: 'Build' })
  await withApp(d, async ({ document, win }) => {
    const open = () => document.querySelector('[data-act=phases-edit]').click()
    const rows = () => [...document.querySelectorAll('.phase-row')]
    const save = async () => {
      const form = document.querySelector('#dlg form')
      form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
      await tick()
    }
    open()
    document.querySelector('[data-phase-add]').click()
    rows()[1].querySelector('[name=phaseName]').value = 'Test & review'
    rows()[1].querySelector('input[type=radio]').click()
    rows()[1].querySelector('[data-phase-up]').click()
    rows()[1].querySelector('[name=phaseName]').value = 'Build again'
    await save()
    assert.deepEqual(p.phases, ['Test & review', 'Build again'])
    assert.equal(task.phase, 'Build again')
    assert.equal(p.phase, 'Test & review')
    assert.ok(document.querySelector('.phase-plan [aria-current=step]').textContent.includes(p.phase))
    open()
    rows()[0].querySelector('[data-phase-remove]').click()
    await save()
    assert.equal(p.phase, 'Build again')
    open()
    rows()[0].querySelector('[data-phase-remove]').click()
    await save()
    assert.deepEqual(p.phases, [])
    assert.equal(task.phase, '')
    assert.equal(p.phase, '')
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('linked projects open epic links and choose the current epic without editing its title', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document, win, requests }) => {
    document.querySelector('.phase-plan a').click()
    await tick()
    assert.ok(requests.some((r: any) => r.name === 'shell.openExternal' && r.input.url === p.gitlabEpics[0].url))
    document.querySelector('[data-act=phases-edit]').click()
    assert.equal(document.querySelector('[data-phase-add]'), null)
    const select = document.querySelector('#p-current-epic')
    assert.equal(select.value, 'Build')
    select.value = ''
    submitDialog(document, win)
    await tick()
    assert.equal(p.phase, '')
    assert.deepEqual(p.phases, ['Build'])
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('create a task in a phase, reassign it, and select a phase in another project', async () => {
  const { d, p } = demoProject({ gitlabUrl: null, phase: 'Build', phases: ['Build', 'User testing'] })
  const other = store.ops.addProject(d, { name: 'Other', phase: 'Release' })
  await withApp(d, async ({ document, win }) => {
    const save = async () => {
      const form = document.querySelector('#dlg form')
      form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
      await tick()
    }
    document.querySelector('[data-act=task-new][data-phase="User testing"]').click()
    assert.equal(document.querySelector('#f-phase').value, 'User testing')
    document.querySelector('#f-title').value = 'Interview'
    await save()
    const t = d.tasks[0]
    assert.equal(t.phase, 'User testing')
    const row = () => document.querySelector(`#project-tasks [data-act=task-edit][data-id="${t.id}"]`)
    row().click()
    document.querySelector('#f-phase').value = 'Build'
    await save()
    assert.match(row().closest('.group').querySelector('.group-head').textContent, /Build\s+1\b/)
    row().click()
    const select = document.querySelector('#f-project')
    select.value = other.id
    select.dispatchEvent(new win.Event('change', { bubbles: true }))
    assert.deepEqual([...document.querySelector('#f-phase').options].map((o: any) => o.value), ['', 'Release'])
    document.querySelector('#f-phase').value = 'Release'
    await save()
    assert.equal(t.projectId, other.id)
    assert.equal(t.phase, 'Release')
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('project cards open the linked wiki and suggest actionable work within each project', async () => {
  const { d, p } = demoProject({ next: 'Pilot release' })
  const blocked = store.ops.addTask(d, { title: 'Wait for hardware', projectId: p.id, status: 'blocked', focus: true })
  const ready = store.ops.addTask(d, { title: 'Check export', projectId: p.id, status: 'todo' })
  const other = store.ops.addProject(d, { name: 'Other project' })
  store.ops.addTask(d, { title: 'Finished', projectId: other.id, status: 'done' })
  await withApp(d, async ({ document, requests }) => {
    const card = document.querySelector(`[data-act=project-page][data-id="${p.id}"]`).closest('.card')
    assert.ok(card.textContent.includes('1 to do · 0 in progress · 1 blocked · 0/2 done'))
    assert.ok(card.textContent.includes('Pilot release'))
    assert.equal(card.querySelector('[data-act=task-edit]').dataset.id, ready.id)
    assert.equal(document.querySelectorAll('.card [data-act=task-edit]').length, 1)
    card.querySelector('[data-act=wiki-open]').click()
    await tick()
    assert.equal(requests.find((r: any) => r.name === 'dash.openWiki').input.url, featuresPage)
  })
  await withApp(d, async ({ document }) => {
    const list = document.querySelector('#project-tasks')
    list.open = true
    list.querySelector(`[data-act=task-focus][data-id="${ready.id}"]`).click()
    await tick()
    assert.ok(document.querySelector('#project-tasks').open)
    assert.ok(d.tasks.find((t: any) => t.id === ready.id).focus)
    assert.ok(document.querySelector(`#project-tasks [data-act=task-edit][data-id="${blocked.id}"]`))
    assert.equal(document.querySelectorAll('#project-tasks .row').length, 2)
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('project page uses the full dashboard frame: header on top, sections as cards', async () => {
  const { d, p } = demoProject()
  store.ops.addTask(d, { title: 'Open one', projectId: p.id })
  await withApp(d, async ({ document }: any) => {
    await tick()
    assert.ok(document.body.classList.contains('full'), 'same sizing as the full dashboard')
    assert.ok(document.querySelector('#top .project-head'), 'header sits where the dashboard header does')
    assert.ok(document.querySelector('#root').classList.contains('grid'))
    assert.ok(document.querySelector('#project-tasks').matches('.widget'))
    assert.ok(document.querySelector('.widget.w-features table.features'))
    const rows = document.querySelectorAll('table.features tbody tr').length
    assert.deepEqual([...document.querySelectorAll('#root .w-title')].map((h: any) => h.textContent.replace(/\s+/g, ' ').trim()), ['Focus 0', 'Last worked on 0', 'Open tasks 1', `Features ${rows}`])
  }, { view: 'project', projectId: p.id, features: featuresResult() })

  p.gitlabMergeRequests = { [GL]: [{ iid: 7, title: 'Add rooms', url: GL + '/-/merge_requests/7', state: 'opened', updatedAt: 1 }] }
  await withApp(gitlabView(d), async ({ document }: any) => {
    await tick()
    const card = document.querySelector('.widget.w-merge-requests')
    assert.ok(card, 'merge requests in a card, not loose paragraphs')
    assert.ok(card.querySelector('.list .row a.t[data-act=gitlab-open]').textContent.includes('!7 Add rooms'))
  }, { view: 'project', projectId: p.id })
})

test('project page lists the work closed or merged in the last 24 hours', async () => {
  const { d, p } = demoProject()
  const hour = 60 * 60 * 1000
  const now = Date.now()
  const issueTask = (iid: number, title: string, state: string, doneAt: number | null, closedBy?: string) => {
    const t = store.ops.addTask(d, { title, projectId: p.id, status: state === 'closed' ? 'done' : 'todo' })
    t.doneAt = doneAt
    t.gitlab = { linkedProject: p.id, id: iid, iid, url: `${GL}/-/issues/${iid}`, state, updatedAt: now - hour, title, assignee: 'me', ...(closedBy ? { closedBy } : {}) }
  }
  issueTask(1, 'Closed issue', 'closed', now - hour, 'bob')
  issueTask(2, 'Old closed issue', 'closed', now - 25 * hour)
  issueTask(3, 'Still open', 'opened', null)
  const change = (iid: number, title: string, state: string, extra: any = {}) =>
    ({ iid, title, state, draft: false, url: `${GL}/-/merge_requests/${iid}`, sourceBranch: 'b' + iid, updatedAt: now - hour, repoUrl: GL, ...extra })
  p.gitlabMergeRequests = { [GL]: [
    change(7, 'Merged change', 'merged', { mergedAt: now - 2 * hour, mergedBy: 'carol' }),
    change(8, 'Open change', 'opened'),
    change(9, 'Merged before this change', 'merged')
  ] }
  p.gitlabLastSyncedAt = now - hour
  await withApp(gitlabView(d), async ({ document }: any) => {
    await tick()
    const card = document.querySelector('#root .widget.w-recent')
    assert.ok(card, 'a Last worked on card')
    assert.ok(document.querySelector('#root .widget.w-focus + .widget') === card, 'right after the Focus card')
    assert.equal(card.querySelector('.w-title').textContent.replace(/\s+/g, ' ').trim(), 'Last worked on 2')
    const lines = [...card.querySelectorAll('.tl')] as any[]
    assert.deepEqual(lines.map((l) => l.querySelector('a.t').textContent), ['Closed issue', 'Merged change'])
    assert.equal(lines[0].querySelector('a.t[data-act=gitlab-open]').getAttribute('href'), `${GL}/-/issues/1`)
    assert.equal(lines[1].querySelector('a.t[data-act=gitlab-open]').getAttribute('href'), `${GL}/-/merge_requests/7`)
    assert.ok(lines[0].textContent.includes('#1') && lines[0].textContent.includes('closed by @bob'))
    assert.ok(lines[1].textContent.includes('!7') && lines[1].textContent.includes('merged by @carol'))
  }, { view: 'project', projectId: p.id })

  for (const t of d.tasks) t.doneAt = t.doneAt ? now - 30 * hour : null
  p.gitlabMergeRequests[GL][0].mergedAt = now - 30 * hour
  await withApp(gitlabView(d), async ({ document }: any) => {
    await tick()
    const text = document.querySelector('#root .widget.w-recent').textContent
    assert.ok(text.includes('Nothing closed or merged in the last 24 hours.'))
    assert.ok(text.includes('Last synced'))
  }, { view: 'project', projectId: p.id })
})

test("project page Focus lists the project's open issues assigned to me, soonest due first", async () => {
  const { d, p } = demoProject()
  const other = store.ops.addProject(d, { name: 'Other', gitlabUrl: GL_API })
  const issue = (project: any, iid: number, title: string, assignee: string, extra: any = {}) => {
    const t = store.ops.addTask(d, { title, projectId: project.id, status: extra.state === 'closed' ? 'done' : 'todo' })
    t.gitlab = { linkedProject: project.id, id: iid, iid, url: `${project.gitlabUrl}/-/issues/${iid}`, state: 'opened', updatedAt: 1, title, assignee, due: null, ...extra }
  }
  issue(p, 1, 'Later', 'me', { due: '2026-12-20' })
  issue(p, 2, 'Sooner', 'me', { due: '2026-12-10' })
  issue(p, 3, "Bob's", '@bob')
  issue(p, 4, 'Closed mine', 'me', { state: 'closed' })
  issue(other, 5, 'Other project mine', 'me')
  await withApp(gitlabView(d), async ({ document }: any) => {
    await tick()
    const card = document.querySelector('#root .widget')
    assert.ok(card.matches('.w-focus'), 'Focus is the first card')
    assert.equal(card.querySelector('.w-title').textContent.replace(/\s+/g, ' ').trim(), 'Focus 2')
    assert.deepEqual([...card.querySelectorAll('.row .t')].map((t: any) => t.textContent), ['Sooner', 'Later'])
    assert.equal(card.querySelector('.chip .dot'), null, 'no project chip on its own page')
  }, { view: 'project', projectId: p.id })

  for (const t of d.tasks) if (t.gitlab?.assignee === 'me') t.gitlab.assignee = '@bob'
  await withApp(gitlabView(d), async ({ document }: any) => {
    await tick()
    const card = document.querySelector('#root .widget.w-focus')
    assert.equal(card.querySelector('.w-title').textContent.replace(/\s+/g, ' ').trim(), 'Focus 0')
    assert.ok(card.textContent.includes('No open GitLab issues assigned to you in this project.'))
  }, { view: 'project', projectId: p.id })
})

test('project page rows show workspace, merge request, issue and agent', async () => {
  const { d, p } = demoProject()
  const t = store.ops.addTask(d, { title: 'Room issue', projectId: p.id, status: 'done' })
  t.gitlab = { iid: 1, url: GL + '/-/issues/1', state: 'closed' }
  store.ops.addTask(d, { title: 'Open one', projectId: p.id })
  await withApp(d, async ({ document, requests }: any) => {
    await tick()
    const header = document.querySelector('.project-head').textContent
    for (const text of ['Demo', 'Build', 'Ship the first room', '1/2', 'Open one', 'Agent needs you']) assert.ok(header.includes(text), text)
    assert.equal(document.querySelector('#capture'), null)
    assert.deepEqual([...document.querySelectorAll('table.features thead th')].map((c: any) => c.textContent.trim()),
      ['Feature', 'Work', 'Merge request', 'Issue', 'Agent', 'Actions'])
    const row = document.querySelector('table.features tbody tr')
    const text = row.textContent.replace(/\s+/g, ' ')
    for (const part of ['Room placement', 'feat/room', '!12 open', '#1 closed', 'Needs you']) assert.ok(text.includes(part), part)
    assert.ok(row.classList.contains('needs-you'))
    assert.ok(!document.querySelector('#root').textContent.includes('anchors the room'), 'no wiki description')
    assert.ok(row.querySelector('[data-act=ws-open][data-id=ws1]'))
    row.querySelector('a[data-act=wiki-open]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'dash.openWiki')[0].input.url, ROOM_URL)
    row.querySelector('td.mr a[data-act=external-link]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'shell.openExternal')[0].input.url, GL + '/-/merge_requests/12')
    const count = (name: string) => requests.filter((r: any) => r.name === name).length
    const before = [count('dash.projectFeatures'), count('dash.projectWork')]
    assert.deepEqual(before, [1, 1])
    document.querySelector('[data-act=features-refresh]').click()
    await tick()
    assert.deepEqual([count('dash.projectFeatures'), count('dash.projectWork')], [2, 2])
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([workspace('ws1', 'feat/room', 'permission')]),
    work: { mergeRequests: [mergeRequest()], errors: [] }
  })
})

test('agent state follows Orca without refetching the wiki', async () => {
  const { d, p } = demoProject()
  const opts: AppOpts = { view: 'project', projectId: p.id, features: featuresResult({ groups: parseFeatures(roomPage()) }), orca: snapshot([workspace('ws1', 'feat/room', 'permission')]) }
  await withApp(d, async ({ document, requests, emit }: any) => {
    await tick()
    assert.ok(document.querySelector('table.features tbody tr').textContent.includes('Needs you'))
    opts.orca = snapshot([workspace('ws1', 'feat/room', 'working')])
    emit('orca.changed', { at: Date.now() })
    await waitFor(() => document.querySelector('table.features tbody tr').textContent.includes('Working'), 'the row to say Working')
    const row = document.querySelector('table.features tbody tr')
    assert.ok(!row.classList.contains('needs-you'))
    assert.equal(requests.filter((r: any) => r.name === 'dash.projectFeatures').length, 1)
  }, opts)
})

test('start agent asks first and names the feature', async () => {
  const { d, p } = demoProject()
  let answer: any = { started: true }
  await withApp(d, async ({ document, requests, confirms, answerConfirm }: any) => {
    await tick()
    const starts = () => requests.filter((r: any) => r.name === 'dash.startFeatureAgent')
    answerConfirm(false)
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.equal(starts().length, 0)
    assert.equal(confirms[0], 'Start an agent on “Room placement” in ws1? It will read the feature’s wiki page to plan and work in GitLab.')
    answerConfirm(true)
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.deepEqual(starts().map((r: any) => r.input), [{ projectId: p.id, feature: ROOM_URL }])
    assert.equal(requests.filter((r: any) => r.name === 'dash.projectFeatures').length, 1, 'no wiki refetch after a start')
    answer = { started: false, message: 'An agent is already working on this feature.' }
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.match(document.querySelector('#toast').textContent, /already working/)
    answer = { started: true, message: 'The agent started, but the dashboard could not remember its workspace.' }
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.match(document.querySelector('#toast').textContent, /could not remember/)
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([workspace('ws1', 'feat/room', 'done')]),
    respond: (name) => (name === 'dash.startFeatureAgent' ? answer : undefined)
  })
})

test('start asks which repository when the feature has no workspace and two are linked', async () => {
  const { d, p } = demoProject()
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ orcaProjectId: 'repo:2', gitlabUrl: GL_API }] } })
  await withApp(d, async ({ document, win, requests, confirms }: any) => {
    await tick()
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.equal(document.querySelector('#dlg').open, true)
    const radios = [...document.querySelectorAll('#dlg input[type=radio]')] as any[]
    assert.deepEqual(radios.map((r) => r.value), ['repo:1', 'repo:2'])
    assert.deepEqual(radios.map((r) => r.checked), [true, false])
    assert.equal(requests.filter((r: any) => r.name === 'dash.startFeatureAgent').length, 0, 'nothing starts before the choice')
    radios[1].checked = true
    const form = document.querySelector('#dlg form')
    form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
    await tick()
    await tick()
    assert.equal(confirms[0], 'Start an agent on “Room placement” in a new workspace in demo-api? It will read the feature’s wiki page to plan and work in GitLab.')
    assert.deepEqual(requests.filter((r: any) => r.name === 'dash.startFeatureAgent').map((r: any) => r.input), [{ projectId: p.id, feature: ROOM_URL, orcaProjectId: 'repo:2' }])
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([], [], [orcaProject('repo:1', 'demo-app'), orcaProject('repo:2', 'demo-api')]),
    respond: (name) => (name === 'dash.startFeatureAgent' ? { started: true } : undefined)
  })
})

const twoRepos = () => {
  const { d, p } = demoProject()
  store.ops.updateProject(d, { id: p.id, patch: { repos: [{ orcaProjectId: 'repo:2', gitlabUrl: GL_API }] } })
  return { d, p }
}
const twoOrcaProjects = [orcaProject('repo:1', 'demo-app'), orcaProject('repo:2', 'demo-api')]

test('a start that fails after the repository dialog shows the error', async () => {
  const { d, p } = twoRepos()
  await withApp(d, async ({ document, win }: any) => {
    await tick()
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    submitDialog(document, win)
    await waitFor(() => document.querySelector('#toast').textContent.includes('Orca refused the workspace'), 'the error toast')
    assert.equal(document.querySelector('#dlg').open, false)
    assert.equal(document.querySelector('[data-act=feature-start]').disabled, false)
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([], [], twoOrcaProjects),
    respond: (name) => { if (name === 'dash.startFeatureAgent') throw new Error('Orca refused the workspace') }
  })
})

test('the repository dialog looks at the row again: a new workspace wins, a row that cannot start stops', async () => {
  const { d, p } = twoRepos()
  const opts: AppOpts = {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([], [], twoOrcaProjects),
    respond: (name) => (name === 'dash.startFeatureAgent' ? { started: true } : undefined)
  }
  await withApp(d, async ({ document, win, requests, confirms, emit }: any) => {
    await tick()
    const starts = () => requests.filter((r: any) => r.name === 'dash.startFeatureAgent')
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    opts.orca = snapshot([workspace('ws-new', 'feat/room', null, 'repo:2')], [], twoOrcaProjects)
    emit('orca.changed', { at: Date.now() })
    await waitFor(() => Boolean(document.querySelector('[data-act=ws-open][data-id=ws-new]')), 'the new workspace')
    submitDialog(document, win)
    await tick()
    await tick()
    assert.equal(confirms[0], 'Start an agent on “Room placement” in ws-new? It will read the feature’s wiki page to plan and work in GitLab.')
    assert.deepEqual(starts().map((r: any) => r.input), [{ projectId: p.id, feature: ROOM_URL }])
    // Now the workspace's agent is busy: the row can no longer start.
    opts.orca = snapshot([], [], twoOrcaProjects)
    emit('orca.changed', { at: Date.now() })
    await waitFor(() => !document.querySelector('[data-act=ws-open]'), 'the workspace to go')
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    opts.orca = snapshot([workspace('ws-busy', 'feat/room', 'working', 'repo:2')], [], twoOrcaProjects)
    emit('orca.changed', { at: Date.now() })
    await waitFor(() => !document.querySelector('[data-act=feature-start]'), 'Start agent to go')
    submitDialog(document, win)
    await tick()
    await tick()
    assert.equal(document.querySelector('#toast').textContent, 'This feature can no longer be started here. Check its row.')
    assert.equal(confirms.length, 1)
    assert.equal(starts().length, 1)
  }, opts)
})

test('Start agent is disabled while its start is pending', async () => {
  const { d, p } = demoProject()
  const pending = deferred()
  await withApp(d, async ({ document, requests }: any) => {
    await tick()
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.equal(document.querySelector('[data-act=feature-start]').disabled, true)
    document.querySelector('[data-act=feature-start]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'dash.startFeatureAgent').length, 1)
    pending.resolve({ started: true })
    await tick()
    await tick()
    assert.equal(document.querySelector('[data-act=feature-start]').disabled, false)
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([workspace('ws1', 'feat/room', 'done')]),
    respond: (name) => (name === 'dash.startFeatureAgent' ? pending.promise : undefined)
  })
})

test('Resume asks first; declining sends nothing', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document, requests, confirms, answerConfirm }: any) => {
    await tick()
    answerConfirm(false)
    document.querySelector('[data-act=agent-resume]').click()
    await tick()
    assert.deepEqual(confirms, ['Resume the last agent session in ws1?'])
    assert.equal(requests.filter((r: any) => r.name === 'dash.resumeAgent').length, 0)
    assert.equal(document.querySelector('[data-act=agent-resume]').disabled, false)
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([workspace('ws1', 'feat/room', 'done')], [session('ws1')])
  })
})

test('Resume sends one request and is disabled while pending', async () => {
  const { d, p } = demoProject()
  const pending = deferred()
  await withApp(d, async ({ document, requests, confirms }: any) => {
    await tick()
    const resume = () => document.querySelector('[data-act=agent-resume]')
    resume().click()
    resume().click()
    await tick()
    assert.equal(resume().disabled, true)
    resume().click()
    await tick()
    assert.deepEqual(requests.filter((r: any) => r.name === 'dash.resumeAgent').map((r: any) => r.input), [{ workspaceId: 'ws1' }])
    assert.equal(confirms.length, 1, 'asked once; the other clicks found it pending')
    pending.resolve({ started: true })
    await tick()
    await tick()
    assert.equal(resume().disabled, false)
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: parseFeatures(roomPage()) }),
    orca: snapshot([workspace('ws1', 'feat/room', 'done')], [session('ws1')]),
    respond: (name) => (name === 'dash.resumeAgent' ? pending.promise : undefined)
  })
})

test('merged, released and done features offer no Start agent; unlisted workspaces offer Open and Resume only', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document, requests, confirms }: any) => {
    await tick()
    const acts = (tr: any) => [...tr.querySelectorAll('td.actions [data-act]')].map((b: any) => b.dataset.act)
    assert.deepEqual(acts(rowNamed(document, 'Splash screen')), [], 'done and released')
    assert.deepEqual(acts(rowNamed(document, 'Room placement')), [], 'merge request merged')
    assert.deepEqual(acts(rowNamed(document, 'Score logging')), ['feature-start'])
    const unlisted = [...document.querySelectorAll('table.features')].find((t: any) => t.querySelector('caption').textContent.includes('Workspaces not on the Features page')) as any
    assert.ok(unlisted)
    const row = unlisted.querySelector('tbody tr')
    assert.equal(row.querySelector('td.name').textContent.trim(), '—')
    assert.deepEqual(acts(row), ['ws-open', 'agent-resume'])
    row.querySelector('[data-act=agent-resume]').click()
    await tick()
    assert.deepEqual(confirms, ['Resume the last agent session in ws-other?'])
    assert.deepEqual(requests.filter((r: any) => r.name === 'dash.resumeAgent').map((r: any) => r.input), [{ workspaceId: 'ws-other' }])
    assert.match(document.querySelector('#toast').textContent, /already running/)
  }, {
    view: 'project', projectId: p.id, features: featuresResult(),
    orca: snapshot([workspace('ws-other', 'feat/other', 'done')], [session('ws-other')]),
    work: { mergeRequests: [mergeRequest({ iid: 3, state: 'merged', sourceBranch: 'claude/x' })], errors: [] },
    respond: (name) => (name === 'dash.resumeAgent' ? { started: false, message: 'That session is already running.' } : undefined)
  })
})

test('plan features from notes confirms then asks the worker', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document, requests, confirms, answerConfirm }: any) => {
    await tick()
    const plans = () => requests.filter((r: any) => r.name === 'dash.planFeatures')
    answerConfirm(false)
    document.querySelector('[data-act=features-plan]').click()
    await tick()
    assert.equal(plans().length, 0)
    assert.equal(confirms[0], 'Start an agent to turn this project’s wiki meeting notes into features? It lists its proposed changes and waits for your go-ahead before writing to the wiki.')
    answerConfirm(true)
    document.querySelector('[data-act=features-plan]').click()
    await tick()
    assert.deepEqual(plans().map((r: any) => r.input), [{ projectId: p.id }])
  }, { view: 'project', projectId: p.id, features: featuresResult(), orca: snapshot([]), respond: (name) => (name === 'dash.planFeatures' ? { started: true } : undefined) })
  const unlinked = demoProject({ orcaProjectId: null })
  await withApp(unlinked.d, async ({ document }: any) => {
    await tick()
    assert.equal(document.querySelector('[data-act=features-plan]'), null, 'no plan button without a linked Orca project')
    assert.ok(document.querySelector('#root').textContent.includes('Link this project to an Orca project to see workspaces and agents.'))
  }, { view: 'project', projectId: unlinked.p.id, features: featuresResult(), orca: snapshot([]) })
})

test('without a wiki copy the page still lists the project\'s workspaces', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document }: any) => {
    await tick()
    assert.ok(document.querySelector('#root').textContent.includes('Set DASH_OUTLINE_TOKEN'))
    const captions = [...document.querySelectorAll('table.features caption')].map((c: any) => c.textContent.trim())
    assert.deepEqual(captions, ['Workspaces not on the Features page'])
    assert.ok(document.querySelector('table.features tbody tr').textContent.includes('feat/side'))
  }, {
    view: 'project', projectId: p.id,
    features: featuresResult({ groups: [], fetchedAt: null, needsToken: true, error: 'Set DASH_OUTLINE_TOKEN to an Outline API key to read the Features page.' }),
    orca: snapshot([workspace('ws-side', 'feat/side')])
  })
})

test('a failing GitLab repository shows a notice and keeps the rows', async () => {
  const { d, p } = demoProject()
  const error = 'https://gitlab.com/example/api: GitLab returned HTTP 404 …'
  const base: AppOpts = { view: 'project', projectId: p.id, features: featuresResult({ groups: parseFeatures(roomPage()) }), orca: snapshot([workspace('ws1', 'feat/room')]) }
  await withApp(d, async ({ document }: any) => {
    await tick()
    assert.ok(document.querySelector('#root').textContent.includes(`Merge requests: ${error}`))
    assert.ok(document.querySelector('table.features tbody tr').textContent.includes('feat/room'))
  }, { ...base, work: { mergeRequests: [], errors: [error] } })
  await withApp(d, async ({ document }: any) => {
    await tick()
    await tick()
    assert.ok(document.querySelector('#root').textContent.includes('Merge requests: GitLab is down'))
    assert.ok(document.querySelector('table.features tbody tr').textContent.includes('feat/room'))
  }, { ...base, respond: (name) => { if (name === 'dash.projectWork') throw new Error('GitLab is down') } })
})

test('wiki behind is marked with its reason', async () => {
  const { d, p } = demoProject()
  await withApp(d, async ({ document }: any) => {
    await tick()
    const badge = document.querySelector('table.features tbody tr .wiki-behind')
    assert.ok(badge)
    assert.equal(badge.textContent.trim(), 'wiki behind')
    assert.equal(badge.getAttribute('title'), 'The wiki says idea, but work has started.')
  }, { view: 'project', projectId: p.id, features: featuresResult({ groups: parseFeatures(roomPage('💡')) }), orca: snapshot([workspace('ws1', 'feat/room')]) })
})

test('names and branches from the wiki are escaped', async () => {
  const { d, p } = demoProject()
  const evil = '<img src=x onerror=1>'
  await withApp(d, async ({ document }: any) => {
    await tick()
    assert.equal(document.querySelectorAll('#root img, #root [onerror]').length, 0)
    const row = document.querySelector('table.features tbody tr')
    assert.equal(row.querySelector('td.name').textContent.trim(), evil)
    assert.ok(row.querySelector('td.work').textContent.includes('feat/<b>x</b>'))
  }, { view: 'project', projectId: p.id, features: featuresResult({ groups: parseFeatures(roomPage('🔧', `**${evil}**`, 'feat/<b>x</b>')) }), orca: snapshot([]) })
})

test('project page empty and error states', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Demo' })
  const cases: [any, string][] = [
    [{ ...featuresResult(), page: null, title: null, groups: [], fetchedAt: null }, 'No Features page linked'],
    [featuresResult({ stale: true, error: 'The wiki refused the token: check DASH_OUTLINE_TOKEN.' }), 'Showing the copy from'],
    [featuresResult({ groups: [] }), 'No feature lines found on Features'],
    [featuresResult({ groups: [], fetchedAt: null, needsToken: true, error: 'Set DASH_OUTLINE_TOKEN to an Outline API key to read the Features page.' }), 'DASH_OUTLINE_TOKEN'],
    [featuresResult({ stale: true, needsToken: true, error: 'Set DASH_OUTLINE_TOKEN to an Outline API key to read the Features page.' }), 'Showing the copy from']
  ]
  for (const [features, text] of cases) {
    await withApp(d, async ({ document, requests }: any) => {
      await tick()
      const root = document.querySelector('#root').textContent
      assert.ok(root.includes(text), text)
      assert.ok(root.includes('Link this project to an Orca project to see workspaces and agents.'))
      assert.equal(requests.filter((r: any) => r.name === 'dash.projectWork').length, 1)
      if (features.stale) assert.equal(document.querySelectorAll('table.features').length, 2)
      if (features.stale) assert.deepEqual([...document.querySelector('table.features').querySelectorAll('thead th')].map((c: any) => c.textContent.trim()),
        ['Feature', 'Work', 'Issue', 'Agent', 'Actions'], 'no Merge request column without a GitLab repository')
    }, { view: 'project', projectId: p.id, features, work: { mergeRequests: [], errors: [] } })
  }
  await withApp(d, async ({ document }: any) => {
    await tick()
    assert.ok(document.querySelector('#root').textContent.includes('This project no longer exists.'))
  }, { view: 'project', projectId: 'proj_missing', features: featuresResult() })
})

test('project editor saves the Features page link', async () => {
  const d = store.emptyData()
  store.ops.addProject(d, { name: 'Demo' })
  await withApp(d, async ({ document, data, win }: any) => {
    document.querySelector('[data-act=project-edit]').click()
    document.querySelector('#p-features').value = featuresPage
    const form = document.querySelector('#dlg form')
    form.dispatchEvent(new win.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[value=save]') }))
    await tick()
    await tick()
    assert.equal(data.projects[0].featuresPage, featuresPage)
  })
})

const sendEditor = async (document: any, win: any) => {
  submitDialog(document, win)
  await tick()
  await tick()
}
const updates = (requests: any[]) => requests.filter((r: any) => r.name === 'dash.op' && r.input.op === 'updateProject').map((r: any) => r.input.args.patch)

test('project editor adds and removes repositories and saves the meeting notes link', async () => {
  const { d } = demoProject()
  const notes = 'https://wiki.appitech.hevs.ch/doc/meetings-AbCdE12345'
  await withApp(d, async ({ document, win, data, requests }: any) => {
    document.querySelector('[data-act=project-edit]').click()
    assert.equal(document.querySelectorAll('#dlg [name=repoOrca]').length, 0)
    document.querySelector('#dlg [data-repo-add]').click()
    document.querySelector('#dlg [data-repo-add]').click()
    assert.equal(document.querySelectorAll('#dlg [name=repoOrca]').length, 2)
    // An empty row is not sent.
    document.querySelectorAll('#dlg [name=repoOrca]')[0].value = 'repo:2'
    document.querySelectorAll('#dlg [name=repoGitlab]')[0].value = GL_API
    document.querySelector('#p-notes').value = notes
    await sendEditor(document, win)
    assert.deepEqual(updates(requests)[0].repos, [{ orcaProjectId: 'repo:2', gitlabUrl: GL_API }])
    assert.equal(updates(requests)[0].meetingNotes, notes)
    assert.deepEqual(data.projects[0].repos, [{ orcaProjectId: 'repo:2', gitlabUrl: GL_API }])
    document.querySelector('[data-act=project-edit]').click()
    assert.equal(document.querySelectorAll('#dlg [name=repoOrca]').length, 1)
    assert.equal(document.querySelector('#dlg [name=repoGitlab]').value, GL_API)
    document.querySelector('#dlg [data-repo-remove]').click()
    await sendEditor(document, win)
    assert.deepEqual(updates(requests)[1].repos, [])
    assert.deepEqual(data.projects[0].repos, [])
    assert.equal(data.projects[0].meetingNotes, notes)
  }, { orca: snapshot([], [], twoOrcaProjects) })
})

test('an Orca project linked as an additional repository is not offered as new', async () => {
  const { d } = twoRepos()
  store.ops.addProject(d, { name: 'Other', orcaProjectId: 'repo:3' })
  const projects = [...twoOrcaProjects, orcaProject('repo:3', 'demo-web'), orcaProject('repo:4', 'demo-cli')]
  await withApp(d, async ({ document }: any) => {
    assert.ok(!document.querySelector('[data-act=discover-add][data-id="repo:1"]'))
    assert.ok(!document.querySelector('[data-act=discover-add][data-id="repo:2"]'))
    assert.ok(!document.querySelector('[data-act=discover-add][data-id="repo:3"]'))
    assert.ok(document.querySelector('[data-act=discover-add][data-id="repo:4"]'))
    // The editor leaves out Orca projects of other dashboard projects, but keeps its own.
    document.querySelector('[data-act=project-edit][data-id="' + d.projects[0].id + '"]').click()
    document.querySelector('#dlg [data-repo-add]').click()
    const offered = [...document.querySelectorAll('#dlg [name=repoOrca]')].pop().querySelectorAll('option')
    assert.deepEqual([...offered].map((o: any) => o.value), ['', 'repo:1', 'repo:2', 'repo:4'])
  }, { orca: snapshot([], [], projects) })
})

test('a project card shows an agent working in any of its repositories', async () => {
  const { d } = twoRepos()
  await withApp(d, async ({ document }: any) => {
    assert.ok(document.querySelector('.card .live').textContent.includes('Agent working'))
  }, { orca: snapshot([workspace('ws2', 'feat/x', 'working', 'repo:2')], [], twoOrcaProjects) })
  await withApp(d, async ({ document }: any) => {
    assert.equal(document.querySelector('.card .live'), null)
  }, { orca: snapshot([workspace('ws2', 'feat/x', 'idle', 'repo:2')], [], twoOrcaProjects) })
})

test('a partly failed sync says which repository failed', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Demo', gitlabUrl: GL, repos: [{ orcaProjectId: null, gitlabUrl: GL_API }] })
  await withApp(d, async ({ document, requests }: any) => {
    document.querySelector('[data-act=gitlab-sync]').click()
    await waitFor(() => document.querySelector('#toast').textContent !== '', 'the sync toast')
    assert.equal(document.querySelector('#toast').textContent, `Synced, but 1 of 2 repositories failed: ${GL_API}: GitLab returned HTTP 404`)
    assert.deepEqual(requests.filter((r: any) => r.name === 'dash.syncGitlab').map((r: any) => r.input), [{ projectId: p.id }])
  }, { respond: (name) => name === 'dash.syncGitlab' ? { added: 1, updated: 0, failed: [{ url: GL_API, message: `${GL_API}: GitLab returned HTTP 404` }] } : undefined })
})

test('the project card names each repository the last sync could not read', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Demo', gitlabUrl: GL, repos: [{ orcaProjectId: null, gitlabUrl: GL_API }] })
  p.gitlabLastSyncedAt = Date.now() - 60_000
  p.gitlabSyncFailed = [{ url: GL_API, message: 'GitLab returned <b>HTTP 500</b> for gitlab.com.' }]
  await withApp(d, async ({ document }: any) => {
    const card = document.querySelector('.card')
    assert.ok(card.textContent.includes('Last synced'))
    const lines = [...card.querySelectorAll('.sync-failed')].map((el: any) => el.textContent.trim())
    assert.deepEqual(lines, [`Could not sync ${GL_API}: GitLab returned <b>HTTP 500</b> for gitlab.com.`])
    assert.equal(card.querySelectorAll('b').length, 0)
  })
  p.gitlabSyncFailed = []
  await withApp(d, async ({ document }: any) => {
    assert.equal(document.querySelectorAll('.card .sync-failed').length, 0)
  })
})

test('saving the editor untouched keeps stored repositories, even when Orca does not list them', async () => {
  for (const orca of [snapshot([], [], twoOrcaProjects), snapshot([], [], [])]) {
    const { d } = demoProject()
    const repos = [{ orcaProjectId: 'repo:2', gitlabUrl: GL_API }, { orcaProjectId: 'repo:9', gitlabUrl: null }]
    store.ops.updateProject(d, { id: d.projects[0].id, patch: { repos } })
    await withApp(d, async ({ document, win, requests }: any) => {
      document.querySelector('[data-act=project-edit]').click()
      await sendEditor(document, win)
      const patch = updates(requests)[0]
      assert.deepEqual(patch.repos, repos)
      assert.equal(patch.orcaProjectId, 'repo:1')
    }, { orca })
  }
})

function epicsProject(states: Record<string, string | undefined>, current: string) {
  const { d, p } = demoProject()
  const names = Object.keys(states).sort()
  p.gitlabEpics = names.map((name, i) => ({ key: 'gitlab.com/' + (i + 1), title: name, label: name,
    url: 'https://gitlab.com/groups/example/-/epics/' + (i + 1), ...(states[name] ? { state: states[name] } : {}) }))
  p.phases = names
  p.phase = current
  return { d, p }
}
const texts = (nodes: any) => [...nodes].map((n: any) => n.textContent.replace(/\s+/g, ' ').trim())

test('closed epics fold away on the project page, but never their open issues', async () => {
  const { d, p } = epicsProject({ Archive: 'closed', Build: undefined, Pilot: 'closed' }, 'Build')
  store.ops.addTask(d, { title: 'Pilot follow-up', projectId: p.id, phase: 'Pilot' })
  store.ops.addTask(d, { title: 'Build the room', projectId: p.id, phase: 'Build' })
  await withApp(d, async ({ document }) => {
    const plan = document.querySelector('.phase-plan')
    assert.deepEqual(texts(plan.querySelectorAll('ol > li')), ['Build (current)'])
    const folded = plan.querySelector('details.closed-epics')
    assert.equal(folded.open, false)
    assert.equal(folded.querySelector('summary').textContent.trim(), 'Closed (2)')
    assert.deepEqual(texts(folded.querySelectorAll('li a')), ['Archive', 'Pilot'])

    const tasks = document.querySelector('#project-tasks')
    const heads = [...tasks.querySelectorAll('.group-head')]
    assert.deepEqual(heads.map((h: any) => h.querySelector('span').textContent.trim()), ['Build', 'Pilot', 'Unassigned'])
    assert.ok(heads[1].textContent.includes('closed in GitLab'))
    assert.ok(!heads[0].textContent.includes('closed in GitLab'))
    const closed = tasks.querySelector('details.closed-epics')
    assert.equal(closed.querySelector('summary').textContent.trim(), 'Closed (1)')
    assert.deepEqual(texts(closed.querySelectorAll('li a')), ['Archive'])
    assert.ok(!closed.textContent.includes('Pilot follow-up'))
    assert.ok(tasks.textContent.includes('Pilot follow-up'))
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('a closed current epic keeps its mark in the folded group, and all-closed epics leave no empty list', async () => {
  const { d, p } = epicsProject({ Archive: 'closed', Build: 'closed', Pilot: 'closed' }, 'Pilot')
  await withApp(d, async ({ document }) => {
    const plan = document.querySelector('.phase-plan')
    assert.equal(plan.querySelector('ol') === null, true)
    assert.equal(plan.querySelector('details.closed-epics summary').textContent.trim(), 'Closed (3)')
    const current = plan.querySelector('details.closed-epics [aria-current=step]')
    assert.ok(current.textContent.includes('Pilot'))
    assert.ok(current.textContent.includes('(current)'))
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('projects with local phases show every phase as before', async () => {
  const { d, p } = demoProject({ gitlabUrl: null, phase: 'Build', phases: ['Build', 'Test'] })
  store.ops.addTask(d, { title: 'Try it', projectId: p.id, phase: 'Test' })
  await withApp(d, async ({ document }) => {
    assert.equal(document.querySelectorAll('.phase-plan ol > li').length, 2)
    assert.equal(document.querySelector('details.closed-epics') === null, true)
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})

test('opened Closed groups stay open when the project page refreshes', async () => {
  const { d, p } = epicsProject({ Archive: 'closed', Build: undefined }, 'Build')
  await withApp(d, async ({ document, emit }: any) => {
    const header = () => document.querySelector('.phase-plan details.closed-epics')
    const card = () => document.querySelector('#project-tasks details.closed-epics')
    const before = header()
    header().open = true
    card().open = true
    emit('orca.changed', { at: Date.now() })
    await waitFor(() => header() !== before, 'the page to redraw')
    assert.equal(header().open, true)
    assert.equal(card().open, true)
  }, { view: 'project', projectId: p.id, features: featuresResult() })
})
