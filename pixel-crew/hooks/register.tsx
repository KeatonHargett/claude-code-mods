import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CrewActivity, CrewMember } from '../types'

const PANE = 'pixel-crew'
const crew = atom({ plugin: 'pixel-crew', key: 'crew' } as const, [] as CrewMember[], {
  shape: 'crew-1',
})
const tick = atom({ plugin: 'pixel-crew', key: 'tick' } as const, 0)

const DONE_LINGER_MS = 45_000
const CELL_W = 12

// 8x8 sprites. . = empty, B = body, E = eye, W = eye white, M = mouth
const SPRITES: string[][] = [
  // 0: blob (main)
  ['........', '.BBBBBB.', 'BBEBBEBB', 'BBBBBBBB', 'BBBMMBBB', '.BBBBBB.', '.B.BB.B.', '.B.BB.B.'],
  // 1: cat
  ['.B....B.', '.BB..BB.', '.BBBBBB.', 'BEBBBBEB', 'BBBMMBBB', 'BBBBBBBB', '.BBBBBB.', '.B....B.'],
  // 2: robot
  ['...BB...', 'BBBBBBBB', 'BWEBBWEB', 'BBBBBBBB', 'BBMMMMBB', 'BBBBBBBB', '.BB..BB.', '.BB..BB.'],
  // 3: ghost
  ['..BBBB..', '.BBBBBB.', 'BBEBBEBB', 'BBBBBBBB', 'BBBMMBBB', 'BBBBBBBB', 'BBBBBBBB', 'B.BB.BB.'],
]

type Palette = { B: number; E: number; W: number; M: number }
const PALETTES: Palette[] = [
  { B: 0xe07b53, E: 0x2a1a12, W: 0xffffff, M: 0x7a3b22 }, // orange
  { B: 0x3fae5a, E: 0x10301a, W: 0xffffff, M: 0xf28aa0 }, // green
  { B: 0x3b8fe8, E: 0x0d1f3a, W: 0xffffff, M: 0xf05a5a }, // blue
  { B: 0xa65fd6, E: 0x2a1036, W: 0xffffff, M: 0xf28aa0 }, // purple
]
const GRAY: Palette = { B: 0x7a7a7a, E: 0x333333, W: 0xcccccc, M: 0x555555 }
const DEFAULT = 0x01000000

const BUBBLE: Record<CrewActivity, string> = {
  idle: 'zzz',
  thinking: 'thinking…',
  reading: 'reading…',
  searching: 'searching…',
  writing: 'writing…',
  working: 'working…',
  done: 'done ✓',
}
const BUBBLE_COLOR: Record<CrewActivity, string> = {
  idle: 'gray',
  thinking: 'yellow',
  reading: 'green',
  searching: 'cyan',
  writing: 'blue',
  working: 'magenta',
  done: 'gray',
}

const isActive = (a: CrewActivity) => a !== 'idle' && a !== 'done'

function activityFor(tool: string): CrewActivity {
  if (/^(Read|NotebookRead|WebFetch)$/.test(tool)) return 'reading'
  if (/^(Grep|Glob|WebSearch|ToolSearch)$/.test(tool)) return 'searching'
  if (/^(Edit|Write|NotebookEdit|MultiEdit)$/.test(tool)) return 'writing'
  return 'working'
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
    out += b === undefined ? '=' : B64[(n >> 6) & 63]!
    out += c === undefined ? '=' : B64[n & 63]!
  }
  return out
}

// Two pixels per cell with half blocks: fg = top pixel, bg = bottom pixel.
function spriteCells(sprite: number, palette: Palette, offset: number): string {
  const art = SPRITES[sprite % SPRITES.length] ?? SPRITES[0]!
  const H = 10
  const px = (x: number, y: number): number => {
    const row = art[y - offset]
    if (row === undefined) return -1
    const ch = row[x] as keyof Palette | '.'
    return ch === '.' ? -1 : palette[ch]
  }
  const words = new Uint32Array(8 * (H / 2) * 3)
  let i = 0
  for (let r = 0; r < H / 2; r++) {
    for (let x = 0; x < 8; x++) {
      const top = px(x, r * 2)
      const bot = px(x, r * 2 + 1)
      if (top < 0 && bot < 0) {
        words[i++] = 0x20
        words[i++] = DEFAULT
        words[i++] = DEFAULT
      } else if (top < 0) {
        words[i++] = 0x2584 // lower half
        words[i++] = bot
        words[i++] = DEFAULT
      } else {
        words[i++] = 0x2580 // upper half
        words[i++] = top
        words[i++] = bot < 0 ? DEFAULT : bot
      }
    }
  }
  return toBase64(new Uint8Array(words.buffer))
}

let anyActive = false
let lastPrune = 0
const named = new Set<string>()

async function setMember(
  $: EngineInterface,
  id: string,
  patch: Partial<CrewMember>,
): Promise<void> {
  const now = await $.clock.now()
  await update($, crew, list => {
    const found = list.find(m => m.id === id)
    const next = found
      ? list.map(m => (m.id === id ? { ...m, ...patch, at: now } : m))
      : [
          ...list,
          {
            id,
            name: id === 'main' ? 'main' : 'agent',
            activity: 'thinking' as CrewActivity,
            sprite: id === 'main' ? 0 : 1 + ((list.length - 1 + 3) % 3),
            ...patch,
            at: now,
          },
        ]
    anyActive = next.some(m => isActive(m.activity))
    return next
  })
}

async function nameAgent($: EngineInterface, id: string): Promise<void> {
  if (named.has(id)) return
  named.add(id)
  const agents = await $.agent.list().catch(() => [])
  const info = agents.find(a => a.id === id)
  if (!info) return
  const raw = info.type && info.type !== 'general-purpose' ? info.type : info.description
  const name = (raw || 'agent').replace(/^.*:/, '').slice(0, CELL_W - 2)
  await setMember($, id, { name })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'crew',
      description: 'Open the pixel-art pane of your agents at work',
    })
    await setMember($, 'main', { activity: 'idle' })
    $.clock.every(450, () => {
      if (anyActive) void update($, tick, n => (n + 1) % 1000)
      void (async () => {
        const now = await $.clock.now()
        if (now - lastPrune < 5000) return
        lastPrune = now
        const list = await read($, crew)
        if (list.some(m => m.activity === 'done' && now - m.at > DONE_LINGER_MS)) {
          await update($, crew, l =>
            l.filter(m => !(m.activity === 'done' && now - m.at > DONE_LINGER_MS)),
          )
        }
      })()
    })
    void $.ui.open({ id: PANE, title: 'Crew' })
    return next(e)
  })

  on('command.run', { command: 'crew' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Crew', focus: true })
    return { text: 'Crew pane opened.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta) await setMember($, 'main', { activity: 'thinking', tool: undefined })
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const id = e.agentId ?? 'main'
    await setMember($, id, { activity: activityFor(String(e.tool)), tool: String(e.tool) })
    if (id !== 'main') void nameAgent($, id)
    const ran = await next(e)
    await setMember($, id, { activity: 'thinking', tool: undefined })
    return ran
  })

  on('turn.complete', async ($, e, next) => {
    await setMember($, e.agentId ?? 'main', {
      activity: e.agentId ? 'done' : 'idle',
      tool: undefined,
    })
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const list = await read($, crew)
    const t = await read($, tick)

    if (e.surface !== 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          {list.map(m => (
            <Text>
              {m.name}: {BUBBLE[m.activity]}
              {m.tool ? ` (${m.tool})` : ''}
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Text, Raster } = $.ui.resolve(e)
    const width = e.props.bodyColumns ?? e.viewport?.columns ?? 48
    const perRow = Math.max(1, Math.floor(width / CELL_W))
    const rows: CrewMember[][] = []
    for (let i = 0; i < list.length; i += perRow) rows.push(list.slice(i, i + perRow))

    return (
      <Box flexDirection="column">
        {rows.map((row, r) => (
          <Box key={`row-${r}`} flexDirection="row">
            {row.map(m => {
              const active = isActive(m.activity)
              const offset = m.activity === 'idle' || m.activity === 'done' ? 2 : t % 2 === 0 ? 0 : 1
              const palette = m.activity === 'done' ? GRAY : (PALETTES[m.sprite % PALETTES.length] ?? PALETTES[0]!)
              return (
                <Box key={`m-${m.id}`} flexDirection="column" width={CELL_W} alignItems="center">
                  <Text color={BUBBLE_COLOR[m.activity]} bold={active}>
                    {BUBBLE[m.activity]}
                  </Text>
                  <Text inverse>{` ${m.name} `}</Text>
                  <Raster
                    key={`s-${m.id}`}
                    columns={8}
                    rows={5}
                    cells={spriteCells(m.sprite, palette, offset)}
                  />
                </Box>
              )
            })}
          </Box>
        ))}
      </Box>
    )
  })
}
