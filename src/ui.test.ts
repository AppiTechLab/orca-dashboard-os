import fs from 'node:fs'
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { start, toJson } from '../ui/app'
import * as store from '../lib/store.mjs'
import { parseFeatures } from '../lib/outline.mjs'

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

async function withApp(data: any, run: (ctx: any) => Promise<void>, opts: { view?: 'full' | 'project'; projectId?: string; features?: any } = {}) {
  const win = new Window({ url: 'https://dashboard.test' })
  const keys = ['window', 'document', 'CSS', 'FormData', 'AbortController', 'matchMedia', 'orca']
  const saved = keys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k))
  const requests: { name: string; input: any }[] = []
  let failWrites = false
  const globals: Record<string, any> = {
    window: win, document: win.document, CSS: win.CSS, FormData: win.FormData,
    AbortController: win.AbortController, matchMedia: win.matchMedia.bind(win),
    orca: { host: { call: async (name: string, input: any) => { requests.push({ name, input }); return { opened: true } } }, plugin: {
      on: () => ({ dispose() {} }),
      request: async (name: string, input: any) => {
        assertJson(input)
        requests.push({ name, input })
        if (name === 'dash.get') return { data: structuredClone(data), file: '/temporary-ui-fixture/dashboard.json', orca: { projects: [], workspaces: [], sessions: [], errors: [] } }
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
  const dispose = start(opts.view ?? 'full', opts.projectId ? { projectId: opts.projectId } : undefined)
  try {
    await tick()
    await run({ document: win.document, win, data, requests, failWrites: () => { failWrites = true } })
  } finally {
    dispose()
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

test('project page shows header and grouped feature rows', async () => {
  const d = store.emptyData()
  const p = store.ops.addProject(d, { name: 'Demo', phase: 'Build', goal: 'Ship the first room', featuresPage, gitlabUrl: 'https://gitlab.com/example/demo-app' })
  store.ops.addTask(d, { title: 'Done one', projectId: p.id, status: 'done' })
  store.ops.addTask(d, { title: 'Open one', projectId: p.id })
  await withApp(d, async ({ document, requests }: any) => {
    await tick()
    const header = document.querySelector('.project-head').textContent
    for (const text of ['Demo', 'Build', 'Ship the first room', '1/2', 'Open one']) assert.ok(header.includes(text), text)
    assert.equal(document.querySelector('#capture'), null)
    assert.deepEqual([...document.querySelectorAll('table.features caption .group-title')].map((c: any) => c.textContent.trim()),
      ['demo-app 0.1 · due 2027-01-15', 'Not planned yet'])
    const first = document.querySelector('table.features tbody tr')
    const cells = [...first.querySelectorAll('td')].map((c: any) => c.textContent.trim())
    assert.deepEqual(cells, ['🔀', 'Room placement', 'branch claude/x, merged into main', '#1'])
    assert.ok(document.querySelector('table.features tbody tr:last-child').classList.contains('done'))
    first.querySelector('a[data-act=wiki-open]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'dash.openWiki')[0].input.url, 'https://wiki.appitech.hevs.ch/doc/room-placement-AbCdE12345')
    first.querySelector('a[data-act=external-link]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'shell.openExternal')[0].input.url, 'https://gitlab.com/example/demo-app/-/work_items/1')
    const before = requests.filter((r: any) => r.name === 'dash.projectFeatures').length
    document.querySelector('[data-act=features-refresh]').click()
    await tick()
    assert.equal(requests.filter((r: any) => r.name === 'dash.projectFeatures').length, before + 1)
  }, { view: 'project', projectId: p.id, features: featuresResult() })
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
    await withApp(d, async ({ document }: any) => {
      await tick()
      assert.ok(document.querySelector('#root').textContent.includes(text), text)
      if (features.stale) assert.equal(document.querySelectorAll('table.features').length, 2)
    }, { view: 'project', projectId: p.id, features })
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
