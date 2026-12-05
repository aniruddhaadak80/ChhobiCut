import { z } from 'zod'
import { LIMITS } from './limits'

/**
 * zod schemas for untrusted transcript data (ChhobiCut transcript JSON, the CLI's transcript
 * input, MCP tool payloads). Times must be finite and within `LIMITS.maxTimeSec`, strings and
 * arrays are bounded, and unknown keys on a word are dropped.
 */
export const timeSec = z.number().finite().min(0).max(LIMITS.maxTimeSec)

export const wordSchema = z
  .object({
    id: z.string().min(1).max(120),
    text: z.string().max(LIMITS.wordChars),
    start: timeSec,
    end: timeSec,
    confidence: z.number().finite().min(0).max(1).optional(),
    isFiller: z.boolean().optional(),
  })
  .refine((w) => w.end >= w.start, { message: 'word ends before it starts', path: ['end'] })

export const transcriptSchema = z.object({
  language: z
    .string()
    .max(32)
    .regex(/^[A-Za-z]{0,20}(?:[-_][A-Za-z0-9]{1,8})*$/, 'language code')
    .catch('en'),
  words: z.array(wordSchema).max(LIMITS.transcriptWords),
  durationSec: timeSec.catch(0),
})

export const captionPageSchema = z.object({
  id: z.string().min(1).max(120),
  start: timeSec,
  end: timeSec,
  text: z.string().max(LIMITS.cueTextChars * 4),
  lines: z.array(z.array(wordSchema).max(1_000)).max(100),
  words: z.array(wordSchema).max(10_000),
})

export const transcriptJsonSchema = z.object({
  version: z.literal(1).optional(),
  generator: z.string().max(80).optional(),
  transcript: transcriptSchema,
  pages: z.array(captionPageSchema).max(LIMITS.captionPages).optional(),
})

/** First zod issue as one readable line. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  return issue ? `${issue.path.join('.') || '(root)'}: ${issue.message}` : 'invalid input'
}
