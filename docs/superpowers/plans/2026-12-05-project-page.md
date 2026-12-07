# Project Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a project card's title opens a page in Orca's main area showing where the project stands and a table of its features, read live from the project's wiki Features page.

**Architecture:** Store gains a `featuresPage` field and per-project launcher files. A new `lib/outline.mjs` fetches the Features page over the Outline API, parses its task lines into groups, and caches the last good result. The worker exposes `dash.openProject` and `dash.projectFeatures`. The existing `dashboard-full` custom editor reads the launcher content and starts the app in a new `project` view.

**Tech Stack:** TypeScript UI (plain DOM strings), Node ESM libs (`.mjs` + `.d.mts`), Orca plugin API 1, `node:test` + happy-dom via `orca plugin test .`.

**Spec:** `docs/superpowers/specs/2026-12-05-project-page-design.md`

## Global Constraints

- Wiki origin is exactly `https://wiki.appitech.hevs.ch`; no other host is ever sent the token.
- Token comes only from `process.env.DASH_OUTLINE_TOKEN`; never written to `dashboard.json`, `wiki-cache.json`, logs, or any handler output.
- Cache file: `<dataDir>/wiki-cache.json`. Launcher folder: `<dataDir>/projects/`, extension `.orcadash`.
- No new dependencies. All UI request payloads and handler results are plain JSON.
- Store writes go through `lib/store.mjs` ops and its lock.
- The repo is public: test fixtures use made-up feature names and branches in the real page format, never content copied from the lab wiki.
- Commits follow the user's CLAUDE.md: plain-language titles; `Changelog: added` on behaviour commits; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not change `version` in `orca-plugin.json`.
- Known pre-existing failures: 4 symlink tests fail with `EPERM` on this Windows machine. "Tests pass" below means no failures besides those 4.

## Review Focus

1. Wiki answers 401/403 (token missing scope or expired) → page shows the cached copy marked stale plus "The wiki refused the token: check DASH_OUTLINE_TOKEN", not a blank table. (Task 3 test)
2. Feature lines with no link, no ` — ` description, or a description containing further ` — ` → row still renders; description keeps everything after the first ` — `. (Task 2 test)
3. Project names unsafe for file names (`XR & Lab: v2/beta`) or two projects whose names slug the same → separate, valid launcher files. (Task 1 test)
4. Features link pointing at a page with no `#PM/feature` lines → "No feature lines found on <title>" instead of an empty table. (Task 5 test)
5. Project deleted while its page is open → "This project no longer exists." (Task 5 test)

---

### Task 1: Store field `featuresPage`, project launchers, CLI flag

**Files:**
- Modify: `lib/store.mjs` (normalize project defaults ~line 108; `addProject`/`updateProject` ~lines 470–505; new export near `ensure` ~line 142)
- Modify: `lib/wiki.mjs`, `lib/wiki.d.mts` (new `wikiDocumentUrl`)
- Modify: `bin/dash.mjs` (flag `--features` on `project` and `update-project`, help text)
- Test: `src/store.test.ts`, `src/cli.test.ts`

**Interfaces:**
- Produces: `wikiDocumentUrl(value: unknown): string | null` — like `wikiPageUrl` but path must match `/doc/<slug>`; returns `url.origin + url.pathname`.
- Produces: project field `featuresPage: string | null` (normalized default `null`).
- Produces: `ensureProjectLauncher(dir: string | undefined, project: { id: string; name: string }): string` — absolute path of `<root>/projects/<slug>-<last 6 chars of id>.orcadash`, created if missing, content exactly `project: <id>\n` + a second line `Dashboard OS project page launcher. Orca opens this file as the project page.\n`. Slug: name lowercased, runs of anything outside `[a-z0-9]` → `-`, trimmed of `-`, max 40 chars, `project` if empty.
- Produces: `projectIdFromLauncher(text: string): string | null` — reads the `project: <id>` first line.

- [ ] **Step 1: Write failing tests** in `src/store.test.ts`:
  - `featuresPage accepts only wiki document URLs and clears with empty`: `addProject(d, { name: 'A', featuresPage: 'https://wiki.appitech.hevs.ch/doc/features-ER1YNUgpcm' })` stores that URL; `updateProject` with `'https://wiki.appitech.hevs.ch/collection/x-123'` throws `/document/`; with `''` sets `null`; legacy project without the field normalizes to `null`.
  - `project launchers are per project, safe and stable`: for projects `{ id: 'prj_aaaaaa111111', name: 'XR & Lab: v2/beta' }` and `{ id: 'prj_bbbbbb222222', name: 'xr lab v2 beta' }` the two paths differ, both basenames match `/^[a-z0-9-]+\.orcadash$/`, both are inside `<root>/projects`, calling again returns the same path without rewriting, and `projectIdFromLauncher(fs.readFileSync(p, 'utf8'))` returns each id.
  And in `src/cli.test.ts`: `dash update-project <name> --features <url>` sets the field; `--features ''` clears it.
- [ ] **Step 2: Run** `npm test` — the new tests fail (`ensureProjectLauncher is not a function` / field undefined).
- [ ] **Step 3: Implement** `wikiDocumentUrl`, the field in normalize/addProject/updateProject (error message: `Use an HTTPS Appitech wiki document URL (…/doc/…) for the Features page.`), `ensureProjectLauncher`, `projectIdFromLauncher`, and the CLI flag (`features` added to `values`; `'' → null`).
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — new tests pass, typecheck clean.
- [ ] **Step 5: Commit** `Let projects link their wiki Features page` (`Changelog: added`).

### Task 2: Parse a Features page

**Files:**
- Create: `lib/outline.mjs`, `lib/outline.d.mts`
- Create: `src/fixtures/features-page.md` (made-up content, real format — see below)
- Test: `src/outline.test.ts`

**Interfaces:**
- Produces types (in `lib/outline.d.mts`):
  - `type Feature = { state: '💡' | '🔧' | '🔀' | '🚀' | null; name: string; url: string | null; description: string; issueUrl: string | null; issueLabel: string | null; done: boolean }`
  - `type FeatureGroup = { title: string; note: string | null; noteUrl: string | null; features: Feature[] }`
- Produces: `parseFeatures(markdown: string): FeatureGroup[]` — groups in page order; empty groups dropped; done features moved to the end of their group.

Fixture `src/fixtures/features-page.md` must contain: an intro paragraph, a state-legend table, a ```` ```tasks ```` fenced block containing `#PM/feature`, `## Planned`, `### demo-app 0.1 · due 2027-01-15` followed by `[Milestone 0.1](https://gitlab.com/example/demo-app/-/milestones/1) — First playable room.`, two linked features (one with `· [#1](https://gitlab.com/example/demo-app/-/work_items/1)`), one `- [x]` done feature, `## Not planned yet` with one unlinked feature (`- [ ] 💡 **CI pipeline** — branch \`feat/ci\` #PM/feature …`), one feature whose description contains a second ` — `, one line with no ` — `, and one plain checklist line without `#PM/feature`.

- [ ] **Step 1: Write failing test** `parses groups, rows, links and descriptions from a Features page`: asserts group titles `['demo-app 0.1 · due 2027-01-15', 'Not planned yet']`; first group's `note === 'Milestone 0.1 — First playable room.'` and `noteUrl` is the milestone URL; first feature `{ state: '🔀', name, url: 'https://wiki.appitech.hevs.ch/doc/<slug>', description: 'branch claude/x, merged into main', issueUrl: '…/work_items/1', issueLabel: '#1', done: false }` (inline backticks stripped to plain text, all `#PM/...` tags and the `· [#1](…)` suffix removed); the done feature is last in its group with `done: true`; the unlinked feature has `url: null`; the double-dash description keeps its second ` — `; the no-dash line has `description: ''`; nothing from the fenced block or the non-feature checklist line appears.
- [ ] **Step 2: Run** `npm test` — fails (module missing).
- [ ] **Step 3: Implement `parseFeatures`** line by line: toggle a `fenced` flag on lines starting with ```` ``` ````; `## ` starts a group titled by its text; `### ` starts a group titled by its text and marks the next non-blank line as its note if it starts with `[`; a feature line matches `^\s*- \[( |x)\]\s*(💡|🔧|🔀|🚀)?\s*(.*)$` and contains `#PM/feature`. Relative `/doc/…` links resolve against the wiki origin and pass through `wikiDocumentUrl`.
- [ ] **Step 4: Run** `npm test` — passes.
- [ ] **Step 5: Commit** `Read feature rows from a wiki Features page` (no trailer: no user-visible behaviour yet).

### Task 3: Fetch from the wiki, with cache

**Files:**
- Modify: `lib/outline.mjs`, `lib/outline.d.mts`
- Test: `src/outline.test.ts`

**Interfaces:**
- Consumes: `parseFeatures`, `wikiDocumentUrl`, `store.resolveDir`.
- Produces: `featuresPageFor(project: { featuresPage?: string | null; wikiPages?: string[] }): string | null` — `featuresPage`, else first `wikiPages` entry whose `/doc/` slug starts with `features-`, else `null`.
- Produces: `type FeaturesResult = { page: string | null; title: string | null; groups: FeatureGroup[]; fetchedAt: number | null; stale: boolean; error: string | null; needsToken: boolean }`
- Produces: `loadFeatures(dir: string | undefined, project: object, opts?: { fetcher?: typeof fetch; env?: Record<string, string | undefined>; now?: () => number }): Promise<FeaturesResult>`

Behaviour of `loadFeatures`:
- No page → `{ page: null, groups: [], stale: false, error: null, needsToken: false, … }`.
- No token → cached result (if any, `stale: true`) with `needsToken: true`, `error: 'Set DASH_OUTLINE_TOKEN to an Outline API key to read the Features page.'`; `fetcher` never called.
- Request: `POST https://wiki.appitech.hevs.ch/api/documents.info`, headers `Authorization: Bearer <token>`, `Content-Type: application/json`, body `{"id":"<urlId>"}` where urlId is the trailing `[A-Za-z0-9]{10}` of the slug. 15 s timeout via `AbortSignal.timeout(15000)`.
- Success → parse `data.text`, write `{ [projectId]: { page, title, groups, fetchedAt } }` into `<root>/wiki-cache.json` (atomic write: temp file + rename), return `stale: false`.
- Failure → cached entry for the same `page` with `stale: true`, else empty groups; `error` is `The wiki refused the token: check DASH_OUTLINE_TOKEN.` for 401/403, `The Features page was not found or is not shared with the token's user.` for 404, else `Could not reach the wiki (<status or message>).`

- [ ] **Step 1: Write failing tests:**
  - `featuresPageFor prefers the explicit link, then a pinned features- page`.
  - `loadFeatures fetches with the token, caches, and never sends the token elsewhere`: fake fetcher records calls; assert one call to the exact URL with the Bearer header and body; result groups equal `parseFeatures(fixture)`; `wiki-cache.json` exists and does not contain the token string.
  - `loadFeatures serves the stale copy with a token message on 401`: second call with a fetcher returning status 401 → `stale: true`, same groups, `fetchedAt` from the first call, error matches `/DASH_OUTLINE_TOKEN/`.
  - `loadFeatures without a token does not fetch and asks for one`.
- [ ] **Step 2: Run** `npm test` — fails.
- [ ] **Step 3: Implement** `featuresPageFor`, `loadFeatures` and cache helpers in `lib/outline.mjs`.
- [ ] **Step 4: Run** `npm test` — passes.
- [ ] **Step 5: Commit** `Fetch a project's Features page from the wiki and keep the last copy` (no trailer).

### Task 4: Worker handlers

**Files:**
- Modify: `src/protocol.ts` (`View` gains `'project'`; two handler types)
- Modify: `src/worker.ts` (share `openFull`'s workspace lookup; two handlers)
- Test: `src/worker.test.ts`

**Interfaces:**
- Consumes: `ensureProjectLauncher`, `loadFeatures`, existing `orcaSnapshot`, `call('editor.open', …)`.
- Produces: `'dash.openProject': { input: { projectId: string }; output: { opened: boolean; message?: string } }`
- Produces: `'dash.projectFeatures': { input: { projectId: string }; output: FeaturesResult }` (every call fetches; the UI calls it on open and on Refresh).
- Refactor inside worker: `openLauncher(file: string): Promise<{ opened: boolean; message?: string }>` used by both `openFull` and `dash.openProject`.

- [ ] **Step 1: Write failing tests:** `dash.openProject writes the launcher and opens it in the data folder's workspace` (mock host with a folder workspace at the temp data dir; assert `editor.open` called with path `projects/<file>.orcadash`); unknown project id → `{ opened: false, message: /no longer exists/ }`. `dash.projectFeatures returns the parsed rows without the token` (stub `globalThis.fetch`, set `process.env.DASH_OUTLINE_TOKEN = 'secret-test-token'` and restore; assert `JSON.stringify(result)` lacks it).
- [ ] **Step 2: Run** `npm test` — fails.
- [ ] **Step 3: Implement** the refactor and both handlers.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `Open a project page from the worker and serve its features` (no trailer).

### Task 5: The project page UI

**Files:**
- Create: `ui/project.ts` (page rendering, pure functions)
- Modify: `ui/editor.ts` (pick view from document content)
- Modify: `ui/app.ts` (`start(view, opts?)`, project-card title button, project-view render path, actions, project editor field)
- Modify: `ui/styles.ts` (page header, `.features` table, `.done` rows dimmed, narrow-width wrap)
- Test: `src/ui.test.ts` (extend `withApp` to take `view` and `projectId`, and to answer `dash.projectFeatures` from a test-supplied result)

**Interfaces:**
- Consumes: `FeaturesResult`, `projectIdFromLauncher`, existing `dash.openWiki`.
- Produces: `start(view: View, opts?: { projectId?: string }): () => void` (existing callers unchanged).
- Produces in `ui/project.ts`: `renderProjectHeader(p, stats, links): string` and `renderFeatures(result: FeaturesResult | null, loading: boolean): string`, both using the app's `esc`.
- Actions: `project-page` (card title → `dash.openProject`, toast on `!opened`), `features-refresh`, `feature-wiki` (→ existing wiki-open flow), `external-link` (→ `orca.host.call('shell.openExternal', { url })`, GitLab issue and milestone links only).
- `ui/editor.ts`: `const doc = await orca.document!.get(); const id = doc.content.kind === 'text' ? projectIdFromLauncher(doc.content.text) : null; start(id ? 'project' : 'full', { projectId: id ?? undefined })`.

Page content, in order: header (name, space dot + name, status, phase, goal, progress bar `done/total`, Next, touched time, links: Features page ↗ when `featuresPageFor` finds one, GitLab ↗ when `gitlabUrl`, Open in Orca when linked; "Updated <rel time>" + Refresh button); then per group a `<table class="features">` with `<caption>` = group title (+ note link), columns State · Feature · Description · Issue. Empty and error states: loading skeleton; `page: null` → "No Features page linked. Add its wiki link in the project editor."; `needsToken` → token message + button opening the Features page in Orca's browser; `stale` → banner "Showing the copy from <abs time>: <error>"; groups empty with no error → `No feature lines found on <title>.`; project id missing from data → "This project no longer exists." The project view renders no capture bar and no widgets.

- [ ] **Step 1: Write failing tests** in `src/ui.test.ts`:
  - `project card title opens the project page`: click `[data-act=project-page]` → request `dash.openProject` with that id.
  - `project page shows header and grouped feature rows`: `withApp(d, …, { view: 'project', projectId, features: <result from parseFeatures(fixture)> })` → caption texts equal the group titles; first row cells contain `🔀`, the feature name as a link, its description, `#1`; the done row has class `done`; clicking a feature link sends `dash.openWiki` with its URL; clicking Refresh sends a second `dash.projectFeatures`.
  - `project page empty and error states`: `{ page: null }` shows the "No Features page linked" text; `stale: true, error: 'The wiki refused…'` shows the stale banner and still the rows; a page result with `groups: []`, `error: null` shows "No feature lines found on"; an unknown `projectId` shows "This project no longer exists."
  - `project editor saves the Features page link`: fill `#p-features`, submit, `data.projects[0].featuresPage` equals it.
- [ ] **Step 2: Run** `npm test` — fails.
- [ ] **Step 3: Implement** `ui/project.ts`, the `ui/app.ts` changes, `ui/editor.ts`, styles.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `Open a project page showing where the project stands and its features` (`Changelog: added`).

### Task 6: Docs and a live check

**Files:**
- Modify: `README.md` (new section "Project pages": how to open, linking the Features page, `DASH_OUTLINE_TOKEN` (an Outline API key with read access, set in the environment that starts Orca, restart Orca after), offline behaviour; update the access paragraph to say the plugin reads the linked Features page from the Appitech wiki)
- Modify: `docs/BOTS.md` only if it lists `update-project` flags (add `--features`).

- [ ] **Step 1: Write the README section** following the GitLab section's tone.
- [ ] **Step 2: Live check:** `orca plugin dev reload .`; then `orca plugin dev request . dash.openProject --data '{"projectId":"<id of a real project>"}'` → `{ "opened": true }` and a tab named after the project appears; `orca plugin dev request . dash.projectFeatures --data '{"projectId":"<id>"}'` → groups when `DASH_OUTLINE_TOKEN` is set in Orca's environment, otherwise `needsToken: true`. Report which of the two was observed.
- [ ] **Step 3: Commit** `Document project pages and the wiki token` (no trailer).
