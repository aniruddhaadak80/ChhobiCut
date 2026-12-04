/**
 * Competitor pricing, read from each public pricing page on 2026-12-04 (USD).
 * "from" is the cheapest paid plan; "monthly" is the same plan billed month to month.
 *
 * - Submagic   https://www.submagic.co/pricing  Starter $12/mo billed yearly ($144/yr), $19 monthly. No free plan (trial).
 * - OpusClip   https://www.opus.pro/pricing     Starter $15/mo (monthly only); Pro $29/mo or $14.50/mo yearly. Free plan: watermark, 60 credits.
 * - Captions   https://www.captions.ai/pricing  Max $29.99/mo (iOS prices). Free plan: 1 caption template.
 * - Descript   https://www.descript.com/pricing Hobbyist $16/mo billed yearly, $24 monthly. Free plan: 720p export with watermark.
 */
export const PRICES_CHECKED = '2026-12-04'

export type FreeTier = 'trial' | 'watermark' | 'oneTemplate' | 'watermark720'

export interface Competitor {
  name: string
  url: string
  /** Cheapest paid plan, per month, at its cheapest billing. */
  from: string
  /** The same plan billed monthly, when it differs. */
  monthly?: string
  free: FreeTier
}

export const COMPETITORS: Competitor[] = [
  { name: 'Submagic', url: 'https://www.submagic.co/pricing', from: '$12', monthly: '$19', free: 'trial' },
  { name: 'OpusClip', url: 'https://www.opus.pro/pricing', from: '$15', free: 'watermark' },
  { name: 'Captions.ai', url: 'https://www.captions.ai/pricing', from: '$29.99', free: 'oneTemplate' },
  { name: 'Descript', url: 'https://www.descript.com/pricing', from: '$16', monthly: '$24', free: 'watermark720' },
]
