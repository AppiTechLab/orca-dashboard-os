# Managing software projects with Outline, GitLab, and Orca

Use the Appitech wiki to explain what a feature should do and why it matters. Use GitLab to agree who will deliver it and how the team will check the result. Open the project's Dashboard OS page in Orca to pick up the work.

| Question | Where to look or write |
| --- | --- |
| Why did we agree to build this? | **Outline** — meeting notes, the decision, and the feature description. |
| What is planned for the next version? | **Outline** — the project's **Features** page gives stakeholders a short summary and links to the GitLab milestone. |
| Who owns it, what is blocked, and what needs review? | **GitLab** — the issue, its assignee, the issue board, and the merge request. |
| Where did I leave off? | **Orca** — **Outstanding** shows imported issues, **Focus** holds today's priorities, and the project page links to workspaces. |

## Choose the next task across projects

Open **Dashboard → Projects** in Orca. Each card shows how many tasks are **to do**, **in progress**, **blocked**, and **done**. Select **Open project wiki** to read the linked Outline Features page beside the workspace. For a project still being set up, **Wiki pages** lets you search Outline by project name.

Select the title beside **Next task** to review the suggestion and pin it to **Focus**. Orca considers tasks that are to do or already in progress. It prefers pinned work first, then work in progress, then higher priority. To pick a different task or review a blocker, open the project by name and expand **Open tasks**. The counts reflect local dashboard tasks and the latest GitLab issue sync.

For a shared entry point in Outline, create a **Project dashboard** page with one row per active project. Link each project name to its Features page and each delivery board to GitLab. Use the last column for the decision or blocker the team should discuss at its next review. Pin this page under **Wiki pages** in Orca so people can reach it from any participating project.

| Project and Features page | GitLab delivery board | Next decision or blocker |
| --- | --- | --- |
| Study tools | Study tools issue board | Confirm which session fields researchers need in the CSV. |

## From a meeting decision to a release

Suppose a researcher asks to export selected sessions as a CSV so they can analyse a subset of a study.

1. **Capture the decision in Outline.** Record who needs the export and what “selected sessions” means. Add a line to the project's **Features** page under **Not planned yet**. Link to the meeting note or a dedicated feature page if someone picking up the work will need that context.
2. **Commit the work in GitLab.** When the team agrees to deliver the export, create an issue, assign an owner, and choose a milestone. Give the reviewer a concrete acceptance check, such as “Select two of five sessions and export. The CSV contains a header and exactly two data rows, one for each selected session.” Put the Outline URL in the issue description. Move the feature line under the planned version in Outline and link it back to the issue.
3. **Pick it up in Orca.** Find the synced issue under **Outstanding** and add it to **Focus**. Open the workspace or hand the feature to an agent. When a branch exists, add its exact name to the feature line so Orca can match the workspace. Keep personal reminders in Orca. Record blockers and requests for review in GitLab, where teammates will see them.
4. **Review and release.** Open a GitLab merge request with the acceptance check and its result. If merging completes issue 42, include `Closes #42` in the description so GitLab can close it on merge to the default branch. Mark the Outline feature 🔀 when merged. When a release includes it, mark it 🚀, check the box, and link to the release so the researcher can find the version they need.

A small bug can go straight into GitLab. An idea can stay in the meeting notes until the team wants to consider it for a release.

## Write a Features entry Orca can read

Use a version heading and one checklist line per feature, tagged `#PM/feature`. The example shows the CSV feature after implementation starts. Replace the sample links, version, and branch with the project's own values.

```markdown
## Planned

### Study tools 1.2

[Milestone 1.2](https://gitlab.example.org/team/study-tools/-/milestones/3)

- [ ] 🔧 [**Export selected sessions as CSV**](/doc/export-selected-sessions-XXXXXXXXXX) — branch `feat/42-session-export` · [#42](https://gitlab.example.org/team/study-tools/-/issues/42) #PM/feature

## Not planned yet

- [ ] 💡 **Save export presets** — reuse a column selection across studies. #PM/feature
```

Use 💡 for an idea or planned feature, 🔧 for work on a branch, 🔀 for merged code, and 🚀 for a feature included in a release.

## Connect a project in Dashboard OS

1. In the Orca dashboard, open the project editor. Enter the **GitLab project URL** and the **Wiki Features page** URL from `wiki.appitech.hevs.ch`. Pin the meeting-notes page if the team uses it regularly.
2. Save and select **Sync GitLab issues** on the project card. Enable **Sync GitLab issues every 15 minutes** for periodic updates. For a private repository, authenticate the GitLab CLI (`glab`) with the project's GitLab host. Reading the Features page requires an Outline key with read access in `DASH_OUTLINE_TOKEN` in Orca's environment. Restart Orca after changing its environment.
3. Open the project by name. Check that a known feature appears under its planned version and that its issue opens in GitLab. The dashboard pulls issue updates from GitLab. Edits to dashboard tasks stay local, so change shared assignees, due dates, and issue status in GitLab.

## Use each view in the right meeting

Start the day in Orca by choosing the next issue or resuming a workspace. In the weekly delivery review, open the GitLab milestone and decide who will clear each blocker or review each open merge request. In stakeholder meetings, open the Outline Features page to discuss scope, record decisions, and show which version people can use.
