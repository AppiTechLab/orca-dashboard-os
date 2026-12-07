# Project page: Last worked on — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Last worked on card on the project page listing issues closed and merge requests merged in the last 24 hours.

**Architecture:** The GitLab sync keeps who closed each issue and when/by whom each merge request was merged; the GitLab view passes the close time and closer through; the project page filters a rolling 24-hour window and renders a card like its others.

**Tech Stack:** TypeScript/ESM Orca plugin, `orca plugin test` (node test runner + happy-dom).

**Spec:** `docs/superpowers/specs/2026-12-07-project-last-worked-on-design.md`

## Global Constraints

- Window: strict rolling 24 hours from now (`24 * 60 * 60 * 1000` ms), re-checked on each render.
- Card title `Last worked on`, first card under the header; titles open with `data-act="gitlab-open"`.
- Refs `#<iid>` for issues, `!<iid>` for merge requests; who as `closed by @<user>` / `merged by @<user>`.
- Empty text: `Nothing closed or merged in the last 24 hours.` plus `Last synced <rel>` when known.
- New record fields are added only when GitLab sends them, so existing exact-match tests keep passing.

## Review Focus

- An issue closed then reopened: its view task is no longer done, so it must drop out of the card.
- A merge request synced before this change has no `mergedAt`: left out, no crash.
- No `closedBy` / `mergedBy` (GitLab omits it): the line shows without "by".
- An item 25 hours old: left out; an item 1 hour old: shown.
- A project linking several repositories: merge requests from every linked repository count (`p.mergeRequests` already merges them).

---

### Task 1: Sync keeps closedBy, mergedAt, mergedBy

**Files:** Modify `lib/gitlab.mjs` (issue record ~line 185, `readMergeRequests` ~line 240). Test: `src/gitlab.test.ts`.

**Interfaces — Produces:** issue record `gitlab.closedBy?: string`; merge request row `mergedAt?: number`, `mergedBy?: string`.

- [ ] **Step 1: Failing tests.** `sync keeps who closed an issue`: sync `{ ...issue, state: 'closed', closed_at, closed_by: { username: 'bob' } }` → task `gitlab.closedBy === 'bob'`. `merge requests keep when and by whom they were merged`: `mr(9, { state: 'merged', merged_at: '2026-02-02T09:00:00Z', merged_by: { username: 'carol' } })` → `mergedAt === Date.parse(...)`, `mergedBy === 'carol'`; `mr(8, { state: 'merged', merge_user: { username: 'dan' } })` → `mergedBy === 'dan'`, no `mergedAt` key.
- [ ] **Step 2:** `npm test` → both fail.
- [ ] **Step 3:** Add the fields with conditional spreads, `mergedAt` only when `Date.parse(merged_at)` is finite; `mergedBy` from `merged_by.username`, else `merge_user.username`.
- [ ] **Step 4:** `npm test` → pass (only the 4 Windows symlink tests fail).

### Task 2: GitLab view passes doneAt and closedBy

**Files:** Modify `lib/gitlab-view.mjs`. Test: `src/gitlab-view.test.ts`.

**Interfaces — Produces:** view task `doneAt: number | null` (from the record's `doneAt`, only when the issue is closed), `closedBy?: string`.

- [ ] **Step 1: Failing test** `the GitLab view carries when and by whom an issue was closed`: a closed record with `doneAt: 50`, `gitlab.closedBy: 'bob'` → view task `doneAt === 50`, `closedBy === 'bob'`; an opened record with a stale `doneAt` → `doneAt === null`.
- [ ] **Step 2:** run → fails. **Step 3:** implement. **Step 4:** run → passes.

### Task 3: Last worked on card on the project page

**Files:** Modify `ui/app.ts` (`renderProjectPage`, new `recentWork(p: any, now: number)` and `recentWorkCard(p: any, i: number)` beside `pageWidget`). Test: `src/ui.test.ts`.

**Interfaces — Consumes:** Task 1 and 2 fields; `pageWidget(id, title, iconName, i, count, body)`; dashboard `.timeline` / `.tl` row markup.

- [ ] **Step 1: Failing test** `project page lists the work closed or merged in the last 24 hours`, data built with `gitlabView`: closed issue 1h ago by bob, merged MR 2h ago by carol, closed issue 25h ago, open issue, opened MR, merged MR without `mergedAt` → `.w-recent` title `Last worked on 2`; line titles newest first `['Closed issue', 'Merged change']`, refs `#…` and `!…`, `closed by @bob`, `merged by @carol`, each title `a[data-act=gitlab-open]` with the GitLab URL. Second case: nothing in window → text includes `Nothing closed or merged in the last 24 hours.`
- [ ] **Step 2:** run → fails.
- [ ] **Step 3:** implement; card goes before Open tasks; renumber `--i`.
- [ ] **Step 4:** typecheck + `npm test` → pass.
- [ ] **Step 5: Commit** all three tasks with `Changelog: added`.
