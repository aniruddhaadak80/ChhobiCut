/**
 * Agent settings, persisted in this browser only (localStorage). BYOK keys never leave the
 * device except in the request to the provider they belong to.
 */
import { BROWSER_LLMS, LLM_ID } from '../ai/models'
import { AGENT_ROLES, type AgentRole, type AgentSettings } from './providers/types'

const KEY = 'oc:agent-settings'

export const DEFAULT_ROLES: Record<AgentRole, string> = {
  director: 'auto',
  editor: 'auto',
  captioner: 'rules',
  sound: 'rules',
  colorist: 'rules',
}

export const DEFAULT_SETTINGS: AgentSettings = {
  ollamaUrl: 'http://localhost:11434',
  lmstudioUrl: 'http://localhost:1234/v1',
  keys: {},
  cloudModels: {},
  browserModel: LLM_ID,
  browserConsent: false,
  allowCloud: false,
  roles: DEFAULT_ROLES,
}

const str = (v: unknown, fallback: string, max = 300) => (typeof v === 'string' && v.length <= max ? v : fallback)

function strMap<K extends string>(v: unknown, keys: readonly K[]): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {}
  if (v && typeof v === 'object') for (const k of keys) {
    const x = (v as Record<string, unknown>)[k]
    if (typeof x === 'string' && x.length <= 300) out[k] = x
  }
  return out
}

/** Accept only well-formed settings (localStorage is user-editable). */
export function sanitizeSettings(raw: unknown): AgentSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const roles = { ...DEFAULT_ROLES, ...strMap(r.roles, AGENT_ROLES) }
  const browserModel = str(r.browserModel, LLM_ID)
  return {
    ollamaUrl: str(r.ollamaUrl, DEFAULT_SETTINGS.ollamaUrl),
    lmstudioUrl: str(r.lmstudioUrl, DEFAULT_SETTINGS.lmstudioUrl),
    keys: strMap(r.keys, ['openrouter', 'openai', 'gemini'] as const),
    cloudModels: strMap(r.cloudModels, ['openrouter', 'openai', 'gemini'] as const),
    browserModel: BROWSER_LLMS.some((m) => m.id === browserModel) ? browserModel : LLM_ID,
    browserConsent: r.browserConsent === true,
    allowCloud: r.allowCloud === true,
    roles,
  }
}

export function loadSettings(): AgentSettings {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? sanitizeSettings(JSON.parse(raw)) : DEFAULT_SETTINGS
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(s: AgentSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* private mode / quota: settings stay for this session */
  }
}
