/**
 * Consent gate for synthetic voice. A dub is only produced when the user confirms they have
 * the right to re-voice the content, agrees to label it as AI-dubbed, and (for MMS voices)
 * accepts the model's non-commercial licence. The same check guards the app, CLI and MCP.
 */
import type { Voice } from './voices'

export interface DubConsent {
  /** "I own this content or have permission to dub it." */
  rights: boolean
  /** "I will disclose that the voice is AI-generated." */
  disclose: boolean
  /** "I accept the voice model's non-commercial licence." Only needed for NC voices. */
  nonCommercial?: boolean
}

export type ConsentGap = 'rights' | 'disclose' | 'nonCommercial'

/** What is still missing before this voice may be used (empty = good to go). */
export function consentGaps(c: Partial<DubConsent> | null | undefined, voice: Pick<Voice, 'nonCommercial'>): ConsentGap[] {
  const gaps: ConsentGap[] = []
  if (c?.rights !== true) gaps.push('rights')
  if (c?.disclose !== true) gaps.push('disclose')
  if (voice.nonCommercial && c?.nonCommercial !== true) gaps.push('nonCommercial')
  return gaps
}

export class ConsentError extends Error {
  constructor(public gaps: ConsentGap[]) {
    super(`Dubbing needs consent first: ${gaps.join(', ')}`)
    this.name = 'ConsentError'
  }
}

export function assertConsent(c: Partial<DubConsent> | null | undefined, voice: Pick<Voice, 'nonCommercial'>): void {
  const gaps = consentGaps(c, voice)
  if (gaps.length) throw new ConsentError(gaps)
}
