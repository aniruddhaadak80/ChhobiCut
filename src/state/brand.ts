import { sanitizeBrand } from '../captions/brand-kits'
import type { BrandKit } from '../captions/types'
import { LIMITS } from '../security/limits'

const KIT_KEY = 'oc:brand-kit'

/** The user's saved default brand kit (applied to new projects). */
export function loadSavedBrand(): BrandKit | null {
  try {
    const raw = localStorage.getItem(KIT_KEY)
    if (!raw || raw.length > LIMITS.storageChars) return null
    // localStorage is shared with everything on this origin: validate it like an imported file.
    return sanitizeBrand(JSON.parse(raw) as unknown)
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
