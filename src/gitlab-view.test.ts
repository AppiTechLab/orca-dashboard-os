import { test, assert } from 'orca/testing'
import { gitlabView } from '../lib/gitlab-view.mjs'

test('read-only GitLab view uses remote fields, excludes removed issues, and preserves local records', () => {
  const url = 'https://gitlab.example/team/repo'
  const issue = { id: 4, iid: 2, linkedProject: 'p', url: url + '/-/issues/2', state: 'opened', assignee: 'me',
    title: 'Remote title', updatedAt: 40, labels: ['idea'], epicKey: 'instance/1' }
  const data = {
    projects: [{ id: 'local' }, { id: 'p', gitlabUrl: url, gitlabIssueIds: { [url]: [4] }, gitlabEpics: [{ key: 'instance/1', label: 'Pilot' }] }],
    tasks: [{ id: 'local' }, { id: 't', title: 'Local override', gitlab: issue }, { id: 'gone', gitlab: { ...issue, id: 5 } }]
  }
  const view = gitlabView(data)
  assert.deepEqual(view.tasks.map((t: any) => [t.title, t.phase, t.focus]), [['Remote title', 'Pilot', true]])
  assert.equal(view.ideas[0].text, 'Remote title')
  assert.equal(view.projects.length, 1)
  assert.equal(data.tasks[1].title, 'Local override')
})

test('the GitLab view carries when and by whom an issue was closed', () => {
  const url = 'https://gitlab.example/team/repo'
  const base = { linkedProject: 'p', url: url + '/-/issues/1', assignee: 'me', title: 'x', updatedAt: 40 }
  const data = {
    projects: [{ id: 'p', gitlabUrl: url }],
    tasks: [
      { id: 'closed', doneAt: 50, gitlab: { ...base, id: 1, iid: 1, state: 'closed', closedBy: 'bob' } },
      { id: 'reopened', doneAt: 30, gitlab: { ...base, id: 2, iid: 2, state: 'opened' } }
    ]
  }
  const [closed, reopened] = gitlabView(data).tasks
  assert.equal(closed.doneAt, 50)
  assert.equal(closed.closedBy, 'bob')
  assert.equal(reopened.doneAt, null)
})

test('the GitLab username setting decides which issues are mine', () => {
  const url = 'https://gitlab.example/team/repo'
  const issue = (id: number, over: any) => ({ id, iid: id, linkedProject: 'p', url: `${url}/-/issues/${id}`, state: 'opened', title: 'i' + id, updatedAt: 40, ...over })
  const data = {
    projects: [{ id: 'p', gitlabUrl: url }],
    tasks: [
      { id: 'a', gitlab: issue(1, { assignees: ['widmera'], assignee: '@widmera' }) },
      { id: 'b', gitlab: issue(2, { assignees: ['bob', 'Widmera'], assignee: '@bob' }) },
      { id: 'c', gitlab: issue(3, { assignees: ['bob'], assignee: 'me' }) },
      { id: 'd', gitlab: issue(4, { assignee: 'me' }) },
      { id: 'e', gitlab: issue(5, { assignees: ['widmera'], assignee: '@widmera', state: 'closed' }) },
      { id: 'f', gitlab: issue(6, { assignees: [], assignee: 'me' }) }
    ]
  }
  const mine = gitlabView(data, { me: ' @WidMera ' }).tasks
  assert.deepEqual(mine.map((t: any) => t.assignee), ['me', 'me', '@bob', 'me', 'me', 'Unassigned'])
  assert.deepEqual(mine.map((t: any) => t.focus), [true, true, false, true, false, false])
  const saved = ['@widmera', '@bob', 'me', 'me', '@widmera', 'me']
  assert.deepEqual(gitlabView(data, { me: '' }).tasks.map((t: any) => t.assignee), saved)
  assert.deepEqual(gitlabView(data).tasks.map((t: any) => t.assignee), saved)
  assert.equal(data.tasks[0].gitlab.assignee, '@widmera', 'saved data is untouched')
})
