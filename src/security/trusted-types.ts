/**
 * Trusted Types for the built app.
 *
 * The production Content-Security-Policy (vite.config.ts) sets
 * `require-trusted-types-for 'script'`, so the browser refuses plain strings at every DOM XSS
 * sink: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `srcdoc`,
 * `<script src>`, `new Worker(url)`, `importScripts`, `serviceWorker.register` and `eval`-like
 * calls. This module installs the `default` policy those strings are routed through:
 *
 * - **HTML**: always refused. ChhobiCut renders every piece of user text (captions, titles,
 *   imported subtitle and project files) through React text nodes, never as markup.
 * - **Script text**: always refused (no `eval`, `new Function` or inline script injection).
 * - **Script URLs** (workers, MediaPipe's loader, the service worker): only the app's own origin
 *   and `blob:` URLs minted by this page. Model weights are fetched as data, never as scripts.
 *
 * It must run before anything else touches a sink, so `main.tsx` imports it first.
 */

export const POLICY_NAME = 'default'

/** Longest script URL the policy accepts; real worker and chunk URLs are far shorter. */
const MAX_URL_LENGTH = 4096

/** True when `url` may load as script: same origin as `base`, or a `blob:` URL from that origin. */
export function isAllowedScriptUrl(url: string, base: string): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return false
  let target: URL
  let origin: string
  try {
    origin = new URL(base).origin
    target = new URL(url, base)
  } catch {
    return false
  }
  if (origin === 'null') return false
  if (target.protocol === 'blob:') return target.origin === origin
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return false
  return target.origin === origin
}

export class TrustedTypesViolation extends TypeError {
  constructor(sink: string, value: string) {
    const shown = value.length > 80 ? `${value.slice(0, 80)}…` : value
    super(`Trusted Types: blocked ${sink} ${JSON.stringify(shown)}`)
    this.name = 'TrustedTypesViolation'
  }
}

export interface PolicyRules {
  createHTML(input: string): string
  createScript(input: string): string
  createScriptURL(input: string): string
}

/** The rules of the default policy, kept apart from the browser API so they can be unit tested. */
export function policyRules(base: () => string): PolicyRules {
  return {
    createHTML(input) {
      throw new TrustedTypesViolation('HTML', String(input))
    },
    createScript(input) {
      throw new TrustedTypesViolation('script', String(input))
    },
    createScriptURL(input) {
      const url = String(input)
      if (isAllowedScriptUrl(url, base())) return url
      throw new TrustedTypesViolation('script URL', url)
    },
  }
}

export interface TrustedTypesScope {
  trustedTypes?: {
    createPolicy(name: string, rules: PolicyRules): unknown
    defaultPolicy?: unknown
  }
}

/**
 * Install the default policy once. Returns false when the browser has no Trusted Types
 * (older Firefox and Safari): those browsers ignore the CSP directive too, and the app's own code
 * never writes to an HTML sink, so it behaves the same there.
 */
export function installTrustedTypesPolicy(scope: TrustedTypesScope = globalThis as TrustedTypesScope): boolean {
  const factory = scope.trustedTypes
  if (!factory || typeof factory.createPolicy !== 'function') return false
  if (factory.defaultPolicy) return true
  factory.createPolicy(POLICY_NAME, policyRules(() => document.baseURI))
  return true
}

installTrustedTypesPolicy()
