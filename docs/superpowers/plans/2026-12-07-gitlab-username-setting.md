# GitLab Username Setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each person set their GitLab username in Dashboard OS settings, so Focus shows the issues assigned to them, and add a Focus card to every project page.

**Architecture:** A new plugin setting `gitlabUser` is read by the worker on `dash.get` and passed to `gitlabView(data, { me })`, which re-derives each issue's `assignee` (and so `focus`) from the saved `gitlab.assignees` list. The UI is unchanged for the dashboard; the project page gets a Focus card built from the same `focus` flag.

**Tech Stack:** Orca plugin (TypeScript worker and UI, plain `.mjs` libs), `orca plugin test` (node test runner + happy-dom).

**Spec:** `docs/superpowers/specs/2026-12-07-gitlab-username-setting-design.md`

## Global Constraints

- Setting key `gitlabUser`, type string, default `""`, title *GitLab username*.
- Blank setting: behaviour unchanged (saved `assignee` is used as is).
- Saved data (`dashboard.json`) is never changed by this feature.
- Username match: trimmed, one leading `@` dropped, case-insensitive.
- Project page empty-state copy, exact: `No open GitLab issues assigned to you in this project.`
- Commit messages end with a `Changelog: added` trailer (behaviour change), then the `Co-Authored-By` line.

## Review Focus

- Setting typed as `@Widmera ` (leading `@`, capitals, trailing space) must still match `widmera`. → Task 1 test.
- An issue synced before `assignees` was saved (no array) must keep its saved `assignee`, not become Unassigned. → Task 1 test.
- A closed issue assigned to the setting user must not be focused. → Task 1 test.
- Changing the setting while a panel is open must refresh it (worker `configure()` on `settings.onDidChange` already posts `dash.changed`; the worker test checks the setting is read per `dash.get`). → Task 1 test.
- Project page Focus must not list another project's focused issues. → Task 2 test.

---

### Task 1: GitLab username setting drives "me"

**Files:**
- Modify: `orca-plugin.json` (`contributes.settings`)
- Modify: `lib/gitlab-view.mjs`, `lib/gitlab-view.d.mts`
- Modify: `src/worker.ts` (`dash.get` handler, ~line 265)
- Modify: `README.md` (GitLab section: one short paragraph on the setting)
- Test: `src/gitlab-view.test.ts`, `src/worker.test.ts`

**Interfaces:**
- Produces: `gitlabView(data: any, opts?: { me?: string | null }): any` — when `opts.me` normalises to a non-empty name, each task's `assignee` is `'me'` if `gitlab.assignees` contains it (case-insensitive), else `'@' + assignees[0]`, else `'Unassigned'`; tasks whose `gitlab.assignees` is not an array keep `gitlab.assignee`. `focus = assignee === 'me' && state === 'opened'`.

- [ ] **Step 1: Write the failing tests**

In `src/gitlab-view.test.ts`, test `the GitLab username setting decides which issues are mine`: one project, four opened issues and one closed:
  - A `assignees: ['widmera']`, saved `assignee: '@widmera'`
  - B `assignees: ['bob', 'Widmera']`, saved `'@bob'`
  - C `assignees: ['bob']`, saved `'me'`
  - D no `assignees` key, saved `'me'`
  - E closed, `assignees: ['widmera']`
  
  Assert with `gitlabView(data, { me: ' @WidMera ' })`: assignees `['me', 'me', '@bob', 'me', 'me']`, focus `[true, true, false, true, false]`.
  Assert with `gitlabView(data, { me: '' })` and `gitlabView(data)`: assignees equal the saved values `['@widmera', '@bob', 'me', 'me', <E's saved>]`.
  Assert an issue with `assignees: []` and `me` set gets `'Unassigned'`.

In `src/worker.test.ts`, test `dash.get marks issues assigned to the GitLab username setting as mine`: store a project with a GitLab URL and one task whose `gitlab` has `assignees: ['alice']`, `assignee: '@alice'`, `state: 'opened'`, matching `gitlabIssueIds`; `mockHost({ settings: { dataDir: dir, gitlabUser: 'alice' } })`; `dash.get` with `gitlabOnly: true` → that task has `assignee === 'me'` and `focus === true`. Then `settings.set('gitlabUser', '')` (as the dataDir test does) and `dash.get` again → `assignee === '@alice'`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: the two new tests fail (assignees unchanged / focus false).

- [ ] **Step 3: Implement**

- `lib/gitlab-view.mjs`: add the `opts` parameter and the rule above; keep the normaliser a small local function (`String(me ?? '').trim().replace(/^@/, '').toLowerCase()`).
- `lib/gitlab-view.d.mts`: update the signature.
- `src/worker.ts` `dash.get`: read `settings.gitlabUser` via `call('settings.get', {})` (string, else `''`) and pass `{ me }` to `gitlabView`. A settings read failure falls back to `''` (do not fail `dash.get`).
- `orca-plugin.json`: add after `agent`:
  `{ "key": "gitlabUser", "title": "GitLab username", "description": "Your GitLab username. Focus and the Mine filter show the issues assigned to it. Blank means the account the GitLab sync signs in with.", "type": "string", "default": "" }`
- `README.md`: after the Focus sentence at the top ("Focus shows open issues assigned to you…"), add that "you" is the *GitLab username* setting, or the account the sync signs in with when blank.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm run typecheck` then `npm test`
Expected: typecheck clean; only the 4 known Windows symlink tests fail (`EPERM`).

- [ ] **Step 5: Commit**

```bash
git add orca-plugin.json lib/gitlab-view.mjs lib/gitlab-view.d.mts src/worker.ts README.md src/gitlab-view.test.ts src/worker.test.ts
git commit   # "Show the issues assigned to the GitLab username set in Dashboard OS settings in Focus", trailer Changelog: added
```

### Task 2: Focus card on the project page

**Files:**
- Modify: `ui/app.ts` (`renderProjectPage`, ~line 370; new `projectFocusCard(p, i)` beside `recentWorkCard`)
- Modify: `README.md` (project page section: one line on the Focus card)
- Test: `src/ui.test.ts`

**Interfaces:**
- Consumes: `focus` on view tasks from Task 1 (`gitlabView`); existing `pageWidget(id, title, iconName, i, count, body)`, `rankTasks(list)`, `taskRow(t, { showProject: false })`.
- Produces: `projectFocusCard(p: any, i: number): string` — `pageWidget('focus', 'Focus', 'star', i, n, body)`.

- [ ] **Step 1: Write the failing test and update existing ones**

New test `project page Focus lists the project's open issues assigned to me, soonest due first`: with `demoProject()` plus a second project, add GitLab-linked tasks (as in the "last 24 hours" test): project issues `Later` (`assignee 'me'`, due `2026-12-20`), `Sooner` (`'me'`, due `2026-12-10`), `Bob's` (`'@bob'`), `Closed mine` (closed, `'me'`), and one `'me'` issue on the other project. Render `gitlabView(d)` with `view: 'project'`:
  - first `#root .widget` is `.w-focus`; its title text is `Focus 2`
  - its row titles are `['Sooner', 'Later']`
  - no row shows the project chip (`.chip .dot` absent)
  
Then with no issue assigned to me: card text includes `No open GitLab issues assigned to you in this project.` and title `Focus 0`.

Update existing assertions in `src/ui.test.ts`:
  - `project page uses the full dashboard frame…`: expected titles become `['Focus 0', 'Last worked on 0', 'Open tasks 1', \`Features ${rows}\`]` (the non-GitLab render: `focus`/`doing` tasks count, the plain `Open one` task has neither).
  - `project page lists the work closed or merged…`: replace the "first card under the header" assertion with `document.querySelector('#root .widget.w-focus + .widget') === card`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: the new test and the two updated assertions fail (no `.w-focus`).

- [ ] **Step 3: Implement `projectFocusCard(p, i)` and place it first**

List = `rankTasks(state.data.tasks.filter(t => t.projectId === p.id && t.status !== 'done' && (t.focus || t.status === 'doing')))` — the same rule as the dashboard's `renderFocus`, without the space/search filters. Rows via `taskRow(t, { showProject: false })` in `<ul class="list focus-list">`; empty body `<div class="empty"><span>No open GitLab issues assigned to you in this project.</span></div>`. In `renderProjectPage`, render it at index 0 and shift the following cards' `i` by one (`recentWorkCard(p, 1)`, open tasks `--i:2`, third card `3`) — `projectOpenTasks` hard-codes `--i:1`; give it an index parameter.

README: in the project page section, one line saying the page starts with a Focus card of that project's open issues assigned to you.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm run typecheck` then `npm test`
Expected: typecheck clean; only the 4 known symlink tests fail.

- [ ] **Step 5: Commit**

```bash
git add ui/app.ts README.md src/ui.test.ts
git commit   # "Add a Focus card to each project page with the project's issues assigned to you", trailer Changelog: added
```

### Task 3: Try it in Orca

- [ ] Reload the dev plugin: `orca plugin dev reload .` → `orca plugin list` shows `local.dashboard-os … running`.
- [ ] Check the setting is listed: `orca plugin inspect .` lists `gitlabUser`.
- [ ] Commit the spec and this plan with the work (`docs/superpowers/specs/…`, `docs/superpowers/plans/…`), no changelog trailer.
