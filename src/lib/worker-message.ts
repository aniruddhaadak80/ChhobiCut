/**
 * Shape guards for messages arriving in our dedicated workers. Each worker also checks the
 * event origin inline: a dedicated worker can only be messaged by the page that created it,
 * and those events carry an empty origin (MessagePort semantics) or the worker's own origin.
 * Anything else is dropped, and the payload must match a request the worker understands.
 */

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

/** `{ id: number; type: one of types }` */
export function isIdRequest<T extends string>(
  v: unknown,
  types: readonly T[],
): v is Record<string, unknown> & { id: number; type: T } {
  return (
    isRecord(v) &&
    typeof v.id === 'number' &&
    Number.isFinite(v.id) &&
    typeof v.type === 'string' &&
    (types as readonly string[]).includes(v.type)
  )
}
