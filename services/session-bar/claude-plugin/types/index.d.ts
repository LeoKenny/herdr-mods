// `resetsAt` (ISO 8601): when a limit's window ends; absent for ctx, and when Claude Code gives none.
export type Meter = { label: string; percent: number; resetsAt?: string }

export type Info = { model: string; effort: string | null; window: number | null; branch: string | null; dirty: boolean; meters: Meter[]; isRouted: boolean; router: 'on' | 'off' | null }

declare module 'claude-code' {
  interface PluginState {
    'session-bar': { info: Info | null }
  }
}
