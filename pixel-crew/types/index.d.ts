export type CrewActivity =
  | 'idle'
  | 'thinking'
  | 'reading'
  | 'searching'
  | 'writing'
  | 'working'
  | 'done'

export type CrewMember = {
  id: string
  name: string
  activity: CrewActivity
  tool?: string
  at: number
  sprite: number
}

declare module 'claude-code' {
  interface PluginState {
    'pixel-crew': { crew: Shaped<CrewMember[]>; tick: number }
  }
}
