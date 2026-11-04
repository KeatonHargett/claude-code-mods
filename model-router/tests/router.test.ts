import { expect, test } from 'claude-code/testing'

async function setup($: any, on: any, label: string) {
  const seen: string[] = []
  const store = new Map<string, unknown>()
  on('command.register', () => ({ value: { command: 'router' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('store.get', (_: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: any, e: any) => { store.set(e.key, e.value); return { value: undefined } })
  on('model.classify', () => ({ value: label }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('ui.status', () => ({ value: undefined }))
  on('turn.step', async function* (_: any, e: any) {
    seen.push(e.model)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  return seen
}

async function step($: any, turnId: string) {
  const s = $.turn.step({ turnId, index: 0, model: 'opus', messageCount: 1 })
  for await (const _ of s) { /* drain */ }
  await s
}

test('a simple prompt goes to haiku', async ($, on) => {
  const seen = await setup($, on, 'simple')
  await $.prompt.submit({ text: 'fix the typo in the header', wait: false })
  await step($, 't1')
  expect(seen[0]).toBe('haiku')
})

test('a complex prompt keeps the session model', async ($, on) => {
  const seen = await setup($, on, 'simple')
  await $.prompt.submit({ text: 'plan the checkout feature with Stripe', wait: false })
  await step($, 't2')
  expect(seen[0]).toBe('opus')
})
