#!/usr/bin/env node
// `dash`: the Dashboard OS command line, for you, your Orca bots and any coding agent.
// Every write lands in the same dashboard.json the Orca panel shows, and the panel updates live.
import { apply, brief, dataPath, ensure, findProject, findSpace, read, spaceOf } from '../lib/store.mjs'
import { syncGitlab } from '../lib/gitlab.mjs'
import { exportProjects, readOrcaRemotes, readProjectExport } from '../lib/project-share.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const HELP = `dash: read and update Dashboard OS

Read
  dash brief [--space work|home|all] [--json]     Focus, outstanding, inbox, recent, projects
  dash list tasks|ideas|projects|log [--space s] [--project p] [--all] [--json]
  dash sync-gitlab --project <name|id> [--json]   Pull issues from a linked GitLab project

Capture
  dash idea "text" [--project p] [--space s]
  dash task "title" [--project p] [--phase name] [--space s] [--priority high|normal|low] [--assignee who] [--focus] [--notes n]
  dash log "what happened" [--project p] [--kind note|progress|done|decision|blocker]

Update
  dash done <taskId>                     Mark a task done
  dash start <taskId>                    Mark a task doing
  dash block <taskId> [--notes why]      Mark a task blocked
  dash focus <taskId> [--off]            Pin or unpin a task to Focus
  dash update-task <taskId> [--title t] [--status s] [--priority p] [--assignee a] [--project p] [--phase name] [--notes n]
  dash promote <ideaId> [--project p]    Turn an idea into a task
  dash archive <ideaId>
  dash project "name" [--space s] [--phase ph] [--add-phase name]... [--goal g] [--next n] [--gitlab <project-url>]
  dash update-project <name|id> [--phase ph] [--next n] [--status active|paused|done] [--space s] [--orca <orcaProjectId>]
                                [--gitlab <project-url>] [--features <wiki-doc-url>]
                                [--add-phase name]...  Append phases in order. --phase selects the current phase.
                                [--notes <wiki-doc-url>] [--add-repo <orcaProjectId>[,<project-url>]] [--remove-repo <orcaProjectId|project-url>]

Share
  dash export-projects [name …] > file.json      Save your projects' links to share them
  dash import-projects <file> [--json]           Add projects from a colleague's file

Identity
  --by <who>   Who is writing: "me" (default, or $DASH_BY), "bot:<Bot name>", "agent:claude"...
               Bots and agents should always pass --by so the dashboard shows who did what.

Ids may be given by their unique ending (e.g. a1b2). Projects match by id, name or name prefix.
Set DASH_DIR to use another data folder.`

function parse(argv) {
  const pos = []
  const flags = {}
  const booleans = new Set(['json', 'all', 'focus', 'off', 'help'])
  const values = new Set(['space', 'project', 'by', 'priority', 'assignee', 'notes', 'status', 'kind', 'phase', 'goal', 'next', 'title', 'text', 'name', 'orca', 'gitlab', 'features', 'add-repo', 'remove-repo', 'limit'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') { pos.push(...argv.slice(i + 1)); break }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const key = a.slice(2, eq < 0 ? undefined : eq)
      if (booleans.has(key)) {
        if (eq >= 0) throw new Error(`--${key} does not take a value`)
        flags[key] = true
      } else {
        if (key !== 'add-phase' && !values.has(key)) throw new Error(`Unknown option --${key}`)
        const value = eq < 0 ? argv[++i] : a.slice(eq + 1)
        if (value === undefined || value.startsWith('--')) throw new Error(`--${key} requires a value`)
        if (key === 'add-phase') (flags[key] ??= []).push(value)
        else flags[key] = value
      }
    } else pos.push(a)
  }
  return { pos, flags }
}

let parsed
try { parsed = parse(process.argv.slice(2)) } catch (error) { console.error(`dash: ${error.message}`); process.exit(1) }
const { pos, flags } = parsed
const [cmd, ...rest] = pos
const by = flags.by || process.env.DASH_BY || 'me'
const text = rest.join(' ')
const json = Boolean(flags.json)

function out(value, human) {
  if (json) console.log(JSON.stringify(value, null, 2))
  else console.log(human ?? JSON.stringify(value, null, 2))
}

function op(name, args) {
  const { result } = apply(undefined, name, args)
  return result
}

/** A command's stdout; throws when it cannot run or fails. Windows installs Orca's CLI as orca.cmd. */
function runCommand(file, args) {
  const options = { encoding: 'utf8', timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
  try {
    return execFileSync(file, args, options)
  } catch (error) {
    if (error.code !== 'ENOENT' || process.platform !== 'win32' || file !== 'orca') throw error
    return execFileSync('orca.cmd', args, { ...options, shell: true })
  }
}

/** File text as UTF-8, UTF-8 with a BOM, or UTF-16 (what PowerShell's `>` writes). */
function textOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le')
  return bytes.toString('utf8').replace(/^\uFEFF/, '')
}

const short = (id) => (id ? id.split('_').pop() : '')

function taskLine(data, t) {
  const p = data.projects.find((x) => x.id === t.projectId)
  const bits = [
    t.status === 'done' ? '[x]' : t.status === 'doing' ? '[>]' : t.status === 'blocked' ? '[!]' : '[ ]',
    t.focus ? '*' : ' ',
    t.title,
    p ? `(${p.name})` : '',
    t.phase ? `[${t.phase}]` : '',
    t.priority !== 'normal' ? `#${t.priority}` : '',
    t.assignee !== 'me' ? `@${t.assignee}` : '',
    `{${short(t.id)}}`
  ]
  return bits.filter(Boolean).join(' ')
}

async function main() {
  if (flags.help) return console.log(`${HELP}\nData: ${dataPath()}`)
  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
      console.log(HELP)
      return
    case 'path':
      console.log(ensure().file)
      return
    case 'brief': {
      const data = read()
      const b = brief(data, { space: !flags.space || flags.space === 'all' ? 'all' : findSpace(data, flags.space) })
      if (json) return out(b)
      const lines = [`Dashboard brief (${b.space})`, '', 'FOCUS']
      lines.push(...(b.focus.length ? b.focus.map((t) => '  ' + taskLine(data, t)) : ['  (nothing pinned)']))
      lines.push('', 'PROJECTS')
      for (const p of b.projects)
        lines.push(`  ${p.name} [${p.space || 'unsorted'}] ${p.phase ? '· ' + p.phase : ''} · ${p.open} open, ${p.done} done${p.next ? ' · next: ' + p.next : ''}`)
      lines.push('', `OUTSTANDING (${b.outstanding.length})`)
      lines.push(...b.outstanding.slice(0, 20).map((t) => '  ' + taskLine(data, t)))
      lines.push('', `INBOX (${b.inbox.length})`)
      lines.push(...b.inbox.slice(0, 10).map((i) => `  - ${i.text} {${short(i.id)}}`))
      lines.push('', 'RECENT')
      lines.push(...b.recent.slice(0, 8).map((l) => `  ${new Date(l.at).toLocaleString()} · ${l.by} · ${l.text}`))
      return console.log(lines.join('\n'))
    }
    case 'list': {
      const data = read()
      const what = rest[0] || 'tasks'
      const space = !flags.space || flags.space === 'all' ? null : findSpace(data, flags.space)
      const project = flags.project ? findProject(data, flags.project) : null
      if (flags.project && !project) throw new Error(`No project matches "${flags.project}"`)
      const inScope = (item) =>
        (!space || spaceOf(data, item) === space) &&
        (!project || item.projectId === project.id)
      if (what === 'tasks') {
        const tasks = data.tasks.filter((t) => (flags.all || t.status !== 'done') && inScope(t) &&
          (flags.phase === undefined || t.phase === flags.phase))
        return out(tasks, tasks.map((t) => taskLine(data, t)).join('\n') || '(no tasks)')
      }
      if (what === 'ideas') {
        const ideas = data.ideas.filter((i) => (flags.all || i.status === 'inbox') && inScope(i))
        return out(ideas, ideas.map((i) => `- ${i.text} {${short(i.id)}} by ${i.by}`).join('\n') || '(inbox empty)')
      }
      if (what === 'projects') {
        const ps = data.projects.filter((p) => (!space || p.space === space) && (!project || p.id === project.id))
        return out(ps, ps.map((p) => `${p.name} [${p.space || 'unsorted'}] ${p.status} ${p.phase ? '· ' + p.phase : ''} {${short(p.id)}}`).join('\n') || '(no projects)')
      }
      if (what === 'log') {
        const entries = data.log.filter(inScope).slice(0, Number(flags.limit) || 30)
        return out(entries, entries.map((l) => `${new Date(l.at).toLocaleString()} · ${l.by} · [${l.kind}] ${l.text}`).join('\n'))
      }
      throw new Error(`Unknown list "${what}"`)
    }
    case 'idea': {
      const i = op('addIdea', { text, project: flags.project, space: flags.space, by })
      return out(i, `Idea captured {${short(i.id)}}`)
    }
    case 'task': {
      const t = op('addTask', {
        title: text,
        project: flags.project,
        phase: flags.phase,
        space: flags.space,
        priority: flags.priority,
        assignee: flags.assignee,
        focus: Boolean(flags.focus),
        notes: flags.notes,
        status: flags.status,
        by
      })
      return out(t, `Task added {${short(t.id)}}`)
    }
    case 'log': {
      const l = op('log', { text, project: flags.project, space: flags.space, kind: flags.kind, by })
      return out(l, 'Logged.')
    }
    case 'done':
    case 'start':
    case 'block': {
      const status = { done: 'done', start: 'doing', block: 'blocked' }[cmd]
      const patch = { status }
      if (flags.notes) patch.notes = flags.notes
      const t = op('updateTask', { id: rest[0], patch, by })
      return out(t, `${t.title} → ${status}`)
    }
    case 'focus': {
      const t = op('updateTask', { id: rest[0], patch: { focus: !flags.off }, by })
      return out(t, `${t.title} ${flags.off ? 'unpinned' : 'pinned to Focus'}`)
    }
    case 'update-task': {
      const patch = {}
      for (const k of ['title', 'status', 'priority', 'assignee', 'notes', 'project', 'space', 'phase']) if (flags[k] !== undefined) patch[k] = flags[k]
      const t = op('updateTask', { id: rest[0], patch, by })
      return out(t, `Updated ${t.title}`)
    }
    case 'promote': {
      const t = op('promoteIdea', { id: rest[0], projectId: flags.project, by })
      return out(t, `Promoted to task {${short(t.id)}}`)
    }
    case 'archive': {
      const i = op('updateIdea', { id: rest[0], patch: { status: 'archived' } })
      return out(i, 'Archived.')
    }
    case 'project': {
      const p = op('addProject', { name: text, space: flags.space, phase: flags.phase, addPhases: flags['add-phase'], goal: flags.goal, next: flags.next, gitlabUrl: flags.gitlab, featuresPage: flags.features })
      return out(p, `Project added {${short(p.id)}}`)
    }
    case 'update-project': {
      const patch = {}
      for (const k of ['name', 'phase', 'goal', 'next', 'status', 'space']) if (flags[k] !== undefined) patch[k] = flags[k]
      if (flags.orca !== undefined) patch.orcaProjectId = flags.orca === true ? null : flags.orca
      if (flags.gitlab !== undefined) patch.gitlabUrl = flags.gitlab
      if (flags['add-phase'] !== undefined) patch.addPhases = flags['add-phase']
      if (flags.features !== undefined) patch.featuresPage = flags.features
      if (flags.notes !== undefined) patch.meetingNotes = flags.notes
      if (flags['add-repo'] !== undefined || flags['remove-repo'] !== undefined) {
        let repos = findProject(read(), rest[0])?.repos || []
        if (flags['remove-repo'] !== undefined) repos = repos.filter((r) => r.orcaProjectId !== flags['remove-repo'] && r.gitlabUrl !== flags['remove-repo'])
        if (flags['add-repo'] !== undefined) {
          const repo = { orcaProjectId: null, gitlabUrl: null }
          for (const part of flags['add-repo'].split(',').map((x) => x.trim()).filter(Boolean)) {
            if (part.includes('://')) repo.gitlabUrl = part // the store refuses one that is not HTTPS
            else repo.orcaProjectId = part
          }
          repos = [...repos, repo]
        }
        patch.repos = repos
      }
      const p = op('updateProject', { id: rest[0], patch })
      return out(p, `Updated ${p.name}`)
    }
    case 'sync-gitlab': {
      const r = await syncGitlab(undefined, flags.project)
      return out(r, `GitLab issues synced · ${r.added} added · ${r.updated} updated`)
    }
    case 'export-projects':
      return console.log(JSON.stringify(exportProjects(read(), rest), null, 2))
    case 'import-projects': {
      if (!rest[0]) throw new Error('Give the file to import: dash import-projects <file>')
      let content
      try { content = textOf(fs.readFileSync(rest[0])) } catch { throw new Error(`Cannot read ${rest[0]}`) }
      const projects = readProjectExport(content)
      const { links, error } = readOrcaRemotes(runCommand)
      const r = op('importProjects', { projects, links })
      if (json) return out({ ...r, orcaError: error })
      const named = (list) => list.map((x) => `${x.name} (${x.reason})`).join(', ')
      const lines = [`${r.added.length} added · ${r.linked.length} linked to your Orca repos`]
      if (r.unlinked.length) lines.push(`Not linked: ${named(r.unlinked)}`)
      if (r.skipped.length) lines.push(`Skipped: ${named(r.skipped)}`)
      if (error) lines.push(error)
      // Ids, not names: names come from someone else's file and are pasted into a shell.
      if (r.sync.length) {
        const now = read()
        const names = r.sync.map((id) => now.projects.find((p) => p.id === id)?.name).filter(Boolean)
        lines.push(`Fetch their GitLab issues and epics (${names.join(', ')}):`, ...r.sync.map((id) => `  dash sync-gitlab --project ${id}`))
      }
      return console.log(lines.join('\n'))
    }
    default:
      throw new Error(`Unknown command "${cmd}". Run: dash help`)
  }
}

try {
  await main()
} catch (error) {
  console.error(`dash: ${error.message}`)
  process.exit(1)
}
