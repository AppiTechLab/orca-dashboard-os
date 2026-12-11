# Export and import the project list

## Why

A colleague who installs Dashboard OS starts with an empty dashboard and has to connect every
project by hand. Exporting your project list to a file lets them start from it. It is a
**one-time starting point**: no later syncing between dashboards.

## Approaches

- **A. Two `dash` commands** (chosen): `dash export-projects` and `dash import-projects <file>`.
  Small, easy to test, and fits the install step colleagues already do in a terminal.
- B. Export/Import buttons in the dashboard: about twice the work, and the sandboxed page may not
  be allowed a file picker. Not worth it for a one-time step.
- C. Both: most cost, no extra value for a one-time step.

## What it does

```
dash export-projects [name …] > lab-projects.json
dash import-projects lab-projects.json
```

**Export** writes JSON to stdout: every project, or only the ones named. Each project carries only
what is shareable:

- name, space (by name, e.g. "Day work"), status, goal;
- GitLab link of the project and of each extra repository, and whether GitLab auto-sync is on;
- wiki Features page, pinned wiki pages, meeting notes page;
- local phases, only for projects without GitLab (GitLab projects get their phases from epics).

It leaves out Orca project IDs (they differ on each machine), tasks, Focus, ideas, the log, the
"next" line, synced GitLab issues/epics/merge requests and feature workspaces. The file holds no
tokens: the dashboard never stores any.

**Import** adds each project of the file:

- A project whose name or GitLab link is already on the dashboard is **skipped**, so a second
  import does not duplicate anything. Nothing existing is changed.
- It asks Orca for the colleague's repos (`orca repo list --json`), reads each git repo's remote
  URLs, and links a project's repository to the Orca repo whose remote is the same GitLab project
  (`git@gitlab.com:a/b.git` and `https://gitlab.com/a/b` match). An Orca repo already linked to
  another dashboard project is left alone.
- If Orca or git cannot be reached, projects are still added, unlinked, and the report says so.
- A space name the colleague does not have falls back to no space (unsorted).
- It prints a report, e.g.
  `6 added · 4 linked to your Orca repos · skipped: xrxp (already there) · not linked: sandbox, entire-brain (no matching repo)`,
  and ends with one `dash sync-gitlab --project <id>` line per added GitLab project (the sync command needs a project; ids, because names come from someone else's file and get pasted into a shell).

A file that is not a Dashboard OS project export is refused with a clear message before anything
is written.

## Calls I made (correct me)

- File marker: `{ "kind": "dashboard-os-projects", "version": 1, "projects": [...] }`.
- Space travels by name, not id, so custom spaces map when the colleague has one with that name.
- "next" is left out: it is your own working note, not a project fact.
- Import does not run the GitLab sync itself; it tells the user to.
- The wiki install page gets one line about it in the checklist, and the README a short section.

## Left to the builder

Where the remote matching lives (a small `lib/` module, tested with fake Orca and git output), and
the exact report wording.
