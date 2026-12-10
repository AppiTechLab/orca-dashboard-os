# Open and closed epics on the project page

## Intent

On a project page, see at a glance which epics are finished and which still need work. Today the
page lists every epic of the project alike, so finished epics sit among the live ones (in the
header's epic list, and as empty sections of the **Open tasks** card).

An epic is **done when it is closed in GitLab**. GitLab stays the record: an epic whose issues are
all closed but which is still open in GitLab counts as open.

## Goals

- The GitLab sync saves each epic's state (open or closed).
- On the project page, the header's epic list and the **Open tasks** card show open epics as today,
  and closed epics in a folded **Closed (n)** group after them.
- An epic whose state is not known yet (never synced since this change, or GitLab could not say)
  counts as open.

## Non-goals

- The dashboard's **Outstanding** card keeps grouping by epic as today.
- Closing or reopening epics from the dashboard. That stays in GitLab.
- Hints about open epics whose issues are all done (considered and dropped: GitLab decides).
- The *Choose current epic* list in the project editor is unchanged.

## Anti-goals

- Open work hidden in a folded group. *(Claude's call)* A closed epic that still has open issues
  stays among the open sections of **Open tasks**, marked "closed in GitLab", so its issues stay
  visible.
- A failed state lookup failing the sync. Issues and other epics still sync.

## Approaches

- **A. Ask GitLab for the missing states (chosen).** The group epic list already returns each
  epic's `state`. Epics that only arrive as an issue's parent (they live in another group, such as
  careconverse's epics in `appitech/internal/heds`) carry `group_id` and `iid` but no state, so
  the sync asks `GET /groups/:group_id/epics/:iid` once for each of those. A handful of requests per
  sync; every epic gets its state.
- **B. Group list only.** No extra requests, but epics from other groups would always show as open.
  Dropped: careconverse's epics could never be sorted.
- **C. GraphQL work items.** One request for everything, but rewrites a sync that works. Dropped:
  too much change for this.

## Design

- `lib/gitlab.mjs`: `epicRecord` keeps `state` (`'opened'` or `'closed'`) when GitLab sends it.
  After reading issues and the group list, each parent epic not in the group list and with a
  `group_id` is fetched by `group_id` and `iid` to get its state. A failed lookup leaves that
  epic's state unknown and adds one entry to the sync's `failed` list ("Epic states: …").
- `lib/epics.mjs`: `refreshEpicPhases` carries `state` through to `project.gitlabEpics`.
- `ui/project.ts` header: open epics in the existing ordered list; closed ones in a
  `<details>` **Closed (n)** after it, folded, each still linking to GitLab. The current epic keeps
  its "(current)" mark wherever it sits. *(Claude's call)*
- `ui/app.ts` **Open tasks** card: sections for open epics (and for closed epics that still have
  open issues, marked "closed in GitLab"), then **Unassigned**, then a folded **Closed (n)** listing
  the other closed epics by name with their GitLab links. *(Claude's call: Unassigned stays with the
  open work.)*
- Projects without GitLab epics (local phases) are unchanged.

## Testing

- Sync: group epics keep their state; a parent epic from another group gets its state from the
  extra request; a failed lookup is reported and leaves the epic open.
- Project page: closed epics appear only in the folded group; a closed epic with open issues stays
  visible; an epic without a state counts as open.

## Left to the builder

- Wording and styling of the folded group, matching the page's existing `details` groups.
