#!/usr/bin/env node
// `dash`: the Dashboard OS command line, for you, your Orca bots and any coding agent.
// Every write lands in the same dashboard.json the Orca panel shows, and the panel updates live.
import { apply, brief, dataPath, ensure, read, spaceOf } from '../lib/store.mjs'

const HELP = `dash: read and update Dashboard OS (data: ${dataPath()})

Read
  dash brief [--space work|home|all] [--json]     Focus, outstanding, inbox, recent, projects
  dash list tasks|ideas|projects|log [--space s] [--project p] [--all] [--json]

Capture
  dash idea "text" [--project p] [--space s]
  dash task "title" [--project p] [--space s] [--priority high|normal|low] [--assignee who] [--focus] [--notes n]
  dash log "what happened" [--project p] [--kind note|progress|done|decision|blocker]

Update
  dash done <taskId>                     Mark a task done
  dash start <taskId>                    Mark a task doing
  dash block <taskId> [--notes why]      Mark a task blocked
  dash focus <taskId> [--off]            Pin or unpin a task to Focus
  dash update-task <taskId> [--title t] [--status s] [--priority p] [--assignee a] [--project p] [--notes n]
  dash promote <ideaId> [--project p]    Turn an idea into a task
  dash archive <ideaId>
  dash project "name" [--space s] [--phase ph] [--goal g] [--next n]          Add a project
  dash update-project <name|id> [--phase ph] [--next n] [--status active|paused|done] [--space s] [--orca <orcaProjectId>]

Identity
  --by <who>   Who is writing: "me" (default, or $DASH_BY), "bot:<Bot name>", "agent:claude"...
               Bots and agents should always pass --by so the dashboard shows who did what.

Ids may be given by their unique ending (e.g. a1b2). Projects match by id, name or name prefix.
Set DASH_DIR to use another data folder.`

function parse(argv) {
  const pos = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) flags[key] = true
      else flags[key] = argv[++i]
    } else pos.push(a)
  }
  return { pos, flags }
}

const { pos, flags } = parse(process.argv.slice(2))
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

const short = (id) => (id ? id.split('_').pop() : '')

function taskLine(data, t) {
  const p = data.projects.find((x) => x.id === t.projectId)
  const bits = [
    t.status === 'done' ? '[x]' : t.status === 'doing' ? '[>]' : t.status === 'blocked' ? '[!]' : '[ ]',
    t.focus ? '*' : ' ',
    t.title,
    p ? `(${p.name})` : '',
    t.priority !== 'normal' ? `#${t.priority}` : '',
    t.assignee !== 'me' ? `@${t.assignee}` : '',
    `{${short(t.id)}}`
  ]
  return bits.filter(Boolean).join(' ')
}

function main() {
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
      const b = brief(data, { space: flags.space || 'all' })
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
      const space = flags.space
      const project = flags.project
      const inScope = (item) =>
        (!space || spaceOf(data, item) === space) &&
        (!project || data.projects.find((p) => p.id === item.projectId)?.name.toLowerCase().startsWith(String(project).toLowerCase()))
      if (what === 'tasks') {
        const tasks = data.tasks.filter((t) => (flags.all || t.status !== 'done') && inScope(t))
        return out(tasks, tasks.map((t) => taskLine(data, t)).join('\n') || '(no tasks)')
      }
      if (what === 'ideas') {
        const ideas = data.ideas.filter((i) => (flags.all || i.status === 'inbox') && inScope(i))
        return out(ideas, ideas.map((i) => `- ${i.text} {${short(i.id)}} by ${i.by}`).join('\n') || '(inbox empty)')
      }
      if (what === 'projects') {
        const ps = data.projects.filter((p) => !space || p.space === space)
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
      for (const k of ['title', 'status', 'priority', 'assignee', 'notes', 'project', 'space']) if (flags[k] !== undefined) patch[k] = flags[k]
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
      const p = op('addProject', { name: text, space: flags.space, phase: flags.phase, goal: flags.goal, next: flags.next })
      return out(p, `Project added {${short(p.id)}}`)
    }
    case 'update-project': {
      const patch = {}
      for (const k of ['name', 'phase', 'goal', 'next', 'status', 'space']) if (flags[k] !== undefined) patch[k] = flags[k]
      if (flags.orca !== undefined) patch.orcaProjectId = flags.orca === true ? null : flags.orca
      const p = op('updateProject', { id: rest[0], patch })
      return out(p, `Updated ${p.name}`)
    }
    default:
      throw new Error(`Unknown command "${cmd}". Run: dash help`)
  }
}

try {
  main()
} catch (error) {
  console.error(`dash: ${error.message}`)
  process.exit(1)
}
