import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { ShieldCheck, Trash2, UserCheck } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { setUi, useUi } from '../../state/store'
import { Button, Dialog, SectionLabel } from '../../components/ui'
import {
  consentRegistry,
  setConsentPrompter,
  SYNTHETIC_FEATURES,
  validateDeclaration,
  type ConsentDeclaration,
  type ConsentPrompt,
  type DeclarationError,
  type SyntheticFeature,
} from '../consent'

type Pending = { prompt: ConsentPrompt; resolve: (d: ConsentDeclaration | null) => void }

const EXPIRY = { none: 0, '30d': 30, '1y': 365 } as const

function useRecords() {
  return useSyncExternalStore(consentRegistry.subscribe, () => consentRegistry.list(), () => consentRegistry.list())
}

/**
 * The consent gate's UI: answers `guardSynthetic()` prompts with a declaration form, and
 * (dialog "consent") lists stored consents with revoke / delete.
 */
export function ConsentDialog() {
  const t = useT()
  const manage = useUi((s) => s.dialog === 'consent')
  const [pending, setPending] = useState<Pending | null>(null)

  useEffect(() => {
    setConsentPrompter((prompt) => new Promise((resolve) => setPending({ prompt, resolve })))
    return () => setConsentPrompter(null)
  }, [])

  if (pending)
    return (
      <Dialog
        open
        onClose={() => {
          pending.resolve(null)
          setPending(null)
        }}
        title={t('consent.title')}
      >
        <ConsentForm
          prompt={pending.prompt}
          onDone={(d) => {
            pending.resolve(d)
            setPending(null)
          }}
        />
      </Dialog>
    )
  return (
    <Dialog open={manage} onClose={() => setUi({ dialog: null })} title={t('consent.registry')}>
      <ConsentList />
    </Dialog>
  )
}

function ConsentList() {
  const t = useT()
  const records = useRecords()
  return (
    <div className="space-y-3" data-testid="consent-registry">
      <p className="text-sm text-muted">{t('consent.registry.d')}</p>
      {!records.length && <p className="rounded-xl bg-raised px-3 py-2 text-sm">{t('consent.registry.empty')}</p>}
      <ul className="space-y-2">
        {records.map((r) => (
          <li key={r.id} className="rounded-xl border border-line px-3 py-2 text-sm" data-testid="consent-record">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-medium">{r.subjectName}</div>
                <div className="text-xs text-muted">
                  {r.features.map((f) => t(`consent.feature.${f}` as MessageKey)).join(' · ')} · {new Date(r.createdAt).toLocaleDateString()}
                  {r.revokedAt ? ` · ${t('consent.revoked')}` : ''}
                </div>
              </div>
              <div className="flex gap-1">
                {!r.revokedAt && (
                  <Button size="sm" variant="ghost" onClick={() => consentRegistry.revoke(r.id)}>
                    {t('consent.revoke')}
                  </Button>
                )}
                <Button size="sm" variant="ghost" aria-label={t('consent.delete')} title={t('consent.delete')} onClick={() => consentRegistry.remove(r.id)}>
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ConsentForm({ prompt, onDone }: { prompt: ConsentPrompt; onDone: (d: ConsentDeclaration | null) => void }) {
  const t = useT()
  const id = useId()
  const [subjectName, setSubject] = useState('')
  const [declaredBy, setDeclaredBy] = useState('')
  const [relation, setRelation] = useState<'self' | 'third-party'>('self')
  const [evidence, setEvidence] = useState('')
  const [features, setFeatures] = useState<SyntheticFeature[]>([prompt.feature])
  const [att, setAtt] = useState({ rights: false, adultOrGuardian: false, noDeception: false, disclose: false })
  const [signature, setSignature] = useState('')
  const [expiry, setExpiry] = useState<keyof typeof EXPIRY>('1y')
  const [errors, setErrors] = useState<DeclarationError[]>([])

  const declaration = (): ConsentDeclaration => ({
    subjectName: relation === 'self' ? subjectName || declaredBy : subjectName,
    declaredBy,
    relation,
    features,
    permissionEvidence: relation === 'third-party' ? evidence : undefined,
    attestations: att,
    signature,
    expiresAt: EXPIRY[expiry] ? Date.now() + EXPIRY[expiry] * 86_400_000 : undefined,
  })
  const submit = () => {
    const d = declaration()
    const errs = validateDeclaration(d)
    setErrors(errs)
    if (!errs.length) onDone(d)
  }
  const bad = (e: DeclarationError) => errors.includes(e)
  const field = 'h-9 w-full rounded-lg border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-sun'

  return (
    <form
      className="space-y-4"
      data-testid="consent-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="flex gap-3 rounded-xl bg-raised px-3 py-2 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-hidden />
        <p>
          {t('consent.intro', { feature: t(`consent.feature.${prompt.feature}` as MessageKey), file: prompt.sourceName })}
          {prompt.reason !== 'none' && <span className="block text-xs text-muted">{t(`consent.reason.${prompt.reason}` as MessageKey)}</span>}
        </p>
      </div>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-[13px] text-muted">{t('consent.relation')}</legend>
        {(['self', 'third-party'] as const).map((r) => (
          <label key={r} className="flex items-center gap-2 text-sm">
            <input type="radio" name={`${id}-rel`} checked={relation === r} onChange={() => setRelation(r)} />
            {t(`consent.relation.${r}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[13px] text-muted">
          {t('consent.declaredBy')}
          <input className={`${field} mt-1 ${bad('declaredBy') ? 'border-cut' : 'border-line'}`} value={declaredBy} onChange={(e) => setDeclaredBy(e.target.value)} autoComplete="name" aria-invalid={bad('declaredBy')} />
        </label>
        <label className="text-[13px] text-muted">
          {t('consent.subject')}
          <input
            className={`${field} mt-1 ${bad('subjectName') ? 'border-cut' : 'border-line'}`}
            value={relation === 'self' ? subjectName || declaredBy : subjectName}
            onChange={(e) => setSubject(e.target.value)}
            aria-invalid={bad('subjectName')}
          />
        </label>
      </div>
      {relation === 'third-party' && (
        <label className="block text-[13px] text-muted">
          {t('consent.evidence')}
          <textarea
            className={`mt-1 min-h-16 w-full rounded-lg border bg-surface px-2 py-1 text-sm ${bad('permissionEvidence') ? 'border-cut' : 'border-line'}`}
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder={t('consent.evidence.ph')}
            aria-invalid={bad('permissionEvidence')}
          />
        </label>
      )}
      <fieldset>
        <legend className="mb-1 text-[13px] text-muted">{t('consent.features')}</legend>
        <div className="grid grid-cols-2 gap-1">
          {SYNTHETIC_FEATURES.map((f) => (
            <label key={f} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={features.includes(f)} onChange={(e) => setFeatures((cur) => (e.target.checked ? [...cur, f] : cur.filter((x) => x !== f)))} />
              {t(`consent.feature.${f}` as MessageKey)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1.5">
        <SectionLabel>{t('consent.attest')}</SectionLabel>
        {(Object.keys(att) as (keyof typeof att)[]).map((k) => (
          <label key={k} className={`flex items-start gap-2 text-sm ${bad(k) ? 'text-cut' : ''}`}>
            <input type="checkbox" className="mt-1" checked={att[k]} onChange={(e) => setAtt((a) => ({ ...a, [k]: e.target.checked }))} data-testid={`consent-attest-${k}`} />
            {t(`consent.attest.${k}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[13px] text-muted">
          {t('consent.signature')}
          <input className={`${field} mt-1 ${bad('signature') ? 'border-cut' : 'border-line'}`} value={signature} onChange={(e) => setSignature(e.target.value)} aria-invalid={bad('signature')} />
        </label>
        <label className="text-[13px] text-muted">
          {t('consent.expiry')}
          <select className={`${field} mt-1 border-line`} value={expiry} onChange={(e) => setExpiry(e.target.value as keyof typeof EXPIRY)}>
            {(Object.keys(EXPIRY) as (keyof typeof EXPIRY)[]).map((k) => (
              <option key={k} value={k}>
                {t(`consent.expiry.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {errors.length > 0 && (
        <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
          {t('consent.invalid')}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onDone(null)}>
          {t('consent.refuse')}
        </Button>
        <Button variant="primary" type="submit" data-testid="consent-submit">
          <UserCheck className="size-4" aria-hidden /> {t('consent.grant')}
        </Button>
      </div>
    </form>
  )
}
