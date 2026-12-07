# Project page: drive a project's features from Orca, without copying the wiki

Date: 2026-12-05 · Status: draft, awaiting approval · Replaces the page body described in
`2026-12-05-project-page-design.md` (its launcher, header, wiki fetch and cache stay).

## Why

The user runs projects with three tools, each with one job:

- **Orca**: project management and agent orchestration.
- **The wiki** (wiki.appitech.hevs.ch): long-term knowledge and notes.
- **GitLab**: repositories and tasks.

The project page built so far shows the wiki Features page again as a table (state, name,
description, issue link). That is the wiki's job, already done there. The page should show what
only Orca knows and let the user act on it: for each feature, where its work is, what its agent is
doing, and a way to start or pick up that work. Agents started from the page read the wiki to plan
and do their work in GitLab.

## Goals

- One row per feature, as listed on the project's wiki Features page, in the page's groups and
  order. The wiki supplies only the feature's name, its wiki link, its branch and its issue link.
- Each row shows live state joined on the branch: the Orca workspace and its last activity, the
  agent's state (working, needs you, done), the GitLab merge request, and the linked issue's state.
- From a row the user can open the workspace, start an agent on the feature, or resume its last
  agent session.
- An agent started from a row is told to read the feature's wiki page to plan and to track and
  deliver its work in GitLab.
- From the page the user can start an agent that turns the project's wiki meeting notes into
  features on the wiki.
- Workspaces of the project whose branch is on no feature line are listed too, so no work is hidden.

## Non-goals

- Writing to the wiki or to GitLab from the dashboard. Agents do that; the page only reads.
- Showing wiki text: feature descriptions, decisions, progress notes. The row links to the page.
- Creating GitLab issues, milestones or merge requests from the page.
- Changing the header of the project page, or what the GitLab issue sync does with an issue.

## Anti-goals

- A second place where feature status is kept by hand. Status on the page is derived from git,
  GitLab and Orca every time; nothing about a feature's status is typed into the dashboard.
- A page that is empty when the wiki is unreachable or no token is set: Orca's own data (workspaces
  and agents) must still show.
- Starting an agent without the user confirming it.
- The wiki or GitLab token in `dashboard.json`, logs, or anything the UI receives.

## Approaches considered

Chosen with it, by the user: a dashboard project links to several repositories, rather than one
repository per dashboard project (smaller, but features in other repositories would be link-only).

1. **Features from the wiki as rows, live state joined on the branch** (chosen by the user). Keeps
   the wiki as the list of features, including ideas with no branch yet, and adds only what Orca
   and GitLab know.
2. GitLab milestones and issues as rows. The wiki drops out entirely, but work is no longer grouped
   by feature and a branch with no issue has no row. The user chose features.
3. Orca workspaces as rows, with the wiki link attached when a feature line names the branch.
   Ideas with no branch yet would have no row, and those are what an agent gets started on.
   Dropped; its one strength (showing unlisted workspaces) is kept as the last group of approach 1.

## Design

### What the wiki contributes

`parseFeatures` (in `lib/outline.mjs`) gains a `branch` field per feature: the first inline-code
span that follows the word "branch" in the line's text (`branch \`claude/room-placement\``), or
null. The fetch, cache, token handling and grouping stay as built. `description` is no longer sent
to the UI or kept in the cache. The line's state icon (💡 🔧 🔀 🚀) is kept, but only to detect
that the wiki is behind (below); it is not shown as the row's state.

### Several repositories per project

A Features page often covers several repositories, so a dashboard project links to several
(decided by the user).

- New project field `repos`: an ordered list of `{ orcaProjectId, gitlabUrl }`, each entry holding
  one or both. The project editor shows it as a list to add to, edit and remove from; the CLI gets
  `dash update-project --add-repo` / `--remove-repo` (exact flags left to the builder).
- The existing `orcaProjectId` and `gitlabUrl` stay as they are and count as the first repository,
  so existing data, the Projects widget, the task hand-off and the header keep working unchanged.
  `repos` holds the additional ones. An Orca project can belong to one dashboard project only,
  as today.
- GitLab issue sync, manual and automatic, covers every linked GitLab project. Tasks are already
  told apart by GitLab's global issue id, so issues from two repositories cannot collide. One
  repository failing does not stop the others; the card reports which one failed.
- Merge requests are read from every linked GitLab project.
- New Orca projects offered for sorting in the Projects widget exclude those already linked here.

### The join

For a dashboard project, across all its linked repositories:

- **Workspace**: the Orca workspace, in any linked Orca project, whose `branch` equals the
  feature's branch. With several, the most recently active.
- **Feature without a branch on its line**: the workspace the page itself created for it (see
  *Start agent*), remembered in the dashboard data.
- **Agent**: the workspace's status, which the worker's snapshot already reads with
  `workspace.list { includeStatus: true }`: `working`, `permission` (shown as "Needs you"), `done`,
  or none for `active`/`inactive`. Sessions from the same snapshot give the last session to resume
  when no agent is live. (Found while planning: this needs no per-workspace `agents.list` call.)
- **Merge request**: the merge request, in any linked GitLab project, whose source branch equals
  the feature's branch; the most recently updated when several. When the row has a workspace and
  its repository entry has a GitLab URL, only that repository is searched. Shows its number and state (open, draft, merged,
  closed) and links to it.
- **Issue**: the issue link on the feature line, with open/closed taken from the already synced
  GitLab tasks when that issue is among them; otherwise just the link.

Rows name their repository (the Orca project's name) in the Work column when the project has more
than one. A project not linked to any Orca project shows the rows with wiki link, merge request and issue
only, and a note that linking it to an Orca project adds workspaces and agents.

### Merge requests

New read in `lib/gitlab.mjs`: the project's merge requests (`state=all`, newest first, first 100),
using the same host rule, token and `glab` fallback as the issue sync. A worker handler returns,
per branch, `{ iid, title, state, draft, url, updatedAt }`. Fetched when the page opens and on
Refresh, kept in memory only. If it fails, the column shows "—" and one notice says why; the rest
of the page still renders. No GitLab URL on the project: the column is left out.

### The page

Header unchanged. Below it, one table per wiki group, then the unlisted workspaces:

```
ither_ipc 0.1 · due 2026-12-15 · Milestone 0.1 ↗
 Feature                    Work                          Merge request   Issue      Agent
 Room element placement ↗   claude/room-… · 2h ago        !12 merged      #1 closed  —           [Open] [Resume]
 Aquarium logging ↗         feat/aquarium-log · 5m ago    !14 open        #2 open    ● Working   [Open]
Not planned yet
 PICO 4 Ultra port ↗        claude/diversity-pico · 3d    —               —          Needs you   [Open]
 CI/CD pipeline             No workspace yet              —               —          —           [Start agent]
Workspaces not on the Features page
 —                          spike/hand-tracking · 1d ago  —               —          Done        [Open] [Resume]
```

- Row actions:
  - **Open** (shows the workspace) whenever the row has a workspace.
  - **Resume** whenever the row has a workspace with a past session and no agent working or
    waiting, on every kind of row.
  - **Start agent** on feature rows only, when no agent is working or waiting, and the feature is
    still to build: not on done lines, not when the wiki says released (🚀), not when the merge
    request is merged. Unlisted workspaces get Open and Resume only.
- Rows whose agent needs the user are visually distinct; that is the thing to act on first.
- **Wiki behind** mark on a row, with a tooltip saying what differs, in two cases: the wiki says
  idea (💡) but a workspace or merge request exists; the wiki says idea or on a branch (💡 🔧) but
  the merge request is merged. The mark is a hint; the page changes nothing.
- Done lines (`- [x]`) stay last in their group, dimmed, without Start agent.
- The agent column updates live (the worker already reacts to `agent.status.changed` and workspace
  events). Wiki and merge request data update on open and on Refresh.
- No Features page, no token, or wiki unreachable with no cached copy: the existing notice, then
  every workspace of the project in the last group, so the page still works as an Orca view.

### Start agent

New handler `dash.startFeatureAgent { projectId, feature }` (feature identified by its wiki link,
or its name when the line has no link). The UI asks for confirmation first, naming the feature,
the agent (the plugin's existing agent setting) and the workspace or "a new workspace".

- Workspace exists: `agent.launch` there.
- No workspace, several linked Orca projects: the confirmation asks which repository, preselecting
  the one holding the feature's merge request or issue when there is one, else the first.
- No workspace: `workspace.create` in that Orca project with the agent and prompt. Its name comes
  from the feature's branch when the line has one, else from the feature name in kebab-case.
  `workspace.create` always makes a new branch and Orca derives its name, so the result may differ
  from the wiki's. Therefore the returned workspace id is saved against the feature in the
  dashboard data (a store op, under the lock) for every workspace the page creates. A saved
  workspace wins over the branch match, and the row's merge request is then matched on that
  workspace's real branch. Entries whose workspace no longer exists are ignored.
- When the line names a branch, the prompt gives it and says: if that branch already exists in the
  repository, continue the work from it rather than starting over. The page does not try to find
  out whether it exists.
- Orca project that is a plain folder (no git): `agent.launch` in its folder workspace; there is
  no branch join for such a project, so its rows show wiki link, issue and the folder's agent.
- The prompt, in plain words: work on feature *name* of project *name*; read its wiki page
  (*link*) and the project's Features page (*link*) to plan before changing anything; track and
  deliver the work in GitLab (*that repository's project URL*; the feature's issue *link* when it has one; open a
  merge request); follow the repository's own instructions for branches, commits and wiki updates.
  It does not tell the agent to update dashboard tasks: tasks reach the dashboard through the
  GitLab sync.
- Unlike the task hand-off, this needs no local workspace: the agent does not use the `dash` CLI.
- One launch at a time per feature; a second click while one is starting is refused with a message.

**Resume** calls `agent.resume` with the workspace's most recent session.

### Plan features from meeting notes

Features reach the wiki through agents too: an agent reads the project's meeting notes on the wiki
and writes the features they call for. The page starts that agent; it never writes the wiki itself.

- A page-level button **Plan features from notes**, next to Refresh, shown when the project is
  linked to an Orca project. Confirmation first, as for Start agent.
- New handler `dash.planFeatures { projectId }`: `agent.launch` in the most recent workspace
  among the project's linked Orca projects, one launch at a time per project. The prompt lists the
  linked repositories so new feature lines can say where each feature belongs.
- New optional project field `meetingNotes`: a wiki document link (same validation as
  `featuresPage`), set in the project editor and with `dash update-project --notes <url>`.
- The prompt, in plain words: read the project's meeting notes on the wiki (*link*, or search the
  wiki for the project's meeting notes when none is set) and its Features page (*link*); work out
  which features the notes add, change or drop; list the proposed changes and wait for the user's
  go-ahead; then write them to the wiki following the user's own instructions for feature pages
  and Features-page lines. No code changes in this session.
- While that agent runs or waits, the header shows its state like a row does ("Needs you" when it
  is waiting for the go-ahead). When it is done the user selects Refresh to see the new rows.
- No Features page linked: the button is still offered; the prompt then tells the agent to ask
  before creating one.

## Constraints

- `workspace.create` and `agent.resume` need Orca host API 1.8, newer than the plugin's current
  minimum (`>=1.4.259`). The builder checks which Orca version first ships them,
  raises the minimum in `orca-plugin.json`, and adds any capability they need; the README's access
  list is updated to match. Installed here: Orca 1.4.291.
- Worker does all network and file access; UI payloads are plain JSON; store edits go through
  `lib/store.mjs` ops and its lock; no new dependencies; tests with the existing `orca plugin test`
  setup, with the join as a pure function tested on its own.
- The cache file may still hold `description` from the earlier build; reading it must not fail.
- README: rewrite the *Project pages* section for the new page.

## Left to the builder

- Column layout at narrow widths, and how "Needs you" rows stand out, within the existing styles.
- Exact prompt wording and confirmation text, in the README's tone.
- Where the feature-to-workspace record lives in the data model and how it is cleaned up.
- Whether the join runs in the worker or the UI.
- A group's issue progress next to its milestone link (issues closed / total, matched by milestone
  title among synced tasks): include it if the match is reliable, leave it out otherwise.

## My calls (not decided by the user)

- The "wiki behind" mark and its two rules.
- The group of workspaces not on the Features page.
- Resume as a row action.
- Remembering the workspace created for a branchless feature in the dashboard data.
- Agents are not told to update dashboard tasks.
- Merge requests are read on open and Refresh only, not polled.
- The meeting-notes link is optional, with a wiki search as fallback.
- The planning agent proposes its changes and waits for a go-ahead before writing to the wiki.
- Which rows offer Start agent and Resume.
- Saving the workspace id for every workspace the page creates, and letting the agent pick up an
  existing branch itself.
- Folder (non-git) projects launch in their folder workspace.
- Keeping `orcaProjectId` / `gitlabUrl` as the first repository and adding `repos` for the rest.
- Issue sync covers every linked GitLab project.
