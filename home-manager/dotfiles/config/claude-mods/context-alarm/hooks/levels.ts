import type { SessionContextUsage, SessionPromptCache } from 'claude-code'

import type { Alarm } from '../types'

// Whichever comes first: every turn re-sends the whole context, so size matters
// in a large window too.
const CONTEXT_WARN = { tokens: 150_000, share: 0.6 }
const CONTEXT_ALARM = { tokens: 300_000, share: 0.8 }
// Smaller caches are cheap to rebuild.
const CACHE_MIN_TOKENS = 50_000
const TTL_MS = { '5m': 300_000, '1h': 3_600_000 }

export const NONE: Alarm = { level: 'none', text: '' }

const k = (tokens: number) => `${Math.round(tokens / 1000)}k`

export function contextAlarm({ tokens = 0, window }: SessionContextUsage): Alarm {
  const over = (limit: { tokens: number; share: number }) => tokens >= limit.tokens || tokens >= limit.share * window
  const size = `Context ${k(tokens)} of ${k(window)}`
  if (over(CONTEXT_ALARM)) return { level: 'alarm', text: `${size}: run /compact or /clear now` }
  if (over(CONTEXT_WARN)) return { level: 'warn', text: `${size}: /compact or /clear at the next natural break` }
  return NONE
}

// Warns in the last sixth of the cache's life (10 min of 1h), alarms in the last twentieth (3 min).
export function cacheAlarm(cache: SessionPromptCache | undefined, now: number): Alarm {
  const tokens = cache?.recacheTokens ?? 0
  if (cache?.expiresAt === undefined || tokens < CACHE_MIN_TOKENS) return NONE
  const left = cache.expiresAt - now
  const ttl = TTL_MS[cache.ttl]
  if (left <= 0) return { level: 'expired', text: `Cache expired: the next message re-caches ${k(tokens)} tokens. Done with this topic? /clear first` }
  if (left > ttl / 6) return NONE
  const time = left > 60_000 ? `${Math.ceil(left / 60_000)} min` : 'under a minute'
  return { level: left <= ttl / 20 ? 'alarm' : 'warn', text: `Cache expires in ${time} (${k(tokens)} tokens): reply or /compact before then` }
}

// Always on, so clients without Herdr's mods (the phone) still see both.
export function statusText({ tokens = 0, window }: SessionContextUsage, cache: SessionPromptCache | undefined, now: number): string {
  // Short: a phone terminal is about 45 columns.
  const parts = [`ctx ${k(tokens)}/${k(window)}`]
  if (cache?.expiresAt !== undefined) {
    const left = cache.expiresAt - now
    parts.push(left <= 0 ? 'cache expired' : `cache ${left > 60_000 ? `${Math.ceil(left / 60_000)}m` : '<1m'}`)
  }
  return parts.join(' · ')
}

// What Herdr's claude-cache mod reads: expiresAt,ttlMs,tokens,contextLevel. Empty removes the label.
export function cacheLabel(cache: SessionPromptCache | undefined, context: Alarm): string {
  const tokens = cache?.recacheTokens ?? 0
  if (cache?.expiresAt === undefined || tokens < CACHE_MIN_TOKENS) return ''
  return [cache.expiresAt, TTL_MS[cache.ttl], tokens, context.level].join()
}
