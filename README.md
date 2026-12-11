# Dashboard OS

A personal command centre built into [Orca](https://github.com/stablyai/orca) as a plugin. It shows
what you worked on last, where each project stands, what's outstanding, and an inbox for ideas. It
splits **Day work** from **Home & side** projects, and your bots and agents can write to it.

The dashboard reads issues, group epics and merge requests from its linked GitLab repositories.
Focus shows open issues assigned to you, ordered by due date. "You" is the **GitLab username** in
the plugin's settings, or the account the GitLab sync signs in with when that is blank, so each
person sharing the plugin sees their own issues. Last worked on shows recent issue
and merge request updates. Outstanding groups open issues by project and epic. Idea inbox uses
the GitLab labels `idea` and `proposal`. Use the search field to filter issues and activity.
Project names open their dashboard pages. GitLab links open in Orca's internal navigator.
Space assignments, layout preferences, wiki and workspace shortcuts are dashboard settings.

## Install

This is the AppiTech lab's fork of [TonyKey/orca-dashboard-os](https://github.com/TonyKey/orca-dashboard-os),
with the lab's changes. Install it from here; Orca lists it as `appitechlab.dashboard-os`. If you
installed the original before, remove it first with `orca plugin uninstall tonykey.dashboard-os`.

Needs Orca 1.4.291 or newer, with plugins turned on (Settings → Plugins → *Turn on plugins*).

```sh
# 1. Install. Orca first shows the access it asks for and prints an approval fingerprint.
orca plugin install AppiTechLab/orca-dashboard-os@main

# 2. Read the access list. If you're happy with it, re-run with the fingerprint it printed.
orca plugin install AppiTechLab/orca-dashboard-os@main --approve ap1-…

# 3. Let Orca open the full-width dashboard (its launcher file must sit inside an Orca folder).
mkdir -p ~/orca/dashboard && orca repo add --path ~/orca/dashboard --kind folder
```

Then, in Orca:

1. Open the **Dashboard** panel in the right sidebar (gauge icon).
2. Run **Dashboard OS: Install dash CLI** from the command palette, so you, your bots and your
   agents can use `dash` in any terminal. If it says `~/.local/bin` isn't on your PATH, add it.
3. Under **Projects**, sort your Orca projects into *Day work* or *Home & side*.
4. Press **⌥⌘D** for the full dashboard.

**What it asks for, and why:** it runs a Node worker on your machine (to read and write
`~/orca/dashboard/dashboard.json`). It reads your projects, workspaces and agent status (*Last worked
on*, *Projects*). It reads the titles of your past agent sessions, never their content. It opens
workspaces and files (*Open* buttons and the full view), creates a workspace when you start an agent on a
feature that has none, and starts or resumes agents (the hand-to-agent button and the project page's
*Start agent*, *Resume* and *Plan features from notes*, each only after you confirm). The optional GitLab sync reads issues from a project you link, and a
project page reads the Appitech wiki Features page you link to it.

**Updating:** `orca plugin update appitechlab.dashboard-os` (or `--all`). New access always asks for
approval again. Keep `@main` in the install command: the fork has no version tags, so without it
Orca pins the plugin to the commit you installed and updates never arrive. If you installed it
without `@main`, run the install command above once more; Orca keeps your approval and data.

### Or let your agent install it

Paste this into Claude, Codex or any agent running in an Orca terminal:

> Install the Dashboard OS Orca plugin for me. Run `orca plugin install AppiTechLab/orca-dashboard-os@main --json`.
> It will stop with `approval_required`: show me the access it lists and the publisher, and wait for my
> OK. Only then re-run it with the `--approve` fingerprint Orca printed (never invent one). Next run
> `mkdir -p ~/orca/dashboard && orca repo add --path ~/orca/dashboard --kind folder`, then
> `orca plugin open appitechlab.dashboard-os --panel dashboard`. Tell me to run *Dashboard OS: Install dash CLI*
> from Orca's command palette. Finally, read `docs/BOTS.md` in the plugin's repository
> (https://github.com/AppiTechLab/orca-dashboard-os) and summarise how my bots should use `dash`.

### Start from a colleague's project list

A new dashboard starts empty. To hand a colleague your projects instead of having them connect each
one, export the list and send them the file:

```sh
dash export-projects > lab-projects.json            # every project
dash export-projects careconverse xrxp > some.json  # or only the ones named
```

The file holds each project's name, space, status, goal, GitLab links, wiki Features page, pinned
wiki pages and meeting notes, and local phases for projects without GitLab. It leaves out your tasks,
Focus, ideas, log, "next" notes and Orca links. It never holds a token. Your colleague runs:

```sh
dash import-projects lab-projects.json
dash sync-gitlab --project careconverse   # once per GitLab project: the import prints each command
```

The import adds the projects and links each GitLab link to the colleague's Orca repo with the same
git remote (`git@gitlab.com:group/app.git` matches `https://gitlab.com/group/app`). Projects already
on their dashboard, by name or GitLab project, are skipped and left as they are, so it is safe to run
twice. It is a one-time starting point: later changes on either side are not shared.

### Brief your bots

Send each Orca bot `docs/BOTS.md` with its identity, e.g. `--by "bot:Project Manager"`. They then add
ideas to your inbox, record agreed tasks and log decisions, and everything shows up live.

### Pull tasks from GitLab

Open a dashboard project's editor, paste its **GitLab project URL**, and save. Select
**Sync GitLab issues** on the project card. Open issues appear under **Outstanding**.
Closed issues count toward project progress. Click an imported task to see its issue number,
URL, description, labels, milestone, assignees and due date.

For automatic updates, select **Sync GitLab issues every 15 minutes** in the project editor.
The worker syncs overdue projects when Orca starts or wakes, even with the dashboard panel closed.
Each project card shows its last successful sync. After a failed pull, the worker retries in 15 minutes.

Public projects work immediately. For private projects, sign in with `glab auth login`
and make sure the GitLab CLI is on Orca's PATH. Alternatively, set `DASH_GITLAB_TOKEN` to a personal
access token with `read_api` access in the environment that starts Orca or runs `dash`.
Restart Orca after changing its environment. The token is sent only to `gitlab.com` by default.
For a self-managed instance at the root of an HTTPS host, set `DASH_GITLAB_HOST` to its
hostname (including the port if needed). With a token, issues assigned to you appear under **Mine**.
The token stays outside the dashboard file.

Each sync pulls the latest issues into the local dashboard. GitLab changes to an issue's
title, assignee, due date or open/closed state update the corresponding task fields.
Focus, priority and task notes stay local. Clearing the project URL disconnects the project
and keeps previously imported tasks. Dashboard edits stay on your machine.

You can also link an existing project and run a sync from a terminal or scheduled job.

```sh
dash update-project "Client portal" --gitlab https://gitlab.com/my-group/client-portal
dash sync-gitlab --project "Client portal"
```

#### Several repositories

A project can link more than one repository. The project editor's *Orca project* and *GitLab project
URL* are the first one; under **More repositories**, **Add repository** adds a row for each other
Orca project and its GitLab URL. An Orca project can belong to one dashboard project only. Sync,
the *Agent working* badge, workspace counts and the project page use every linked repository. If one
repository fails to sync, the others still do, and the message names the one that failed.

```sh
dash update-project "Client portal" --add-repo repo-id,https://gitlab.com/my-group/client-api
dash update-project "Client portal" --remove-repo https://gitlab.com/my-group/client-api
```

`--remove-repo` takes the Orca project id or the GitLab URL of the repository to unlink.

### Project phases

Open a project and select **Add phases** or **Edit phases**. Use **Add phase** for each stage, in
order, and select **Current** beside the stage in progress. You can rename a phase, move it up,
or remove it before saving. The project page shows the full plan and the card shows the current stage.
The same controls are available in the project card's pencil editor.

**Focus**, at the top of the project page, lists the project's open issues assigned to you (the
same rule as the dashboard's Focus, including the *GitLab username* setting), soonest due first.

**Last worked on**, below it, lists the project's issues closed and merge
requests merged in the last 24 hours, newest first, with who closed or merged each one. Select a
title to check the issue or the merge request's changes. The list is as fresh as the last GitLab sync.

Expand **Open tasks** on the project page to see tasks grouped by phase. Select **Add task**
beside a phase to create a task there. To assign an existing task or GitLab issue, click its
title, choose a **Phase**, and save. **Unassigned** clears the assignment. Renaming a phase
keeps its tasks together. Removing a phase returns its tasks to **Unassigned**.
Assignments are local to the dashboard and survive GitLab syncs.

For GitLab projects, epics closed in GitLab sit in a folded **Closed** group, in the project page's
epic list and in **Open tasks**. A closed epic that still has open issues stays in view, marked
*closed in GitLab*. Epic states update with each GitLab sync.

The CLI also accepts `--phase` on `dash task`, `dash update-task`, and `dash list tasks`.

From the CLI, append phases with repeatable `--add-phase` options and select the current one
with `--phase`, for example `dash update-project "Client portal" --add-phase "Pilot" --add-phase "Launch" --phase "Pilot"`.

### Appitech wiki pages

Select **Wiki pages** on a project card to see pages pinned in the project editor and pages
referenced in that project's task notes or synced GitLab issue descriptions. The search link
opens the Appitech wiki with the project name already filled in. Links open in Orca's browser,
in a split beside the workspace on screen, and reuse that wiki tab on later clicks. If Orca cannot
show the page (no workspace open, or the `orca` command is unavailable), it opens in your usual
browser instead.

### Project pages

Click a project's name on its card to open that project's page in Orca's main area. The top shows
where the project stands: space, status, phase, goal, task progress, *Next*, and links to its
Features page, GitLab project and Orca workspace.

Below, one row per feature listed on the project's Appitech wiki **Features** page, in the wiki's
own groups and order. Only the feature's name, link, branch and issue link come from the wiki. The
rest is read live: the Orca workspace and its last activity, the agent's state (*Working*, *Needs
you*, *Done*), the GitLab merge request and the issue's state. Workspaces whose branch is on no
feature line are listed last. A **wiki behind** mark appears when the wiki's state lags what git and
GitLab show, for example a feature still marked as an idea that already has work or a merged request.

Each row has actions:

- **Open** opens the feature's workspace.
- **Resume** resumes the feature's last agent session.
- **Start agent** asks first, then starts an agent on the feature. When the feature has no workspace
  it creates one, and asks which repository to use when several are linked.
- **Plan features from notes** (at the top) asks first, then starts an agent that reads the project's
  wiki meeting notes and proposes features. It waits for your go-ahead before writing to the wiki.

A started agent is told to read the feature's wiki page to plan, and to track and deliver the work
in GitLab. The dashboard itself never writes to the wiki or to GitLab: it only reads them.

Link the pages in the project editor (**Wiki Features page** and **Wiki meeting notes**, both
`…/doc/…` links) or from a terminal:

```sh
dash update-project "Name" --features <url>
dash update-project "Name" --notes <url>
```

Without a Features page, a pinned wiki page whose link starts with `features-` is used.

Reading the wiki needs an Outline API key with read access: create one in the wiki under
*Settings → API*, and set `DASH_OUTLINE_TOKEN` to it in the environment that starts Orca, then
restart Orca. The key is sent only to `wiki.appitech.hevs.ch` and is never saved. The page
fetches the Features page when it opens and when you select Refresh. If the wiki cannot be reached,
it shows the last copy it fetched, says when that copy is from, and keeps it in `wiki-cache.json`
next to `dashboard.json`.

The page opens from a small launcher file in `projects/` inside the data folder, so that folder
must be in Orca as a folder project, as for the full dashboard.

## Where it shows up

| Surface | How to get there |
| --- | --- |
| **Sidebar panel**: the compact, always-there view | Right sidebar → *Dashboard* (gauge icon) |
| **Full dashboard** in the main area | ⌥⌘D, the status bar item, *Dashboard OS: Open full dashboard*, or the expand button in the panel |
| **Project page** in the main area | Click a project's name on its card |
| **Status bar**: `2 focus · 3 inbox` | Bottom bar. It turns amber when something is blocked |
| **CLI** for you, bots and agents | `dash brief`, `dash idea "…"`, … (see [docs/BOTS.md](docs/BOTS.md)) |
| **Palette** | *Dashboard OS: Open full dashboard* · *Dashboard OS: Install dash CLI* |

## What's on it

- **Focus**: tasks you've starred or that are in progress. When fewer than 3, it suggests what's up next.
- **Last worked on**: a timeline merging Orca agent sessions (live "Running" badges), the dashboard
  log and finished tasks, with a "pick up where you left off" card that opens the workspace.
- **Projects**: one card per project with its phase ("where we are"), progress, next milestone and
  last activity (including Orca workspace activity). New Orca projects appear below the cards so you
  can sort them into a space with one click.
- **Outstanding**: open tasks grouped by project, filterable by *Mine*, *Bots & agents* and *Blocked*.
  A task in a linked project can be **handed to an agent** (the `>_` button). The agent starts in that
  project's latest workspace with instructions to update the dashboard as it works.
- **Idea inbox**: ideas with or without a project. Turn one into a task (→), archive it, or edit it.

**Editable**: everything is editable in place (click any title). The sliders button switches on
*Customize*, where you reorder or hide sections (separately for the panel and the full view) and
rename the spaces.

## Data

Everything lives in `~/orca/dashboard/dashboard.json`: plain JSON, one file, easy to back up or
sync. `Dashboard.orcadash` beside it is the launcher Orca opens as the full view. Change the folder
in Settings → Plugins → Dashboard OS (and set `DASH_DIR` for the CLI to match). Use an absolute
folder path or `~/…`. Concurrent writers must run on one machine against a local filesystem;
back up or sync the data file while writers are idle, not the lock directory.

The CLI installer preserves existing files and unrelated symlinks. Agent hand-offs currently
require a local Orca workspace so the agent can reach the dashboard CLI and data folder.

## Develop

```sh
pnpm install            # Type checking + DOM test dependencies (no build step)
pnpm typecheck
orca plugin test . --json
orca plugin dev watch . --check   # live reload into Orca
```

Layout: `lib/store.mjs` (data model and ops shared by the worker and CLI) · `src/worker.ts` (Orca
worker: file I/O, Orca snapshot, live updates, status bar, agent hand-off) · `ui/` (one responsive app
used as both the panel and the full editor) · `bin/dash.mjs` (CLI).
