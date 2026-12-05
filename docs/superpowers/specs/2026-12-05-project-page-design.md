# Project page: where a project stands, from its wiki Features page

Date: 2026-12-05 · Status: draft, awaiting approval

## Why

Clicking a project card in the Projects widget should open a page, in Orca's main area, that
answers "where does this project stand and what's next?" at a glance. The user wants to catch up
on a project, not edit it there. The lab already tracks each project's work as features on an
Outline **Features** page (💡 idea · 🔧 on a branch · 🔀 merged · 🚀 in a release), which agents
keep current under the lab's CLAUDE.md rule. The page shows that list as a table, one row per
feature, with its wiki link and short description.

## Goals

- Click a project card and its project page opens as its own tab in Orca's main area.
- A header shows where the project stands: name, space, phase, status, goal, progress (tasks
  done/total), "Next", last activity, and links (Features page, GitLab, open in Orca).
- A table, one row per feature: state icon, feature name, short description, wiki page link and
  issue link when the line has one. Rows are grouped as on the wiki: each planned version (with its
  due date and milestone link) first, then "Not planned yet". That grouping is the "what's next".
- The rows come live from the project's wiki Features page; the wiki stays the only source of truth.

## Non-goals

- Editing features or the wiki from the dashboard (read-only page).
- Creating Features pages, or reading `projects.toml` (it lives in the user's skills folder,
  not in this plugin).
- Showing released (🚀) features beyond what the Features page itself lists.
- Per-feature detail (Decisions, Progress); the row links to the feature's page for that.

## Anti-goals

- A second copy of feature data that can drift from the wiki: the dashboard only caches the last
  fetch for display when the wiki is unreachable, and says when it is showing that copy.
- The wiki token in `dashboard.json`, in logs, or in anything the panel UI receives.

## Approaches considered

1. **Read the Features page live from the wiki** (chosen by the user). Worker fetches the page
   through the Outline API on open and on Refresh, parses it, caches the last good result.
   Needs a wiki API token.
2. Store features in the dashboard, written by a `dash feature` command. Works offline, but the
   same facts live in two places and drift. Rejected.
3. A scheduled job writes a JSON file the dashboard reads. No plugin change for fetching, but up
   to a week stale. Rejected.

## Design

### Opening the page

- The card's title (the `<h3>` area of the card head) becomes a button `data-act="project-page"`.
  Clicking it opens the page; the card's existing buttons keep their current behaviour.
- The worker writes one launcher file per project, `<dataDir>/projects/<slug>.orcadash`, whose
  content holds the project id (e.g. a first line `project: <id>` plus a human note like the
  existing launcher's). `<slug>` is from the project name, so Orca's tab title reads as the
  project; the id in the content is what counts, so a rename keeps working (the file name may go
  stale; the builder decides whether to rename the file on project rename).
- A new handler `dash.openProject { projectId }` ensures that file and opens it with
  `editor.open`, using the same workspace lookup as `openFull` (the data folder must sit in an
  Orca folder workspace; same message as today if not).
- The existing `dashboard-full` custom editor serves it: `ui/editor.ts` reads the document
  content; when it names a project it starts the app in a new view `project` with that id,
  otherwise the full dashboard as today. No new manifest contribution.

### Linking a project to its Features page

- New project field `featuresPage`: a wiki **document** URL (`/doc/…` only, since the Outline
  `documents.info` call takes a document id; collection and share links are refused), set in the
  project editor ("Wiki Features page") and with `dash update-project --features <url>`.
- When unset, the page uses the first pinned wiki page whose URL slug starts with `features-`.
- With neither, the table area says the project has no Features page linked and how to link it.

### Reading the wiki

- New `lib/outline.mjs`: `fetchFeaturesPage(url, fetcher = fetch)` calls
  `POST https://wiki.appitech.hevs.ch/api/documents.info` with `{ id: <urlId from the URL> }`
  and header `Authorization: Bearer <DASH_OUTLINE_TOKEN>`, returning the document's title,
  markdown `text` and `updatedAt`. Only the Appitech wiki origin is ever contacted.
- Token: environment variable `DASH_OUTLINE_TOKEN` (an Outline API key with read access), read
  in the worker the same way as `DASH_GITLAB_TOKEN`. Missing token → the page shows how to set it
  and a link that opens the Features page in Orca's browser instead.
- A worker handler `dash.projectFeatures { projectId, refresh? }` returns
  `{ groups, fetchedAt, stale, error? }` to the UI. Never the token.
- Cache: last good parsed result per project in `<dataDir>/wiki-cache.json` (not in
  `dashboard.json`), keyed by project id and page URL. On fetch failure the handler returns the
  cached result with `stale: true` and the error message; the page shows "Showing the copy from
  <time>: <error>".
- Fetch when the page opens and when the user clicks Refresh; no background polling.

### Parsing the Features page

Pure function `parseFeatures(markdown)` in `lib/outline.mjs`, unit-tested on the real format:

```
## Planned
### ither_ipc 0.1 · due 2026-12-15
[Milestone 0.1](https://gitlab.com/…/milestones/1) — A new room is playable right after …
- [ ] 🔀 [**Room element placement**](/doc/room-element-placement-bOVXysOXbX) — branch `claude/…`, merged into main, tested on a Quest 3 · [#1](https://gitlab.com/…/work_items/1) #PM/feature #PM/project/DiverSSity #PM/assign/widmera #PM/wf/inReview
## Not planned yet
- [ ] 💡 **CI/CD pipeline** — branch `feat/cicd` #PM/feature #PM/project/DiverSSity …
```

- A feature is a task line (`- [ ]` or `- [x]`) carrying the `#PM/feature` tag.
- State: the leading icon (💡 🔧 🔀 🚀); unknown or missing icon shows as "—".
- Name: the bold text; wiki link: the markdown link around it when present (relative `/doc/…`
  resolved against the wiki origin, kept only if `wikiPageUrl` accepts it).
- Description: the text after the first ` — `, with all `#tags` removed and a trailing
  `· [#n](url)` issue link removed (kept separately as the issue link). Markdown shown as plain
  text with inline code kept; the builder may render links within it as plain text.
- Done lines (`- [x]`) are kept and shown dimmed at the end of their group.
- Group: the nearest `###` heading above the line (its text, e.g. "ither_ipc 0.1 · due
  2026-12-15", and the first line under it as the group's note when it starts with a link, e.g.
  the milestone), else the nearest `##` heading. Lines before any heading go in an untitled group.
- Ignore fenced code blocks (the page has a ```` ```tasks ```` query block) and tables.
- Tests use the DiverSSity Features page's markdown as fetched on 2026-12-05 as a fixture (it
  came back unescaped: tags, task boxes and icons as written).

### The page

```
┌───────────────────────────────────────────────────────────────────────────┐
│ DiverSSity                         ● Work · Active · Phase: Build          │
│ Goal: A new room is playable right after Meta's scan…                      │
│ ▓▓▓▓▓▓▓░░░ 7/10 tasks done · Next: Aquarium logging · touched 2h ago       │
│ Features page ↗ · GitLab ↗ · Open in Orca          Updated 18:30 ⟳ Refresh │
├───────────────────────────────────────────────────────────────────────────┤
│ ither_ipc 0.1 · due 2026-12-15 — Milestone 0.1 ↗                           │
│ State  Feature                        Description                  Links   │
│ 🔀     Room element placement ↗       branch claude/…, merged…     #1 ↗    │
│ 🔀     Aquarium and Party XRXP log ↗  branch feat/…, merged…       #2 ↗    │
│ Not planned yet                                                            │
│ 💡     PICO 4 Ultra port ↗            branch claude/diversity-…            │
│ 💡     CI/CD pipeline                 branch feat/cicd                     │
└───────────────────────────────────────────────────────────────────────────┘
```

- Same app, styles and theme as the full dashboard; a semantic `<table>` per group with a
  caption, readable at narrow widths (description wraps; the builder decides how columns collapse).
- Wiki links open through the existing `dash.openWiki` path (Orca browser beside the workspace,
  system browser fallback). GitLab issue and milestone links open in the system browser.
- The header data comes from `dash.get` like the rest of the app; it re-renders on
  `dash.changed`. The features table re-renders only on fetch.
- If the project id no longer exists (deleted), the page says so.
- The `project` view has no widgets, so it neither reads nor writes `prefs.space` / `prefs.layout`.

## Constraints

- Plugin API 1, `trusted-worker`; worker does all network and file access, the UI goes through
  `orca.plugin.request`. All UI payloads must be plain JSON (existing `toJson` rule).
- Store edits go through `lib/store.mjs` ops and its lock; new field validated in `addProject`
  and `updateProject`, and normalized for existing data.
- No new dependencies. Tests use the existing `orca plugin test` setup (node:test, happy-dom).
- The repo's README documents the new token, the project field and the page.

## Left to the builder

- Exact launcher file content format and slug rules; handling of a renamed project's file.
- Column layout at narrow widths; how dimmed done rows look.
- Error message wording, following the README's existing tone.
- Whether `parseFeatures` keeps inline markdown links in descriptions as text or links.
