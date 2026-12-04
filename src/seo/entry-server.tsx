/**
 * Build-time renderer (scripts/prerender.mjs). Renders each public page to static HTML so search
 * engines and link previews see real text; the browser then renders the same page on top of it.
 */
import { renderToString } from 'react-dom/server'
import { Landing } from '../components/Landing'
import { initLocale } from '../i18n'
import { GuidePage } from './GuidePage'
import { headTags, sitemapXml } from './head'
import { routeById, ROUTES } from './routes'

// Re-exported for scripts/prerender.mjs (a build entry, not a component module).
// eslint-disable-next-line react-refresh/only-export-components
export { ROUTES, headTags, sitemapXml }

// eslint-disable-next-line react-refresh/only-export-components
export function renderRoute(id: string): string {
  const route = routeById(id)
  initLocale(route.locale)
  // Same wrapper as App renders around the landing, so the static markup matches the live page.
  return renderToString(route.kind === 'home' ? <div><Landing /></div> : <div><GuidePage route={route} /></div>)
}
