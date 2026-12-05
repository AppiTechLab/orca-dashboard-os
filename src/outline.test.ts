import fs from 'node:fs'
import { assert, test } from 'orca/testing'
import { parseFeatures } from '../lib/outline.mjs'

const fixture = fs.readFileSync(new URL('./fixtures/features-page.md', import.meta.url), 'utf8')

test('parses groups, rows, links and descriptions from a Features page', () => {
  const groups = parseFeatures(fixture)
  assert.deepEqual(groups.map((g) => g.title), ['demo-app 0.1 · due 2027-01-15', 'Not planned yet'])
  const [planned, later] = groups
  assert.equal(planned.note, 'Milestone 0.1 — First playable room.')
  assert.equal(planned.noteUrl, 'https://gitlab.com/example/demo-app/-/milestones/1')
  assert.deepEqual(planned.features[0], {
    state: '🔀', name: 'Room placement', url: 'https://wiki.appitech.hevs.ch/doc/room-placement-AbCdE12345',
    description: 'branch claude/x, merged into main',
    issueUrl: 'https://gitlab.com/example/demo-app/-/work_items/1', issueLabel: '#1', done: false
  })
  assert.equal(planned.features[1].description, 'branch feat/score, logs to check — on a headset')
  assert.equal(planned.features[1].url, 'https://wiki.appitech.hevs.ch/doc/score-logging-BBBBBBBBBB')
  assert.equal(planned.features.at(-1)!.name, 'Splash screen')
  assert.equal(planned.features.at(-1)!.done, true)
  assert.equal(planned.features.at(-1)!.state, '🚀')
  assert.deepEqual(later.features.map((f) => [f.state, f.name, f.url, f.description]), [
    ['💡', 'CI pipeline', null, 'branch feat/ci'],
    ['💡', 'Hand tracking', null, '']
  ])
  const all = groups.flatMap((g) => g.features.map((f) => f.name))
  assert.ok(!all.includes('Not a row') && !all.some((n) => /headset/.test(n)))
})

test('a page without feature lines parses to no groups', () => {
  assert.deepEqual(parseFeatures('## Notes\n\n- [ ] just a todo\n'), [])
  assert.deepEqual(parseFeatures(''), [])
})
