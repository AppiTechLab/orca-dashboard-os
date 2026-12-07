# Project page: Last worked on

## Why

When you open a project page, you want to check the work finished since yesterday: what was
asked (the issue) and what was changed (the merge request), each one click away.

## What

A **Last worked on** card on the project page, first under the header, listing in one list,
newest first:

- issues of the project closed in the last 24 hours;
- merge requests of the project merged in the last 24 hours.

Each line: the title as a link that opens in Orca's internal navigator (`gitlab-open`), then
`#12` or `!7`, who closed or merged it, and when ("3h ago", exact time on hover). The card's
count badge gives the number of lines. When nothing is in the window: "Nothing closed or
merged in the last 24 hours", with the project's last sync time, since the list is only as
fresh as the last GitLab sync.

The window is a strict rolling 24 hours from now, re-checked on each render (the page already
re-renders every minute).

## Approaches considered

- **A. Closed issues only.** Smallest, but the code change is two clicks away.
- **B. Closed issues and merged merge requests in one list.** Chosen: the diff is one click
  away, for one small sync addition.
- **C. Each closed issue paired with its merge request.** Tidiest to review, but needs an
  extra GitLab call per closed issue or guessing from "Closes #12" text. Dropped.

## How

- **Sync (`lib/gitlab.mjs`):** keep `closedBy` (GitLab's `closed_by.username`) on each issue
  record; keep `mergedAt` (`merged_at`) and `mergedBy` (`merged_by.username`, else
  `merge_user.username`) on each merge request. Issues already store `doneAt` from
  `closed_at`.
- **GitLab view (`lib/gitlab-view.mjs`):** pass `doneAt` and `closedBy` through to the view's
  tasks.
- **Page (`ui/app.ts`):** build the list from the project's done tasks with `doneAt` in the
  window and its merge requests with `state === 'merged'` and `mergedAt` in the window. Render
  it as a card like the page's other cards, reusing the dashboard's timeline rows.
- Merge requests synced before this change have no `mergedAt` until the next sync and are
  left out until then.

## Not doing

- No pairing of issues with merge requests (approach C).
- No setting for the window length; no change to the dashboard's own Last worked on.

## Tests

- Sync keeps `closedBy`, `mergedAt`, `mergedBy`; the GitLab view passes `doneAt` and
  `closedBy`.
- The card shows an issue closed and a merge request merged inside the window, newest first,
  with their links and refs; leaves out older ones, open issues and unmerged merge requests;
  shows the empty message with the last sync time.
