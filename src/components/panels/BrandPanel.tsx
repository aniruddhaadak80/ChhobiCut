import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, Download, FileUp, RotateCcw, Save, Trash2, Type, Upload } from 'lucide-react'
import { FONT_CHOICES, getPreset } from '../../captions/presets'
import { DEFAULT_BRAND, type BrandKit, type SafeZoneId } from '../../captions/types'
import { resolveOverlays } from '../../captions/overlays'
import {
  addCustomFont,
  base64ToBytes,
  bytesToBase64,
  FontUploadError,
  getCustomFonts,
  removeCustomFont,
  subscribeCustomFonts,
} from '../../captions/custom-fonts'
import { deleteKit, kitFile, kitFileName, listKits, parseKitFile, saveKit, subscribeKits, type KitFile, type NamedKit } from '../../captions/brand-kits'
import { saveBrandKit } from '../../state/brand'
import { useT, type MessageKey } from '../../i18n'
import { getProject, updateProject, useProject } from '../../state/store'
import { Button, ColorField, SectionLabel, Segmented, Slider, Toggle } from '../ui'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function BrandPanel() {
  const t = useT()
  const brand = useProject((p) => p.brand)
  const styleId = useProject((p) => p.styleId)
  const style = getPreset(styleId)
  const customFonts = useSyncExternalStore(subscribeCustomFonts, getCustomFonts, getCustomFonts)
  const kits = useSyncExternalStore(subscribeKits, listKits, listKits)
  const [savedKit, setSavedKit] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [kitName, setKitName] = useState('')
  const [withFonts, setWithFonts] = useState(true)
  const fontInput = useRef<HTMLInputElement>(null)
  const kitInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!savedKit) return
    const id = setTimeout(() => setSavedKit(false), 2000)
    return () => clearTimeout(id)
  }, [savedKit])
  useEffect(() => {
    if (!note) return
    const id = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(id)
  }, [note])
  const set = (patch: Partial<BrandKit>, key?: string) => updateProject((p) => ({ ...p, brand: { ...p.brand, ...patch } }), { key })

  const onFont = async (file: File) => {
    try {
      const font = await addCustomFont(file.name, await file.arrayBuffer(), FONT_CHOICES)
      set({ fontFamily: font.family })
      setNote({ ok: true, text: t('brand.fontAdded', { name: font.family }) })
    } catch (e) {
      const code = e instanceof FontUploadError ? e.code : 'parse'
      setNote({ ok: false, text: t(`brand.fontError.${code}` as MessageKey) })
    }
  }

  const currentKit = (name: string): Omit<NamedKit, 'id' | 'savedAt'> => {
    const p = getProject()
    const o = resolveOverlays(p?.overlays)
    const { text: _text, ...title } = o.title
    return { name, styleId, brand, progress: o.progress, title }
  }

  const applyKit = (k: Pick<NamedKit, 'brand' | 'styleId' | 'progress' | 'title'>) =>
    updateProject((p) => {
      const o = resolveOverlays(p.overlays)
      return {
        ...p,
        styleId: k.styleId && getPreset(k.styleId).id === k.styleId ? k.styleId : p.styleId,
        brand: { ...k.brand, showSafeZone: p.brand.showSafeZone },
        overlays: { ...o, progress: k.progress ?? o.progress, title: k.title ? { ...k.title, text: o.title.text } : o.title },
      }
    })

  const exportKits = (list: NamedKit[]) => {
    const entries: KitFile['kits'] = list.map(({ id: _id, savedAt: _s, ...k }) => {
      const font = withFonts ? customFonts.find((f) => f.family === k.brand.fontFamily) : undefined
      return font ? { ...k, fonts: [{ family: font.family, fileName: font.fileName, data: bytesToBase64(font.data) }] } : k
    })
    download(kitFileName(list.length === 1 ? list[0].name : 'brand-kits'), JSON.stringify(kitFile(entries), null, 2))
  }

  const onImport = async (file: File) => {
    const res = parseKitFile(await file.text())
    if (!res.ok) {
      setNote({ ok: false, text: t('brand.kitError') })
      return
    }
    for (const k of res.kits) {
      let brandFont = k.brand.fontFamily
      for (const f of k.fonts ?? []) {
        try {
          const added = await addCustomFont(f.fileName, base64ToBytes(f.data), FONT_CHOICES, f.family)
          if (brandFont === f.family) brandFont = added.family
        } catch {
          /* a broken embedded font falls back to the style font */
          if (brandFont === f.family) brandFont = null
        }
      }
      saveKit({ name: k.name, styleId: k.styleId, brand: { ...k.brand, fontFamily: brandFont }, progress: k.progress, title: k.title })
    }
    if (res.kits.length === 1) applyKit(listKits()[0])
    setNote({ ok: true, text: t('brand.kitImported', { count: res.kits.length }) })
  }

  const fontLabel = (f: string) => f.replace(' Variable', '')

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <SectionLabel>{t('brand.font')}</SectionLabel>
        <select
          aria-label={t('brand.font')}
          value={brand.fontFamily ?? ''}
          onChange={(e) => set({ fontFamily: e.target.value || null })}
          className="w-full h-10 rounded-xl border border-line bg-raised px-3 text-sm"
          style={{ fontFamily: brand.fontFamily ? `"${brand.fontFamily}"` : undefined }}
          data-testid="brand-font"
        >
          <option value="">{t('brand.fontDefault')} ({fontLabel(style.font.family)})</option>
          {customFonts.length > 0 && (
            <optgroup label={t('brand.customFonts')}>
              {customFonts.map((f) => (
                <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>
                  {f.family}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="ChhobiCut">
            {FONT_CHOICES.map((f) => (
              <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>
                {fontLabel(f)}
              </option>
            ))}
          </optgroup>
        </select>
        <input
          ref={fontInput}
          type="file"
          accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
          className="hidden"
          data-testid="font-upload"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onFont(f)
          }}
        />
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => fontInput.current?.click()}>
            <Upload className="size-3.5" /> {t('brand.uploadFont')}
          </Button>
          <span className="text-[11px] text-muted">{t('brand.uploadHint')}</span>
        </div>
        {customFonts.length > 0 && (
          <ul className="space-y-1" aria-label={t('brand.customFonts')}>
            {customFonts.map((f) => (
              <li key={f.family} className="flex items-center gap-2 rounded-lg bg-raised/60 px-2 py-1 text-sm">
                <Type className="size-3.5 text-muted" />
                <span className="truncate" style={{ fontFamily: `"${f.family}"` }}>
                  {f.family}
                </span>
                <button
                  type="button"
                  className="ml-auto grid size-6 place-items-center rounded-md text-muted hover:bg-cut/10 hover:text-cut"
                  aria-label={t('brand.removeFont', { name: f.family })}
                  title={t('brand.removeFont', { name: f.family })}
                  onClick={() => {
                    if (brand.fontFamily === f.family) set({ fontFamily: null })
                    void removeCustomFont(f.family)
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {note && (
          <p role="status" data-testid="brand-note" className={note.ok ? 'text-xs text-emerald-600 dark:text-emerald-400' : 'text-xs text-cut'}>
            {note.text}
          </p>
        )}
      </section>
      <section className="space-y-3">
        <SectionLabel>{t('brand.colours')}</SectionLabel>
        <ColorField label={t('brand.text')} value={brand.textColor} fallback={style.colors.text} onChange={(v) => set({ textColor: v })} />
        <ColorField label={t('brand.active')} value={brand.activeColor} fallback={style.colors.active} onChange={(v) => set({ activeColor: v })} />
        <ColorField label={t('brand.emphasis')} value={brand.emphasisColor} fallback={style.colors.emphasis} onChange={(v) => set({ emphasisColor: v })} />
      </section>
      <section className="space-y-4">
        <SectionLabel>{t('brand.layout')}</SectionLabel>
        <Slider label={t('brand.size')} value={brand.scale} min={0.5} max={1.8} onChange={(v) => set({ scale: v }, 'scale')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('brand.position')} value={brand.positionY} min={0.1} max={0.92} onChange={(v) => set({ positionY: v }, 'posY')} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="space-y-1">
          <Slider
            label={t('brand.positionX')}
            value={brand.positionX ?? 0.5}
            min={0.1}
            max={0.9}
            onChange={(v) => set({ positionX: Math.abs(v - 0.5) < 0.015 ? undefined : v }, 'posX')}
            format={(v) => (brand.positionX == null ? t('brand.centre') : `${Math.round(v * 100)}%`)}
          />
        </div>
      </section>
      <section className="space-y-3">
        <SectionLabel>{t('brand.safe')}</SectionLabel>
        <Segmented<SafeZoneId>
          label={t('brand.safe')}
          value={brand.safeZone}
          onChange={(v) => set({ safeZone: v })}
          options={[
            { value: 'tiktok', label: 'TikTok' },
            { value: 'reels', label: 'Reels' },
            { value: 'shorts', label: 'Shorts' },
            { value: 'none', label: t('common.none') },
          ]}
        />
        <Toggle label={t('brand.safeShow')} checked={brand.showSafeZone} onChange={(v) => set({ showSafeZone: v })} />
      </section>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            saveBrandKit(brand)
            setSavedKit(true)
          }}
          data-testid="save-brand"
        >
          {savedKit ? <Check className="size-3.5" /> : <Save className="size-3.5" />} {savedKit ? t('brand.saved') : t('brand.saveKit')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_BRAND })}>
          <RotateCcw className="size-3.5" /> {t('brand.reset')}
        </Button>
      </div>

      <section className="space-y-3" data-testid="brand-kits">
        <SectionLabel>{t('brand.kits')}</SectionLabel>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const name = kitName.trim() || t('brand.kitNamePlaceholder')
            saveKit(currentKit(name))
            setKitName('')
          }}
        >
          <input
            value={kitName}
            onChange={(e) => setKitName(e.target.value)}
            maxLength={60}
            aria-label={t('brand.kitName')}
            placeholder={t('brand.kitNamePlaceholder')}
            data-testid="kit-name"
            className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-raised px-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
          />
          <Button size="sm" type="submit" data-testid="kit-save">
            <Save className="size-3.5" /> {t('brand.saveNamed')}
          </Button>
        </form>
        {kits.length === 0 ? (
          <p className="text-xs text-muted">{t('brand.noKits')}</p>
        ) : (
          <ul className="space-y-1.5" data-testid="kit-list">
            {kits.map((k) => (
              <li key={k.id} className="flex items-center gap-2 rounded-xl border border-line bg-raised/60 px-2 py-1.5">
                <span className="flex -space-x-1">
                  {[k.brand.textColor, k.brand.activeColor, k.brand.emphasisColor].map((c, i) => (
                    <span key={i} className="size-3.5 rounded-full border border-line" style={{ background: c ?? 'transparent' }} />
                  ))}
                </span>
                <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:text-sun" onClick={() => applyKit(k)} title={t('brand.applyKit', { name: k.name })}>
                  {k.name}
                </button>
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded-md text-muted hover:bg-surface hover:text-fg"
                  aria-label={`${t('brand.exportKit')}: ${k.name}`}
                  title={t('brand.exportKit')}
                  onClick={() => exportKits([k])}
                >
                  <Download className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded-md text-muted hover:bg-cut/10 hover:text-cut"
                  aria-label={t('brand.deleteKit', { name: k.name })}
                  title={t('brand.deleteKit', { name: k.name })}
                  onClick={() => deleteKit(k.id)}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={kitInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="kit-import"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onImport(f)
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => kitInput.current?.click()}>
            <FileUp className="size-3.5" /> {t('brand.importKit')}
          </Button>
          <Button size="sm" variant="ghost" data-testid="kit-export" onClick={() => exportKits(kits.length ? kits : [{ ...currentKit(t('brand.kitNamePlaceholder')), id: 'current', savedAt: 0 }])}>
            <Download className="size-3.5" /> {t('brand.exportKit')}
          </Button>
        </div>
        {customFonts.length > 0 && <Toggle label={t('brand.withFonts')} checked={withFonts} onChange={setWithFonts} />}
      </section>
    </div>
  )
}
