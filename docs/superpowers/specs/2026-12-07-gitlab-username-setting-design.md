# GitLab username setting

## Intent

Dashboard OS is being shared with a teammate, who installs it on their own machine with their own
data folder. Focus (and everything else that means "me") must show the issues assigned to the
person using the dashboard. Today "me" is the account the GitLab sync signs in with
(`DASH_GITLAB_TOKEN`, else the `glab` login). A setting lets each person name their GitLab
username directly, for when the sync account is not the account their issues are assigned to.

## Goals

- A plugin setting **GitLab username** (`gitlabUser`), beside *Data folder* and *Agent for hand-offs*.
- Blank: behaviour unchanged ("me" is the signed-in sync account).
- Set: an issue is "me" when that username is among its assignees. This drives Focus, the
  Outstanding *Mine* filter, and the assignee chip (no chip for your own issues).
- Takes effect as soon as the setting changes, without a GitLab sync.
- Each project page gets its own **Focus** card with the same rule: that project's open issues
  assigned to "me".

## Non-goals

- Sharing one data folder between people.
- Showing several people's issues, or switching quickly between people.
- Packaging or install instructions for the teammate (manifest still points at the upstream repo;
  follow-up).
- The `dash` CLI: it keeps its current notion of "me".

## Anti-goals

- Changing saved data: `dashboard.json` keeps what the sync wrote.

## Approaches

- **A. Match at display time (chosen).** `gitlabView` re-derives each issue's assignee from the
  saved `gitlab.assignees` list using the setting. Immediate, no re-sync, no saved-data change, and
  the CLI can't contradict it.
- **B. Decide "me" at sync time.** The sync would use the setting instead of the signed-in account.
  Needs a full re-sync after each change, and `dash sync-gitlab` (bots, agents) can't read plugin
  settings, so it would keep writing the signed-in account. Dropped.

## Design

- Manifest: new string setting `gitlabUser`, default `""`, title *GitLab username*, description
  saying blank means the account the GitLab sync signs in with.
- Worker `dash.get`: reads the setting and passes it to `gitlabView(data, { me })`. A settings
  change already triggers a reload of open panels.
- `gitlabView`: when `me` is set, for each issue with a saved `assignees` array,
  assignee = `'me'` if the list contains `me`, else `'@' + first assignee`, else `'Unassigned'`
  (the sync's own rule). Issues without a saved `assignees` array keep their saved assignee.
  `focus` follows the derived assignee.
- Username matching: trimmed, a leading `@` dropped, case-insensitive (GitLab usernames are).
- Project page: a **Focus** card (`pageWidget`, star icon), first on the page above *Last worked
  on*. It lists the project's open tasks with `focus` set (the same tasks the dashboard's Focus
  shows, filtered to this project), sorted by due date like the dashboard's Focus, using `taskRow`
  without the project chip. Header count = number listed. Empty: "No open GitLab issues assigned
  to you in this project." The issues also stay in *Open tasks*, as Focus and Outstanding overlap on
  the dashboard. Placement first is Claude's call.

## Left to the builder

- Test placement and names; README wording for the new setting.
