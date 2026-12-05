import { useId, type ReactNode } from 'react'
import { Cpu, RefreshCw } from 'lucide-react'
import { BROWSER_LLMS } from '../../ai/models'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { Button, Dialog, SectionLabel, Toggle } from '../../components/ui'
import { DEFAULT_CLOUD_MODELS } from '../providers'
import { AGENT_ROLES, type ProviderId, type ProviderStatus } from '../providers/types'
import { resolveRole } from '../planner/swarm'
import { refreshProviders, setAgent, updateSettings, useAgent } from '../store'

const input = 'h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-sm outline-none focus:border-sun'

function StatusPill({ st }: { st: ProviderStatus | undefined }) {
  const t = useT()
  const key: MessageKey = !st
    ? 'agent.provider.checking'
    : st.available
      ? 'agent.provider.ready'
      : st.reason === 'no-key'
        ? 'agent.provider.noKey'
        : st.reason === 'no-models'
          ? 'agent.provider.noModels'
          : st.reason === 'needs-download'
            ? 'agent.provider.needsDownload'
            : 'agent.provider.notRunning'
  return (
    <span
      className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', st?.available ? 'bg-ok/15 text-ok' : 'bg-surface text-muted')}
      data-testid={`agent-status-${st?.id ?? 'unknown'}`}
    >
      {t(key)}
    </span>
  )
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-muted">
        {label}
      </label>
      {children(id)}
    </div>
  )
}

function ProviderRow({ id, title, statuses, children }: { id: ProviderId; title: string; statuses: ProviderStatus[]; children?: ReactNode }) {
  const st = statuses.find((s) => s.id === id)
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <StatusPill st={st} />
      </div>
      {children}
    </div>
  )
}

/** Providers, keys and the per-role model assignment. */
export function AgentSettingsDialog() {
  const t = useT()
  const open = useAgent((s) => s.settingsOpen)
  const settings = useAgent((s) => s.settings)
  const statuses = useAgent((s) => s.statuses)
  const detecting = useAgent((s) => s.detecting)
  const browser = statuses.find((s) => s.id === 'browser')
  const webgpu = browser?.webgpu ?? false
  const model = BROWSER_LLMS.find((m) => m.id === settings.browserModel) ?? BROWSER_LLMS[1]
  const cached = browser?.cached?.includes(model.id) ?? false

  const options: { value: string; label: string }[] = [
    { value: 'auto', label: t('agent.settings.auto') },
    { value: 'rules', label: t('agent.settings.rules') },
  ]
  for (const st of statuses) {
    if (!st.available) continue
    for (const m of st.models.slice(0, 20)) options.push({ value: `${st.id}:${m}`, label: `${t(`agent.provider.${st.id}` as MessageKey)} · ${m}` })
  }

  const redetect = () => void refreshProviders()

  return (
    <Dialog open={open} onClose={() => setAgent({ settingsOpen: false })} title={t('agent.settings.title')} wide>
      <div className="oc-scroll max-h-[70dvh] space-y-5 overflow-y-auto pr-1" data-testid="agent-settings">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>{t('agent.settings.providers')}</SectionLabel>
          <Button size="sm" variant="ghost" onClick={redetect} disabled={detecting} data-testid="agent-detect">
            <RefreshCw className={cx('size-3.5', detecting && 'animate-spin')} /> {t('agent.settings.detect')}
          </Button>
        </div>

        <ProviderRow id="browser" title={t('agent.provider.browser')} statuses={statuses}>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Cpu className="size-3.5" /> {t(webgpu ? 'agent.settings.webgpu' : 'agent.settings.wasm')}
          </p>
          <Field label={t('agent.settings.browserModel')}>
            {(id) => (
              <select id={id} className={input} value={settings.browserModel} onChange={(e) => updateSettings({ browserModel: e.target.value })} data-testid="agent-browser-model">
                {BROWSER_LLMS.filter((m) => (browser?.models.length ? browser.models.includes(m.id) : !m.webgpuOnly)).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} · {m.sizeMB[webgpu ? 'webgpu' : 'wasm']} MB{m.lowEnd ? ` · ${t('agent.settings.lowEnd')}` : ''}
                    {browser?.cached?.includes(m.id) ? ` · ${t('agent.provider.cached')}` : ''}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {!cached && (
            <Toggle
              label={t('agent.settings.download', { mb: model.sizeMB[webgpu ? 'webgpu' : 'wasm'] })}
              hint={t('agent.settings.downloadHint')}
              checked={settings.browserConsent}
              onChange={(v) => {
                updateSettings({ browserConsent: v })
                redetect()
              }}
            />
          )}
        </ProviderRow>

        <ProviderRow id="ollama" title={t('agent.provider.ollama')} statuses={statuses}>
          <Field label={t('agent.settings.url')}>
            {(id) => <input id={id} className={input} value={settings.ollamaUrl} onChange={(e) => updateSettings({ ollamaUrl: e.target.value })} onBlur={redetect} spellCheck={false} />}
          </Field>
          <p className="text-xs text-muted">{t('agent.settings.ollamaHelp')}</p>
        </ProviderRow>

        <ProviderRow id="lmstudio" title={t('agent.provider.lmstudio')} statuses={statuses}>
          <Field label={t('agent.settings.url')}>
            {(id) => <input id={id} className={input} value={settings.lmstudioUrl} onChange={(e) => updateSettings({ lmstudioUrl: e.target.value })} onBlur={redetect} spellCheck={false} />}
          </Field>
          <p className="text-xs text-muted">{t('agent.settings.lmstudioHelp')}</p>
        </ProviderRow>

        <div className="space-y-3">
          <SectionLabel>{t('agent.settings.cloud')}</SectionLabel>
          <Toggle
            label={t('agent.settings.allowCloud')}
            hint={t('agent.settings.cloudHint')}
            checked={settings.allowCloud}
            onChange={(v) => {
              updateSettings({ allowCloud: v })
              redetect()
            }}
          />
          {settings.allowCloud &&
            (['openrouter', 'openai', 'gemini'] as const).map((id) => (
              <ProviderRow key={id} id={id} title={t(`agent.provider.${id}` as MessageKey)} statuses={statuses}>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label={t('agent.settings.key', { name: t(`agent.provider.${id}` as MessageKey) })}>
                    {(fid) => (
                      <input
                        id={fid}
                        type="password"
                        autoComplete="off"
                        className={input}
                        value={settings.keys[id] ?? ''}
                        onChange={(e) => updateSettings({ keys: { ...settings.keys, [id]: e.target.value } })}
                        onBlur={redetect}
                      />
                    )}
                  </Field>
                  <Field label={t('agent.settings.model')}>
                    {(fid) => (
                      <input
                        id={fid}
                        className={input}
                        placeholder={DEFAULT_CLOUD_MODELS[id]}
                        value={settings.cloudModels[id] ?? ''}
                        onChange={(e) => updateSettings({ cloudModels: { ...settings.cloudModels, [id]: e.target.value } })}
                        onBlur={redetect}
                        spellCheck={false}
                      />
                    )}
                  </Field>
                </div>
              </ProviderRow>
            ))}
        </div>

        <div className="space-y-3">
          <SectionLabel>{t('agent.settings.roles')}</SectionLabel>
          <p className="text-xs text-muted">{t('agent.settings.rolesHint')}</p>
          {AGENT_ROLES.map((role) => {
            const active = resolveRole(role, settings, statuses)
            const value = settings.roles[role]
            const list = options.some((o) => o.value === value) ? options : [...options, { value, label: value }]
            return (
              <Field key={role} label={t(`agent.role.${role}` as MessageKey)}>
                {(id) => (
                  <div className="space-y-1">
                    <select
                      id={id}
                      className={input}
                      value={value}
                      onChange={(e) => updateSettings({ roles: { ...settings.roles, [role]: e.target.value } })}
                      data-testid={`agent-role-${role}`}
                    >
                      {list.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-muted">
                      {t('agent.settings.active', { model: active ? `${active.provider}:${active.model}` : t('agent.settings.rules') })}
                    </p>
                  </div>
                )}
              </Field>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}
