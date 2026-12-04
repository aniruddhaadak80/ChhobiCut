/** Content of one guide page. Plain text only: it is rendered as React text, never as HTML. */
export interface GuideStep {
  title: string
  body: string
}

export interface GuideSection {
  title: string
  paras: string[]
  bullets?: string[]
}

export interface GuideComparison {
  title: string
  lede: string
  /** Column header for the other product. */
  them: string
  rows: { label: string; them: string; us: string }[]
  /** Where each figure came from: public pages, opened on `checked`. */
  sources: { label: string; url: string }[]
  /** ISO date the sources were read. */
  checked: string
}

export interface GuideFaq {
  q: string
  a: string
}

export interface Guide {
  /** Route id (see ../routes.ts). */
  id: string
  kicker: string
  h1: string
  lede: string
  intro: string[]
  stepsTitle: string
  steps: GuideStep[]
  comparison?: GuideComparison
  sections: GuideSection[]
  faqTitle: string
  faq: GuideFaq[]
  /** Other guide route ids to link to. */
  related: string[]
}
