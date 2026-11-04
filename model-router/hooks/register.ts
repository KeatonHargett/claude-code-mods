import type { EngineInterface, Register } from 'claude-code'

// Routes a main-thread turn to Haiku when the prompt is a small, mechanical
// ask. Subagents, slash commands and hidden prompts keep the session model.
// /router on | off | (no args = stats)

type Route = 'haiku' | 'session'
type Stats = { routed: number; total: number }

const MODE_KEY = 'mode'
const STATS_KEY = 'stats'
const MAX_CHARS = 400

const COMPLEX_HINTS =
  /\b(plan|design|architect|refactor|debug|investigate|why|build|implement|migrat|deploy|research|review|audit|optimi[sz]e|analy[sz]e|strategy|compare)\w*/i

// Anything touching money, secrets, publishing or deploys never goes to Haiku.
const NEVER_ROUTE =
  /\b(bet|wager|parlay|order|contract|kalshi|polymarket|trade|buy|sell|deploy|push|commit|merge|delete|remove|dns|secret|token|api.?key|doppler|railway|netlify|publish|post|ship|send|email|reply|dm)\w*/i

const CLASSIFY_PREFIX =
  'Classify this request to a coding assistant.\n' +
  'simple = one small mechanical step: fix a typo, rename something, reformat, ' +
  'a one-line edit, or a quick factual answer.\n' +
  'complex = planning, debugging, multi-step or multi-file work, design, ' +
  'research, anything ambiguous or high-stakes.\n\nRequest:\n'

async function mode($: EngineInterface): Promise<string> {
  return ((await $.store.get(MODE_KEY)) as string | undefined) ?? 'auto'
}

export const register: Register = on => {
  // Route decided at prompt.submit, claimed by the turn's first main step.
  let pending: Route | undefined
  const turns = new Map<string, Route>()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'router',
      description: 'Model router: /router on, /router off, or /router for stats',
      argumentHint: '[on|off]',
    })
    const m = await mode($)
    $.ui.status(m === 'off' ? undefined : '◆ router · auto')
    return next(e)
  })

  on('command.run', { command: 'router' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await $.store.set(MODE_KEY, arg === 'on' ? 'auto' : 'off')
      $.ui.status(arg === 'on' ? '◆ router · auto' : undefined)
      return { text: `Model router ${arg === 'on' ? 'on (auto)' : 'off'}.` }
    }
    const s = ((await $.store.get(STATS_KEY)) as Stats | undefined) ?? { routed: 0, total: 0 }
    const pct = s.total ? Math.round((s.routed / s.total) * 100) : 0
    return {
      text: `Model router is ${await mode($)}. ${s.routed} of ${s.total} prompts (${pct}%) went to Haiku.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    pending = undefined
    if (e.command || e.isMeta || (await mode($)) === 'off') return next(e)

    let route: Route = 'session'
    const text = e.text.trim()
    const looksSimple =
      text.length > 0 &&
      text.length <= MAX_CHARS &&
      !text.includes('```') &&
      text.split('\n').length <= 4 &&
      !(e.attachments && e.attachments.length > 0) &&
      !COMPLEX_HINTS.test(text) &&
      !NEVER_ROUTE.test(text)

    if (looksSimple) {
      const label = await $.model
        .classify(CLASSIFY_PREFIX + text, ['simple', 'complex'], { model: 'haiku' })
        .catch(() => undefined)
      if (label === 'simple') route = 'haiku'
    }

    pending = route
    const s = ((await $.store.get(STATS_KEY)) as Stats | undefined) ?? { routed: 0, total: 0 }
    await $.store.set(STATS_KEY, {
      routed: s.routed + (route === 'haiku' ? 1 : 0),
      total: s.total + 1,
    })
    $.ui.status(route === 'haiku' ? '◆ router · 1 → Haiku' : '◆ router · auto')
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    if (e.index === 0 && pending !== undefined) {
      turns.set(e.turnId, pending)
      pending = undefined
      if (turns.size > 50) turns.delete(turns.keys().next().value as string)
    }
    if (turns.get(e.turnId) === 'haiku') {
      return yield* next({ ...e, model: 'haiku' })
    }
    return yield* next(e)
  })
}
