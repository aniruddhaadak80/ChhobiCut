// Trusted Types default policy first: nothing may reach a DOM sink before it exists.
import './security/trusted-types'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
// Bengali / Hindi UI text: regular and medium weights (the caption renderer loads 700 itself).
// unicode-range keeps these from downloading until Bengali or Devanagari text is on screen.
import '@fontsource/noto-sans-bengali/bengali-400.css'
import '@fontsource/noto-sans-bengali/bengali-500.css'
import '@fontsource/noto-sans-bengali/bengali-600.css'
import '@fontsource/noto-sans-bengali/bengali-700.css'
import '@fontsource/noto-sans-devanagari/devanagari-400.css'
import '@fontsource/noto-sans-devanagari/devanagari-500.css'
import '@fontsource/noto-sans-devanagari/devanagari-600.css'
import '@fontsource/noto-sans-devanagari/devanagari-700.css'
import { App } from './app/App'
import { initLocale } from './i18n'
import { matchRoute } from './seo/routes'

// Which public page this URL is. The static HTML already shows it (prerendered at build time);
// the service worker may answer any URL with index.html, so the path decides, not the markup.
const route = matchRoute(location.pathname, import.meta.env.BASE_URL)
// A page written in one language shows its interface in that language. The English home page
// keeps the visitor's saved or browser language, as before.
if (route && (route.kind === 'guide' || route.locale !== 'en')) initLocale(route.locale)
if (route && document.title !== route.title) document.title = route.title

const root = document.getElementById('root')!
// createRoot (not hydrateRoot) replaces the static markup: the saved theme, language and recent
// projects legitimately differ from the build-time render, so this avoids hydration mismatches.
if (route?.kind === 'guide') {
  // Guide text loads only on guide pages; the static HTML stays on screen until it arrives.
  void import('./seo/GuidePage').then(({ GuidePage }) =>
    createRoot(root).render(
      <StrictMode>
        <App page={<GuidePage route={route} />} />
      </StrictMode>,
    ),
  )
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
