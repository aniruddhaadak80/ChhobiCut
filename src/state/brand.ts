import { DEFAULT_BRAND, type BrandKit } from '../captions/types'

const KIT_KEY = 'oc:brand-kit'

/** The user's saved default brand kit (applied to new projects). */
export function loadSavedBrand(): BrandKit | null {
  try {
    const raw = localStorage.getItem(KIT_KEY)
    return raw ? { ...DEFAULT_BRAND, ...(JSON.parse(raw) as Partial<BrandKit>) } : null
  } catch {
    return null
  }
}

export function saveBrandKit(brand: BrandKit): void {
  try {
    localStorage.setItem(KIT_KEY, JSON.stringify({ ...brand, showSafeZone: false }))
  } catch {
    /* ignore */
  }
}
