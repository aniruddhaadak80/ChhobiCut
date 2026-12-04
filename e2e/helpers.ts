import type { Page } from '@playwright/test'

/** Mark the first-run tour as seen so it never overlays the editor. The tour itself is covered in qa.spec.ts. */
export const skipTour = (page: Page) => page.addInitScript(() => localStorage.setItem('oc:tour', 'done'))
