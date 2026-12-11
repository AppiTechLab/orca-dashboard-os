# Export and import the project list Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `dash export-projects` writes the shareable part of the project list as JSON; `dash import-projects <file>` adds those projects to another person's dashboard and links them to that person's Orca repos by git remote.

**Architecture:** A pure `remoteKey` in `lib/repos.mjs` turns GitLab URLs and git remotes into one comparable key. A new `lib/project-share.mjs` builds and reads the export file and asks Orca and git for the local repos. A new store op `importProjects` adds the projects in one locked write. `bin/dash.mjs` wires the two commands.

**Tech Stack:** Node ESM (`.mjs` + `.d.mts` type files), TypeScript tests run by `orca plugin test` (`orca/testing`), `node:child_process` `execFileSync`.

**Spec:** `docs/superpowers/specs/2026-12-11-export-projects-design.md`

## Global Constraints

- File marker: `{ "kind": "dashboard-os-projects", "version": 1, "exportedAt": <ISO string>, "projects": [...] }`.
- Exported per project: `name`, `space` (space **name**, or null), `status`, `goal`, `gitlabUrl`, `gitlabAutoSync`, `repos` (extra repos' GitLab URLs), `featuresPage`, `wikiPages`, `meetingNotes`, and `phases` + `phase` **only when the project has no GitLab link** (empty list / `''` otherwise).
- Never exported: Orca project IDs, `next`, tasks, ideas, log, synced GitLab data, `featureWorkspaces`, sync state.
- Import never changes an existing project. Skipped when the name (case-insensitive) or any GitLab URL is already on the dashboard.
- Import does not run the GitLab sync; its report ends with `Run dash sync-gitlab to fetch issues and epics.`
- Do not bump `version` in `orca-plugin.json` or `package.json`.
- Commit titles in plain words; behaviour commits end with `Changelog: added` before `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Baseline: `npm test` has 4 known EPERM symlink failures on this Windows machine (CLI external symlink, symlink locks, installCli ×2). Everything else must pass; `npm run typecheck` must pass.

## Review Focus

- A colleague's clone uses SSH (`git@gitlab.com:group/proj.git`) while the dashboard stores `https://gitlab.com/group/proj`: they must match (Task 1 test).
- The `orca` command is missing or fails (bot shell, Orca closed): projects are still added, unlinked, with the reason in the report (Task 2 and Task 4 tests).
- One Orca repo matches two imported projects, or is already linked on the dashboard: it is linked once only, never throwing "already linked" (Task 3 test).
- An export containing a GitLab project with phases, or a broken entry: that project is skipped with the reason, the rest are added (Task 3 test).
- Importing a file that is not an export (e.g. `dashboard.json` itself) writes nothing (Task 2 and Task 4 tests).

---

### Task 1: `remoteKey` — one key for GitLab URLs and git remotes

**Files:**
- Modify: `lib/repos.mjs`, `lib/repos.d.mts`
- Test: `src/project-share.test.ts` (create)

**Interfaces:**
- Produces: `remoteKey(url: string): string | null` exported from `lib/repos.mjs`. Returns `host/path` in lower case, without user, port, trailing `/` or `.git`. Accepts `https://[user@]host[:port]/path`, `ssh://[user@]host[:port]/path`, `user@host:path`. Returns null for anything else (local paths, `file://`, empty, non-strings).

- [ ] **Step 1: Write the failing test** `remote keys match HTTPS links and SSH remotes of the same GitLab project`

```ts
import { remoteKey } from '../lib/repos.mjs'
const key = 'gitlab.com/appitech/internal/heds/careconverse'
for (const url of [
  'https://gitlab.com/appitech/internal/heds/careconverse',
  'https://gitlab.com/Appitech/internal/heds/careconverse.git',
  'https://oauth2@gitlab.com/appitech/internal/heds/careconverse/',
  'git@gitlab.com:appitech/internal/heds/careconverse.git',
  'ssh://git@gitlab.com:22/appitech/internal/heds/careconverse.git'
]) assert.equal(remoteKey(url), key, url)
for (const bad of ['', 'D:/Projects/careconverse', 'file:///tmp/x.git', 'https://gitlab.com/', 42 as any]) assert.equal(remoteKey(bad), null, String(bad))
```

- [ ] **Step 2: Run** `npm test` — Expected: the new test FAILS (`remoteKey` is not exported).
- [ ] **Step 3: Implement `remoteKey`** in `lib/repos.mjs` (no Node imports: the UI imports this file) and declare it in `lib/repos.d.mts`.
- [ ] **Step 4: Run** `npm test` — Expected: new test passes; only the 4 baseline failures remain.
- [ ] **Step 5: Commit** — `Match GitLab links and git remotes of the same project` (no trailer: no behaviour yet).

### Task 2: `lib/project-share.mjs` — build, read and find Orca repos

**Files:**
- Create: `lib/project-share.mjs`, `lib/project-share.d.mts`
- Test: `src/project-share.test.ts`

**Interfaces:**
- Consumes: `remoteKey` (Task 1); `findProject`, `projectRepos` via `lib/store.mjs` / `lib/repos.mjs`.
- Produces:
  - `type ExportedProject = { name: string; space: string | null; status: string; goal: string; gitlabUrl: string | null; gitlabAutoSync: boolean; repos: string[]; featuresPage: string | null; wikiPages: string[]; meetingNotes: string | null; phases: string[]; phase: string }`
  - `exportProjects(data: any, names: string[]): { kind: 'dashboard-os-projects'; version: 1; exportedAt: string; projects: ExportedProject[] }` — `names` empty means all, in dashboard order; each name resolved with `findProject`, and an unknown one throws `No project matches "<name>"`.
  - `readProjectExport(text: string): ExportedProject[]` — throws `This file is not a Dashboard OS project export.` for bad JSON, wrong `kind`, or `projects` not an array; throws `This export comes from a newer Dashboard OS. Update the plugin first.` when `version > 1`.
  - `readOrcaRemotes(exec: (file: string, args: string[]) => string): { links: Record<string, string>; error: string | null }` — `exec('orca', ['repo', 'list', '--json'])`, repos at `result.repos`; for each with `kind === 'git'` and a `path`, `exec('git', ['-C', path, 'remote', '-v'])`, every URL in the output keyed by `remoteKey` → the Orca repo `id`. First Orca repo wins a key. A git call that throws skips that repo only. If the `orca` call throws or its output is not that shape: `{ links: {}, error: 'Orca could not be reached, so no project was linked to your Orca repos.' }`.

- [ ] **Step 1: Write the failing tests**
  - `exports only what can be shared`: a data object (build it through `store.apply` in a temp `DASH_DIR` as `src/cli.test.ts` does) with one GitLab project (`orcaProjectId`, `next`, `wikiPages`, an extra repo with an Orca id and a GitLab URL, a task) and one local project with phases `['Plan','Build']`, phase `Build`, space `home`. Assert: the GitLab one has `repos` = `[<extra url>]`, `phases: []`, `phase: ''`, `space: 'Day work'`, and `JSON.stringify(result)` contains no `orcaProjectId`, no `next`, no task title; the local one has `phases: ['Plan','Build']`, `phase: 'Build'`, `space: 'Home & side'`. `exportProjects(data, ['local'])` returns only the local one; `exportProjects(data, ['nope'])` throws `/No project matches/`.
  - `reading an export refuses other files`: `readProjectExport(JSON.stringify(exportProjects(data, [])))` round-trips the projects; `'{'`, `JSON.stringify(store.read(dir))` and `{"kind":"dashboard-os-projects","version":1}` throw `/not a Dashboard OS project export/`; version 2 throws `/newer Dashboard OS/`.
  - `Orca repos are found by their git remotes`: a fake `exec` returning `{"ok":true,"result":{"repos":[{id:'o1',kind:'git',path:'A'},{id:'o2',kind:'folder',path:'B'},{id:'o3',kind:'git',path:'C'},{id:'o4',kind:'git',path:'D'}]}}` for orca; for `A`: `origin\tgit@gitlab.com:g/a.git (fetch)\norigin\tgit@gitlab.com:g/a.git (push)\n`; for `C`: throws; for `D`: the same remote as A. Assert `links` deep-equals `{ 'gitlab.com/g/a': 'o1' }`, `error` null, and that git was never called for `B`. A fake whose orca call throws gives `{ links: {}, error: /Orca could not be reached/ }`.
- [ ] **Step 2: Run** `npm test` — Expected: the three tests FAIL (module missing).
- [ ] **Step 3: Implement** `lib/project-share.mjs` and its `.d.mts`. Space name via `data.spaces.find((s) => s.id === project.space)?.name ?? null`. "Has a GitLab link" = `projectRepos(project).some((r) => r.gitlabUrl)`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — Expected: pass, except the 4 baseline failures.
- [ ] **Step 5: Commit** — `Build and read the shareable project list file` (no trailer: not reachable by users yet).

### Task 3: store op `importProjects`

**Files:**
- Modify: `lib/store.mjs` (add to `ops`, next to `addProject`), `lib/store.d.mts` if ops are typed there
- Test: `src/store.test.ts`

**Interfaces:**
- Consumes: `remoteKey` (Task 1), `ExportedProject` (Task 2), existing `ops.addProject`, `findSpace`, `gitlabProjectUrl`, `projectRepos`.
- Produces: `apply(dir, 'importProjects', { projects: ExportedProject[], links: Record<string, string> })` → `result: { added: string[]; linked: string[]; unlinked: { name: string; reason: string }[]; skipped: { name: string; reason: string }[] }` (names in file order).

Rules, per project in file order:
1. Skip with `already on your dashboard` when a project with the same name (trimmed, case-insensitive) exists; skip with `its GitLab project is already on your dashboard` when any of its GitLab URLs has the same `remoteKey` as a URL of an existing project (including ones added earlier in this import).
2. Space: `findSpace(data, entry.space)`, and null when that throws.
3. Link each GitLab URL (primary first, then `repos`) to `links[remoteKey(url)]` unless that Orca id is already linked to any project (including earlier in this import).
4. Call `ops.addProject(data, { name, space, status, goal, gitlabUrl, gitlabAutoSync, featuresPage, wikiPages, meetingNotes, phases, phase, orcaProjectId, repos: [{ orcaProjectId, gitlabUrl }...] })`. If it throws, skip with its message as the reason and go on.
5. Added projects go to `added`; with at least one Orca link also to `linked`; else to `unlinked` with reason `no GitLab link` or `no matching Orca repo`.

- [ ] **Step 1: Write the failing tests**
  - `importing projects adds new ones, links them to Orca repos and never touches existing ones`: dashboard already has `Existing` (gitlab `https://gitlab.com/g/old`, Orca `o9`, `next: 'keep me'`). Import `[A (gitlab g/a, extra repo g/a-api), B (gitlab g/b), existing (any gitlab), C (gitlab https://gitlab.com/G/old.git), Local (no gitlab, phases ['Plan'], phase 'Plan', space 'Day work'), Odd (space 'Nope')]` with `links = { 'gitlab.com/g/a': 'o1', 'gitlab.com/g/a-api': 'o2', 'gitlab.com/g/b': 'o9' }`. Assert `added` = `['A','B','Local','Odd']`; `linked` = `['A']`; A has `orcaProjectId 'o1'` and `repos[0].orcaProjectId 'o2'`; B is unlinked with `no matching Orca repo` (o9 is taken) and has `orcaProjectId null`; `skipped` names `existing` (`already on your dashboard`) and `C` (`its GitLab project is already on your dashboard`); Local has phases `['Plan']` and space `work`; Odd has space null; `Existing.next` is still `'keep me'`.
  - `a project that cannot be added is skipped and the rest go in`: import `[{ GitLab project with phases ['X'] }, { valid local project }]` → first in `skipped` with `/Sync GitLab epics/`, second in `added`.
- [ ] **Step 2: Run** `npm test` — Expected: both FAIL (`Unknown op "importProjects"`).
- [ ] **Step 3: Implement `ops.importProjects(data, a)`** following the rules above. Throw `projects must be a list` when `a.projects` is not an array; treat a missing `links` as `{}`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — Expected: pass, except the 4 baseline failures.
- [ ] **Step 5: Commit** — `Add projects from an exported project list without touching existing ones` (no trailer: not reachable by users yet).

### Task 4: `dash export-projects` and `dash import-projects`, docs

**Files:**
- Modify: `bin/dash.mjs` (HELP, `case 'export-projects'`, `case 'import-projects'`), `README.md` (a short "Share your project list" section near "Brief your bots"), `docs/BOTS.md` only if it lists every command
- Test: `src/cli.test.ts`

**Interfaces:**
- Consumes: `exportProjects`, `readProjectExport`, `readOrcaRemotes` (Task 2); op `importProjects` (Task 3).
- Produces (user-facing):
  - `dash export-projects [name …]` — prints the export JSON (always JSON, `--json` changes nothing).
  - `dash import-projects <file> [--json]` — reads the file (error `Cannot read <file>` if missing), `readProjectExport`, `readOrcaRemotes` with `exec = (f, args) => execFileSync(f, args, { encoding: 'utf8', timeout: 15000, windowsHide: true })` (on Windows, if `orca` gives ENOENT try `orca.cmd` with `shell: true`), then `op('importProjects', …)`. `--json` prints the op result plus `orcaError`. Human report, one line each, lines omitted when empty:
    ```
    6 added · 4 linked to your Orca repos
    Not linked: sandbox (no GitLab link), diverssity-new (no matching Orca repo)
    Skipped: xrxp (already on your dashboard)
    <orca error, when there is one>
    Run dash sync-gitlab to fetch issues and epics.
    ```
  - HELP gains, under a new `Share` heading:
    ```
    dash export-projects [name …] > file.json      Save your projects' links to share them
    dash import-projects <file> [--json]           Add projects from a colleague's file
    ```

- [ ] **Step 1: Write the failing test** `CLI exports a project list and imports it into another dashboard once`: in dir1 create `A` (`--gitlab https://gitlab.com/g/a`) and `Local` (`--phase Plan --space home`) plus a task; `run(dir1, 'export-projects')` → write stdout to a file; `run(dir2, 'import-projects', file)` with `env.PATH` set to an empty temp dir (so `orca` is not found) → status 0, stdout contains `2 added`, `Orca could not be reached` and `Run dash sync-gitlab`; `json(dir2, 'list', 'projects')` has names `['A','Local']` and no tasks in `json(dir2, 'list', 'tasks')`; a second import prints `0 added` and `Skipped: A (already on your dashboard), Local (already on your dashboard)`; importing `store.dataPath(dir1)` exits 1 with `not a Dashboard OS project export` and dir2 still has 2 projects. (Extend `run` with an optional env override; keep `process.execPath` absolute so node still starts.)
- [ ] **Step 2: Run** `npm test` — Expected: FAIL (`Unknown command "export-projects"`).
- [ ] **Step 3: Implement** the two cases and HELP in `bin/dash.mjs`; add the README section (what is shared and what is not, the two commands, that the import is one-time, links by git remote, and `dash sync-gitlab` after).
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — Expected: pass, except the 4 baseline failures.
- [ ] **Step 5: Check it on the real data, without touching it:** `node bin/dash.mjs export-projects > <scratchpad>/lab-projects.json`; confirm the file has 6 projects and no `orcaProjectId`; then `DASH_DIR=<scratchpad>/import-check node bin/dash.mjs import-projects <scratchpad>/lab-projects.json`. Expected: `6 added`, the 4 GitLab projects linked if their repos are added in this Orca (otherwise listed with `no matching Orca repo`), sandbox and entire-brain `no GitLab link`, and `~/orca/dashboard/dashboard.json` unchanged (compare its `rev` before and after).
- [ ] **Step 6: Commit** — `Export your project list and import it into a colleague's dashboard`, trailer `Changelog: added`.

After merge: add one line to the wiki checklist on *Installing Dashboard OS in Orca* (step 5, *Connect your projects*): a colleague can start from an exported list with `dash import-projects <file>`, then run `dash sync-gitlab`.
