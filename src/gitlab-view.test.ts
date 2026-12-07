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
