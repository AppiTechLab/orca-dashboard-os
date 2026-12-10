# Open and closed epics on the project page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The GitLab sync saves each epic's open/closed state, and the project page shows closed epics in a folded **Closed (n)** group apart from open ones.

**Architecture:** `lib/gitlab.mjs` keeps `state` on each epic record and looks up the state of parent epics that are not in the project's group list (`GET /groups/:group_id/epics/:iid`). `lib/epics.mjs` already copies every epic field into `project.gitlabEpics`, so `state` reaches the UI. `ui/project.ts` (header) and `ui/app.ts` (`projectOpenTasks`) split epics by `state === 'closed'`.

**Tech Stack:** TypeScript/ESM Orca plugin, `orca/testing` test runner with happy-dom, GitLab REST v4.

**Spec:** `docs/superpowers/specs/2026-12-10-epics-open-closed-design.md`

## Global Constraints

- An epic is closed only when GitLab says `state: 'closed'`. Missing or any other state counts as open.
- Projects without GitLab epics (local phases, `p.gitlabEpics` undefined) render exactly as today.
- A failed state lookup never fails the sync; it adds one `failed` entry whose message starts with `Epic states: `.
- Open issues are never inside a folded group.
- Run tests with `npm test` (= `orca plugin test . --json`) and `npm run typecheck`. On this Windows machine 4–5 symlink tests fail with `EPERM` before any change; that is the baseline, not a regression.
- Commits follow the lab convention: plain-language title; behaviour changes end with `Changelog: added` before the `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line.

## Review Focus

- **Closed current epic:** the project's current epic is closed in GitLab → it appears in the folded group and keeps its "(current)" mark. Test in Task 2.
- **Closed epic with open issues:** stays among the open sections of **Open tasks** with a "closed in GitLab" tag, never folded. Test in Task 2.
- **Parent epic without `group_id`** (older data, test fixtures): no lookup request, state stays unknown (open), no `failed` entry. Covered by the existing epic test in Task 1 still passing unchanged.
- **Group list failed this sync:** lookups are decided against the cached group list (`group ?? cached`), so epics already known from the cache are not looked up again. Test in Task 1.
- **All epics closed:** header shows no empty `<ol>`; only the folded group and the button. Test in Task 2.

---

### Task 1: The sync saves each epic's state

**Files:**
- Modify: `lib/gitlab.mjs` (`epicRecord` ~line 99, `syncGitlab` parent collection ~lines 139–152)
- Test: `src/gitlab.test.ts`

**Interfaces:**
- Produces: epic records in `project.epicCatalog[link].group|parents[]` and in `project.gitlabEpics[]` carry an optional `state: 'opened' | 'closed'` (absent when unknown). Task 2 reads `p.gitlabEpics[i].state`.

- [ ] **Step 1: Write the failing test** `'epics keep their GitLab state, and parent epics from other groups are looked up once'` in `src/gitlab.test.ts`. Fixture: group list returns `{ id: 1, iid: 1, title: 'Pilot', state: 'closed', web_url: … }`; issues return two issues whose `epic` is `{ id: 1, iid: 1, title: 'Pilot', url: '/groups/team/subgroup/-/epics/1', group_id: 50 }` and `{ id: 9, iid: 4, title: 'Research', url: '/groups/team/-/epics/4', group_id: 40 }`; `/api/v4/groups/40/epics/4` returns `{ id: 9, iid: 4, title: 'Research', state: 'opened', web_url: 'https://gitlab.example/groups/team/-/epics/4' }`. The fetcher records requested paths. Assertions:

```ts
const epics = store.read(dir).projects[0].gitlabEpics
assert.equal(epics.find((e: any) => e.title === 'Pilot').state, 'closed')
assert.equal(epics.find((e: any) => e.title === 'Research').state, 'opened')
assert.deepEqual(requested.filter((p) => /\/epics\/\d+$/.test(p)), ['/api/v4/groups/40/epics/4']) // Pilot is in the group list: no lookup
```

Then make `/groups/40/epics/4` answer HTTP 503 and sync again:

```ts
const result = await syncGitlab(dir, projectId, fetcher)
assert.equal(result.failed.length, 1)
assert.match(result.failed[0].message, /^Epic states: /)
assert.equal(store.read(dir).projects[0].gitlabEpics.find((e: any) => e.title === 'Research').state, undefined)
assert.equal(store.read(dir).tasks.length, 2) // issues still synced
```

Then make the group list answer 503 (lookup answering again) and sync: assert the only `/epics/\d+` request of that sync is `/api/v4/groups/40/epics/4` (Pilot comes from the cached group list) and `Pilot` is still `closed`.

- [ ] **Step 2: Run it and see it fail**

Run: `npm test`
Expected: the new test fails (`state` undefined); every other test as before.

- [ ] **Step 3: Implement**
  - `epicRecord(row, origin)`: add `state: row.state` to the returned object only when `row.state` is `'opened'` or `'closed'`.
  - New `async function readEpicState(conn, epic)` → `'opened' | 'closed'`: `get(new URL('/api/v4/groups/' + encodeURIComponent(epic.group_id) + '/epics/' + epic.iid, conn.url), conn.token, conn.fetcher)`, then `.json()`; throw `Error('GitLab returned an invalid epic')` unless `state` is `'opened'`/`'closed'`. Using `conn.fetcher` follows the glab fallback once `getFirst` has switched to it.
  - In `syncGitlab`, keep the raw `issue.epic` objects next to their records. After `group` is read, let `known = new Set((group ?? project.epicCatalog?.[link]?.group ?? []).map((e) => e.key))` (`project` is the copy `syncGitlab` already reads before the lock). For each parent with a `group_id` and whose key is not in `known`, call `readEpicState`; on success set `record.state`; collect failures and, if any, push one `{ url: link, message: 'Epic states: ' + firstError.message }` to `failed`.

- [ ] **Step 4: Run the tests**

Run: `npm test` and `npm run typecheck`
Expected: new test passes; the existing `'empty group epics, duplicate titles…'` test passes unchanged; only the baseline `EPERM` symlink tests fail.

- [ ] **Step 5: Commit**

```bash
git add lib/gitlab.mjs src/gitlab.test.ts
git commit -m "Save whether each GitLab epic is open or closed when syncing" -m "Changelog: added" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: The project page folds closed epics away

**Files:**
- Modify: `ui/project.ts` (`ProjectHeader.gitlabEpics` type line 23; phase plan lines 70–72)
- Modify: `ui/app.ts` (`projectOpenTasks` lines 312–324)
- Modify: `ui/styles.ts` (next to `.phase-plan` rules ~line 315)
- Modify: `README.md` (section *Project phases*, the **Open tasks** paragraph ~line 131)
- Test: `src/ui.test.ts`

**Interfaces:**
- Consumes: `p.gitlabEpics: { key, title, label, url, state? }[]` from Task 1.
- `ProjectHeader.gitlabEpics` becomes `{ label: string; url: string | null; state?: string }[]`.

- [ ] **Step 1: Write the failing tests** in `src/ui.test.ts`, using `demoProject()` with `p.gitlabEpics` set to three epics: `Build` (no state, current), `Pilot` (`state: 'closed'`), `Archive` (`state: 'closed'`), `p.phases = ['Archive', 'Build', 'Pilot']`; one open task in `Pilot`, one open task in `Build`. Render with `{ view: 'project', projectId: p.id, features: featuresResult() }`.

  `'closed epics fold away on the project page, but never their open issues'`. The header has no tasks, so there a closed epic is folded even when it has open issues:

```ts
const plan = document.querySelector('.phase-plan')
assert.deepEqual([...plan.querySelectorAll('ol > li')].map((li: any) => li.textContent.trim()), ['Build (current)'])
const folded = plan.querySelector('details.closed-epics')
assert.equal(folded.open, false)
assert.equal(folded.querySelector('summary').textContent.trim(), 'Closed (2)')
assert.deepEqual([...folded.querySelectorAll('li a')].map((a: any) => a.textContent.trim()), ['Archive', 'Pilot'])
```

  In **Open tasks** (`#project-tasks`): section heads, in order, are `Build`, `Pilot`, `Unassigned`; the `Pilot` head contains `closed in GitLab`; the `Pilot` task row is outside any `details.closed-epics`; `#project-tasks details.closed-epics summary` reads `Closed (1)` and lists only `Archive`.

  `'a closed current epic keeps its mark in the folded group, and all-closed epics leave no empty list'`: all three epics `state: 'closed'`, `p.phase = 'Pilot'`, no tasks. Assert `.phase-plan ol` is `null`, `details.closed-epics summary` reads `Closed (3)`, and the `Pilot` item contains `(current)` and `aria-current="step"`.

  `'projects with local phases show every phase as before'`: `demoProject({ gitlabUrl: null, phase: 'Build', phases: ['Build', 'Test'] })` → `.phase-plan ol > li` count 2, no `details.closed-epics` anywhere.

- [ ] **Step 2: Run them and see them fail**

Run: `npm test`
Expected: the three new tests fail (no `details.closed-epics`); others as before.

- [ ] **Step 3: Implement**
  - `ui/project.ts`: `closed = new Set(p.gitlabEpics?.filter((e) => e.state === 'closed').map((e) => e.label))`. Render the existing `<li>` markup (link, `aria-current`, "(current)") through one local function for both lists. Open phases go in the existing `<ol aria-label="Project phases">` (omit the `<ol>` when empty). Closed ones go in `<details class="closed-epics"><summary>Closed (n)</summary><ul>…</ul></details>` after it, before the button. No `details` when none are closed.
  - `ui/app.ts` `projectOpenTasks`: same `closed` set from `p.gitlabEpics`. Sections in this order: phases not closed, plus closed phases that have open tasks (their head gets `<span class="tag">closed in GitLab</span>` after the count); then **Unassigned**; then, if other closed phases remain, `<details class="group closed-epics"><summary>Closed (n)</summary><ul class="list">` with one `<li class="row">` per epic holding `<a data-act="external-link" href="…">label</a>` (plain text when it has no URL). Keep the **Add task** button on the visible sections only.
  - `ui/styles.ts`: muted summary text for `details.closed-epics`, pointer cursor, items laid out like `.phase-plan li`; reuse existing tokens only.
  - `README.md`, after the **Open tasks** paragraph: "For GitLab projects, epics closed in GitLab sit in a folded **Closed** group, in the project page's epic list and in **Open tasks**. A closed epic that still has open issues stays in view, marked *closed in GitLab*. Epic states update with each GitLab sync."

- [ ] **Step 4: Run the tests**

Run: `npm test` and `npm run typecheck`
Expected: all new tests pass; the existing epic tests (`'linked projects open epic links…'`, phase editor tests) pass unchanged; only baseline `EPERM` failures.

- [ ] **Step 5: Look at it**

Only one copy of the plugin can run (they share a shortcut). Run `orca plugin disable appitechlab.dashboard-os`, `orca plugin enable local.dashboard-os`, `node bin/dash.mjs sync-gitlab --project careconverse`, then `orca plugin shot . --editor ~/orca/dashboard/projects/<careconverse launcher>.orcadash --out <scratchpad>/project.png`.
Expected: *Cost of running CareConverse* is in the folded **Closed (1)** group; the other three careconverse epics are open. Then switch back: `orca plugin disable local.dashboard-os`, `orca plugin enable appitechlab.dashboard-os`.

- [ ] **Step 6: Commit**

```bash
git add ui/project.ts ui/app.ts ui/styles.ts README.md src/ui.test.ts
git commit -m "Fold closed GitLab epics into their own group on the project page" -m "Changelog: added" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
