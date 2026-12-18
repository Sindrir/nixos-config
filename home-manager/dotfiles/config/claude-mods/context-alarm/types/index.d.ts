export type Level = 'none' | 'warn' | 'alarm' | 'expired'
export type Alarm = { level: Level; text: string }

declare module 'claude-code' {
  interface PluginState {
    'context-alarm': { alarms: { cache: Alarm; context: Alarm; status?: string } }
  }
}
