import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Info, Meter } from '../types'

const infoAtom = atom({ plugin: 'session-bar', key: 'info' } as const, null)

const windowLabel = (tokens: number): string =>
  tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${Math.round(tokens / 1000)}k`

// `five_hour` reads as `5h`, `seven_day` as `7d`; any other kind as its own name.
const limitLabel = (kind: string): string => {
  const name = kind.toLowerCase()

  return name.includes('five') ? '5h' : name.includes('seven') || name.includes('week') ? '7d' : name.replace(/_/g, ' ')
}

type Usage = { context: { percent?: number | null }; rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[] }

// ctx, then each limit with when its window ends, if Claude Code says.
function metersOf(usage: Usage): Meter[] {
  const whole = (percent: number) => Math.max(0, Math.min(100, Math.round(percent)))

  return [
    ...(usage.context.percent == null ? [] : [{ label: 'ctx', percent: whole(usage.context.percent) }]),
    ...usage.rateLimits.map(limit => ({
      label: limitLabel(limit.kind),
      percent: whole(limit.percentUsed),
      ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}),
    })),
  ]
}

// Centred thick bars (▬); the empty track is the same glyph drawn muted so the fill stands out.
const bar = (percent: number, width = 8): { filled: string; empty: string } => {
  const filled = Math.round((percent / 100) * width)

  return { filled: '▬'.repeat(filled), empty: '▬'.repeat(width - filled) }
}

// Gruvbox, to match the skin.
const COLORS = { accent: '#fabd2f', warn: '#fe8019', err: '#fb4934', model: '#8ec07c', effort: '#d3869b', window: '#83a598', branch: '#b8bb26', router: '#fabd2f', muted: '#928374' }

// Each meter keeps its own hue until it runs high; then warn and err take over.
const METER_COLORS: Record<string, string> = { ctx: '#4bb6e5', '5h': '#cc57de', '7d': '#35cd7b' }

const meterColor = (label: string, percent: number): string =>
  percent >= 95 ? COLORS.err : percent >= 80 ? COLORS.warn : (METER_COLORS[label] ?? COLORS.accent)

// The last effort a model request carried; none before the first.
let effort: string | null = null

// The effort `/effort` set, as the /config menu holds it: for the first turn, before any
// model request has said which effort it ran at.
async function configuredEffort($: EngineInterface): Promise<string | null> {
  const rows = await $.config.list().catch(() => [])
  const row = rows.find(r => /effort/i.test(r.key) || /effort/i.test(r.label))

  return row === undefined || row.value === null || row.value === undefined || row.value === '' ? null : String(row.value)
}

// The effort the user set in settings.json: the last resort, for a model whose requests
// carry none yet and a /config menu with no effort row.
async function settingsEffort($: EngineInterface): Promise<string | null> {
  const r = await $.process.run(['sh', '-c', 'cat "$HOME/.claude/settings.json"']).catch(() => null)

  try {
    const level = r !== null && r.exitCode === 0 ? (JSON.parse(r.stdout) as { effortLevel?: unknown }).effortLevel : undefined

    return typeof level === 'string' && level !== '' ? level : null
  } catch {
    return null
  }
}

type Routed = { model: string; effort: string | null }

// cc-model-router's switch: 'on', 'off', or null when that mod is not loaded. Read untyped so this plugin loads without it.
async function routerSwitch($: EngineInterface): Promise<{ status: 'on' | 'off' | null; pick: Routed | null }> {
  const read = await $.state.get({ plugin: 'cc-model-router', key: 'router' } as never).catch(() => null)
  const state = read?.value as { isOn?: unknown; decision?: { model?: unknown; effort?: unknown } | null } | undefined

  if (state === undefined || state === null || typeof state.isOn !== 'boolean') {
    return { status: null, pick: null }
  }

  const model = state.isOn ? state.decision?.model : undefined

  return {
    status: state.isOn ? 'on' : 'off',
    pick: typeof model === 'string' ? { model, effort: typeof state.decision?.effort === 'string' ? state.decision.effort : null } : null,
  }
}

// Inside a Herdr terminal the info goes to ~/.local/state/herdr-session-bar/<terminal>.json for
// Herdr's session-bar mod.
//
// Which terminal: a session run straight in a terminal is that terminal's, HC_TERMINAL_ID. A
// background session (`claude attach <id>` in the terminal, the session itself in a process
// Claude's daemon started ahead of time, `bg-spare`) inherits the HC_TERMINAL_ID of whatever
// terminal started the daemon, which is another pane. Its terminals are those of its attach
// clients instead: the session's id is the name of the rv/<id>.sock it listens on, and each
// `claude attach <id>` process carries its own terminal's HC_TERMINAL_ID. Linux only (/proc);
// elsewhere every session counts as run straight in its terminal.
//
// Prints `home <dir>`, `mode direct|background`, then `session <id>` and `terminal <id>` lines.
// $1 is the proc root and $2 the pid to start from, for tests; by default /proc and the parent.
// No dollar-brace in here: this is a template literal.
const TERMINALS_SH = String.raw`
proc=$1; [ -n "$proc" ] || proc=/proc
pid=$2; [ -n "$pid" ] || pid=$PPID
printf 'home %s\n' "$HOME"
bg=; n=0
while [ -r "$proc/$pid/status" ] && [ "$pid" != 1 ] && [ $n -lt 16 ]; do
  if tr '\0' ' ' < "$proc/$pid/cmdline" 2>/dev/null | grep -q -e '--bg-spare'; then bg=$pid; break; fi
  pid=$(sed -n 's/^PPid:[[:space:]]*//p' "$proc/$pid/status")
  n=$((n + 1))
done
if [ -z "$bg" ]; then
  printf 'mode direct\n'
  [ -n "$HC_TERMINAL_ID" ] && printf 'terminal %s\n' "$HC_TERMINAL_ID"
  exit 0
fi
printf 'mode background\n'
inodes=$(for fd in "$proc/$bg"/fd/*; do readlink "$fd"; done 2>/dev/null | sed -n 's/^socket:\[\([0-9][0-9]*\)\]$/\1/p' | tr '\n' ' ')
id=$(awk -v want=" $inodes" 'index(want, " " $7 " ") && $8 ~ /\/rv\/[A-Za-z0-9_-]+\.sock$/ { p = $8; sub(/.*\/rv\//, "", p); sub(/\.sock$/, "", p); print p; exit }' "$proc/net/unix" 2>/dev/null)
[ -n "$id" ] || exit 0
printf 'session %s\n' "$id"
for f in $(grep -l -a -F attach "$proc"/[0-9]*/cmdline 2>/dev/null); do
  [ -O "$f" ] || continue
  args=$(tr '\0' '\n' < "$f" | sed -n '2p;3p' | tr '\n' ' ')
  case "$args" in "attach $id"*) ;; *) continue ;; esac
  t=$(tr '\0' '\n' < "$(dirname "$f")/environ" 2>/dev/null | sed -n 's/^HC_TERMINAL_ID=//p')
  [ -n "$t" ] && printf 'terminal %s\n' "$t"
done
exit 0
`

type Targets = { home: string; background: boolean; terminals: string[] }

// Reads TERMINALS_SH's output. Null without a home; terminal ids that could not be a file
// name are dropped, and each terminal is kept once.
function parseTargets(stdout: string): Targets | null {
  let home = ''
  let background = false
  const terminals: string[] = []

  for (const line of stdout.split('\n')) {
    const [key, ...rest] = line.split(' ')
    const value = rest.join(' ').trim()

    if (key === 'home') home = value
    else if (key === 'mode') background = value === 'background'
    else if (key === 'terminal' && /^[\w.-]+$/.test(value) && !terminals.includes(value)) terminals.push(value)
  }

  return home === '' ? null : { home, background, terminals }
}

// A session run straight in a terminal keeps that terminal: looked up once per load. A
// background session's attach clients come and go, so it looks again each time.
let directTargets: Targets | null = null

async function herdrTargets($: EngineInterface): Promise<Targets | null> {
  if (directTargets !== null) return directTargets
  const r = await $.process.run(['sh', '-c', TERMINALS_SH]).catch(() => null)
  const targets = r !== null && r.exitCode === 0 ? parseTargets(r.stdout) : null

  if (targets !== null && !targets.background) directTargets = targets

  return targets
}

// In Herdr: run straight in a Herdr terminal, or a background session (whose clients may be).
async function inHerdr($: EngineInterface): Promise<boolean> {
  const targets = await herdrTargets($)

  return targets !== null && (targets.background || targets.terminals.length > 0)
}

// Writes the info for each terminal; returns which, so a change of terminals writes again.
async function shareWithHerdr($: EngineInterface, info: Info): Promise<string> {
  const targets = await herdrTargets($)

  if (targets === null) return ''
  const text = JSON.stringify({ ...info, at: Date.now() })

  for (const terminal of targets.terminals) {
    await $.fs.write(`${targets.home}/.local/state/herdr-session-bar/${terminal}.json`, text).catch(() => undefined)
  }

  return targets.terminals.join(' ')
}

async function refresh($: EngineInterface): Promise<void> {
  const [sessionModel, routerNow, usage, git] = await Promise.all([
    $.session.model(),
    routerSwitch($),
    $.session.usage(),
    $.process.run(['git', 'branch', '--show-current']).catch(() => null),
  ])
  const router = routerNow.pick
  const branch = git !== null && git.exitCode === 0 ? git.stdout.trim() || null : null
  const status = branch === null ? null : await $.process.run(['git', 'status', '--porcelain']).catch(() => null)
  const dirty = status !== null && status.exitCode === 0 && status.stdout.trim() !== ''
  const meters = metersOf(usage)
  const prev = await read($, infoAtom)
  // A reload resets the module's `effort`; the last one shown lives on in session state.
  const shownEffort = router?.effort ?? effort ?? (await configuredEffort($)) ?? prev?.effort ?? (await settingsEffort($))
  const next: Info = { model: router?.model ?? sessionModel, effort: shownEffort, window: usage.context.window || null, branch, dirty, meters, isRouted: router !== null, router: routerNow.status }

  const changed = JSON.stringify(prev) !== JSON.stringify(next)

  if (changed) {
    await update($, infoAtom, () => next)
  }

  // The atom outlives a reload of this module; the file is written at least once per load, and
  // again when a background session's attach clients (its terminals) change.
  const terminals = await herdrTargets($).then(t => t?.terminals.join(' ') ?? '')

  if (changed || sharedTo !== terminals) {
    sharedTo = await shareWithHerdr($, next)
  }
}

// The terminals the info was last written for; null before the first write of this load.
let sharedTo: string | null = null

export const register: Register = (on, options) => {
  // Off unless turned on in /config: Herdr's bar is where these numbers live.
  const promptLine = options.promptLine === true || options.promptLine === 'true'

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refresh($)

    return result
  })

  on('turn.step', async function* ($, e, next) {
    if (e.effort !== undefined) {
      effort = String(e.effort)
    }

    return yield* next(e)
  })

  // The router picks a model as the prompt is submitted; show it as the turn begins.
  on('turn.start', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined) {
      await refresh($)
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await refresh($)

    return result
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    await refresh($)

    return result
  })

  // With promptLine on, one line under the prompt hint: usage meters and model on the left, the branch at the right edge.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const info = await read($, infoAtom)
    const theirs = await next(e)

    // Inside Herdr its own bottom bar shows all of this; the line under the prompt would repeat it.
    if (!promptLine || info === null || (await inHerdr($))) {
      return theirs
    }

    const { Box, Text } = $.ui.resolve(e)
    const parts = [
      { text: info.model, color: COLORS.model },
      info.effort === null ? null : { text: info.effort, color: COLORS.effort },
      info.window === null ? null : { text: `${windowLabel(info.window)} ctx`, color: COLORS.window },
    ].filter((part): part is { text: string; color: string } => part !== null)

    return (
      <Box flexDirection="column">
        {theirs}
        <Box width="100%" justifyContent="space-between">
          <Box>
            {info.meters.map(meter => (
              <Text key={meter.label}>
                <Text color={COLORS.muted}>{`${meter.label} `}</Text>
                <Text color={meterColor(meter.label, meter.percent)}>{bar(meter.percent).filled}</Text>
                <Text color={COLORS.muted}>{bar(meter.percent).empty}</Text>
                <Text color={COLORS.muted}>{` ${meter.percent}%  `}</Text>
              </Text>
            ))}
            {parts.map(part => (
              <Text key={part.text}>
                <Text color={COLORS.muted}>{'·  '}</Text>
                <Text color={part.color}>{`${part.text}  `}</Text>
              </Text>
            ))}
          </Box>
          <Box flexDirection="column" alignItems="flex-end">
            {info.isRouted ? <Text color={COLORS.router}>{`⑂ routed to ${info.model}`}</Text> : null}
            {info.branch === null ? null : (
              <Text>
                <Text color={COLORS.branch}>{`⎇ ${info.branch}`}</Text>
                {info.dirty ? <Text color={COLORS.warn}>{'*'}</Text> : null}
              </Text>
            )}
          </Box>
        </Box>
      </Box>
    )
  })
}
