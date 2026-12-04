/**
 * A tiny, dependency-free subset of JSON Schema for agent tool parameters.
 *
 * The same object is (1) sent to OpenAI-compatible endpoints as a function's `parameters`,
 * (2) printed into the prompt for models without native tool calling, (3) converted to zod
 * by the MCP server, and (4) used here to validate whatever a model produced before anything
 * touches the project. Keeping it this small makes all four trivially consistent.
 */

export type ParamSchema =
  | { type: 'number'; description: string; minimum?: number; maximum?: number; default?: number; integer?: boolean }
  | { type: 'boolean'; description: string; default?: boolean }
  | { type: 'string'; description: string; enum?: readonly string[]; pattern?: string; maxLength?: number; default?: string }

export interface ObjectSchema {
  type: 'object'
  properties: Record<string, ParamSchema>
  required?: readonly string[]
  additionalProperties?: false
}

export type Args = Record<string, number | boolean | string>

export type ValidationResult = { ok: true; value: Args } | { ok: false; errors: string[] }

function coerce(schema: ParamSchema, raw: unknown): unknown {
  // Small local models often quote numbers or booleans ("30", "true"): accept the obvious ones.
  if (schema.type === 'number' && typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw)
  if (schema.type === 'boolean' && typeof raw === 'string') {
    if (/^(true|yes|on|1)$/i.test(raw.trim())) return true
    if (/^(false|no|off|0)$/i.test(raw.trim())) return false
  }
  return raw
}

/** Validate (and lightly coerce) model-produced arguments. Defaults fill missing optionals. */
export function validateArgs(schema: ObjectSchema, input: unknown): ValidationResult {
  const errors: string[] = []
  if (input == null) input = {}
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['arguments must be an object'] }
  const obj = input as Record<string, unknown>
  const out: Args = {}
  for (const key of Object.keys(obj)) {
    if (!(key in schema.properties)) {
      if (schema.additionalProperties === false) errors.push(`unknown argument "${key}"`)
    }
  }
  for (const [key, p] of Object.entries(schema.properties)) {
    const raw = obj[key]
    if (raw === undefined || raw === null) {
      if (schema.required?.includes(key)) errors.push(`"${key}" is required`)
      else if (p.default !== undefined) out[key] = p.default
      continue
    }
    const v = coerce(p, raw)
    if (p.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(`"${key}" must be a number`)
        continue
      }
      if (p.integer && !Number.isInteger(v)) errors.push(`"${key}" must be an integer`)
      else if (p.minimum !== undefined && v < p.minimum) errors.push(`"${key}" must be ≥ ${p.minimum}`)
      else if (p.maximum !== undefined && v > p.maximum) errors.push(`"${key}" must be ≤ ${p.maximum}`)
      else out[key] = v
    } else if (p.type === 'boolean') {
      if (typeof v !== 'boolean') errors.push(`"${key}" must be true or false`)
      else out[key] = v
    } else {
      if (typeof v !== 'string') {
        errors.push(`"${key}" must be a string`)
        continue
      }
      if (p.maxLength !== undefined && v.length > p.maxLength) errors.push(`"${key}" is too long`)
      else if (p.enum && !p.enum.includes(v)) errors.push(`"${key}" must be one of ${p.enum.join(', ')}`)
      else if (p.pattern && !new RegExp(p.pattern).test(v)) errors.push(`"${key}" has the wrong format`)
      else out[key] = v
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out }
}

/** One-line signature for prompts: `cut_silences(min_gap_sec?: number 0.1–5, pad_sec?: number)`. */
export function signature(name: string, schema: ObjectSchema): string {
  const parts = Object.entries(schema.properties).map(([k, p]) => {
    const opt = schema.required?.includes(k) ? '' : '?'
    let ty: string = p.type
    if (p.type === 'string' && p.enum) ty = p.enum.map((e) => JSON.stringify(e)).join('|')
    if (p.type === 'number' && (p.minimum !== undefined || p.maximum !== undefined)) ty += ` ${p.minimum ?? ''}–${p.maximum ?? ''}`
    return `${k}${opt}: ${ty}`
  })
  return `${name}(${parts.join(', ')})`
}
