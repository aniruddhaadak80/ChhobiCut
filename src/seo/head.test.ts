import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { initLocale } from '../i18n'
import { GuidePage } from './GuidePage'
import { GUIDES } from './guides'
import { escapeHtml, faqOf, headTags, jsonLdOf, jsonLdScript, sitemapXml } from './head'
import { alternatesOf, canonicalOf, GUIDE_IDS, matchRoute, ROUTES, SITE_URL } from './routes'

type Node = Record<string, unknown>
const graphOf = (id: string) => (jsonLdOf(ROUTES.find((r) => r.id === id)!)['@graph'] as Node[])
const typesOf = (n: Node) => ([] as string[]).concat(n['@type'] as string | string[])
const find = (g: Node[], type: string) => g.find((n) => typesOf(n).includes(type))

describe('routes', () => {
  it('have unique ids, paths, titles and descriptions', () => {
    for (const key of ['id', 'path', 'title', 'description', 'ogImage'] as const) {
      expect(new Set(ROUTES.map((r) => r[key])).size, key).toBe(ROUTES.length)
    }
  })

  it('have descriptions a search result can show and valid dates', () => {
    for (const r of ROUTES) {
      expect(r.description.length, r.id).toBeGreaterThanOrEqual(70)
      expect(r.description.length, r.id).toBeLessThanOrEqual(175)
      expect(r.title.length, r.id).toBeLessThanOrEqual(80)
      expect(r.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(r.path === '' || r.path.endsWith('/'), r.id).toBe(true)
    }
  })

  it('match their own paths, with or without the base, slash or index.html', () => {
    expect(matchRoute('/ChhobiCut/', '/ChhobiCut/')?.id).toBe('home')
    expect(matchRoute('/ChhobiCut', '/ChhobiCut/')?.id).toBe('home')
    expect(matchRoute('/ChhobiCut/bn/', '/ChhobiCut/')?.id).toBe('home-bn')
    expect(matchRoute('/ChhobiCut/free-submagic-alternative', '/ChhobiCut/')?.id).toBe('submagic')
    expect(matchRoute('/ChhobiCut/srt-vtt-subtitle-generator/index.html', '/ChhobiCut/')?.id).toBe('srt')
    expect(matchRoute('/hi/auto-captions-hindi-hinglish/', '/')?.id).toBe('hindi-hi')
    expect(matchRoute('/ChhobiCut/nope/', '/ChhobiCut/')).toBeNull()
    expect(matchRoute('/elsewhere/', '/ChhobiCut/')).toBeNull()
  })

  it('every guide route has content and every related link points at a guide', () => {
    for (const r of ROUTES.filter((x) => x.kind === 'guide')) {
      const g = GUIDES[r.id]
      expect(g, r.id).toBeTruthy()
      expect(g.steps.length).toBeGreaterThanOrEqual(3)
      expect(g.faq.length).toBeGreaterThanOrEqual(3)
      for (const id of g.related) expect(GUIDE_IDS, `${r.id} -> ${id}`).toContain(id)
      if (g.comparison) {
        expect(g.comparison.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        for (const s of g.comparison.sources) expect(s.url).toMatch(/^https:\/\//)
      }
    }
    expect(Object.keys(GUIDES).sort()).toEqual(ROUTES.filter((x) => x.kind === 'guide').map((x) => x.id).sort())
  })

  it('guides read naturally: the target phrase is not repeated over and over', () => {
    for (const r of ROUTES.filter((x) => x.kind === 'guide')) {
      const g = GUIDES[r.id]
      const text = JSON.stringify(g).toLowerCase()
      const phrase = r.name.toLowerCase()
      expect(text.split(phrase).length - 1, `${r.id}: "${phrase}"`).toBeLessThanOrEqual(3)
    }
  })
})

describe('head tags', () => {
  it('escape attribute values', () => {
    expect(escapeHtml('a "b" <c> & d')).toBe('a &quot;b&quot; &lt;c&gt; &amp; d')
  })

  it('carry canonical, description, Open Graph and Twitter tags for every page', () => {
    for (const r of ROUTES) {
      const head = headTags(r)
      expect(head).toContain(`<link rel="canonical" href="${canonicalOf(r)}" />`)
      expect(head).toContain(`<meta property="og:image" content="${SITE_URL}og/${r.ogImage}" />`)
      expect(head).toContain('<meta property="og:image:width" content="1200" />')
      expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />')
      expect(head.match(/<title>/g)).toHaveLength(1)
    }
  })

  it('have reciprocal hreflang links with an x-default', () => {
    for (const r of ROUTES) {
      const alts = alternatesOf(r)
      const head = headTags(r)
      if (alts.length < 2) {
        expect(head).not.toContain('hreflang')
        continue
      }
      for (const a of alts) {
        expect(head).toContain(`<link rel="alternate" hreflang="${a.locale}" href="${canonicalOf(a)}" />`)
        expect(headTags(a)).toContain(`hreflang="${r.locale}" href="${canonicalOf(r)}"`)
      }
      expect(head).toContain('hreflang="x-default"')
    }
    expect(alternatesOf(ROUTES[0]).map((r) => r.locale)).toEqual(['en', 'bn', 'hi'])
  })
})

describe('JSON-LD', () => {
  it('is valid JSON that cannot close its script tag', () => {
    for (const r of ROUTES) {
      const script = jsonLdScript(r)
      const body = script.slice(script.indexOf('>') + 1, script.lastIndexOf('</script>'))
      expect(body).not.toMatch(/<\/?script/i)
      expect(JSON.parse(body)['@context']).toBe('https://schema.org')
    }
  })

  it('describes the app as a free SoftwareApplication', () => {
    const app = find(graphOf('home'), 'SoftwareApplication')!
    expect(app.name).toBe('ChhobiCut')
    expect(app.applicationCategory).toBe('MultimediaApplication')
    expect(app.operatingSystem).toBeTruthy()
    expect(app.offers).toMatchObject({ '@type': 'Offer', price: '0', priceCurrency: 'USD' })
  })

  it('has a BreadcrumbList on guides that matches the visible breadcrumb', () => {
    for (const r of ROUTES.filter((x) => x.kind === 'guide')) {
      const page = find(graphOf(r.id), 'WebPage')!
      expect(page.url).toBe(canonicalOf(r))
      const crumbs = page.breadcrumb as { '@type': string; itemListElement: Node[] }
      expect(crumbs['@type']).toBe('BreadcrumbList')
      expect(crumbs.itemListElement.map((i) => i.position)).toEqual([1, 2])
      for (const item of crumbs.itemListElement) {
        expect(item['@type']).toBe('ListItem')
        expect(item.name).toBeTruthy()
        expect(String(item.item)).toMatch(/^https:\/\/aniruddhaadak80\.github\.io\/ChhobiCut\//)
      }
      expect(crumbs.itemListElement[1].item).toBe(canonicalOf(r))
    }
  })

  it('has a FAQPage whose questions are the ones on the page', () => {
    for (const r of ROUTES) {
      const page = find(graphOf(r.id), 'FAQPage')!
      expect(page, r.id).toBeTruthy()
      const qs = page.mainEntity as Node[]
      expect(qs.length).toBe(faqOf(r).length)
      for (const q of qs) {
        expect(q['@type']).toBe('Question')
        expect(q.name).toBeTruthy()
        expect((q.acceptedAnswer as Node)['@type']).toBe('Answer')
        expect((q.acceptedAnswer as Node).text).toBeTruthy()
      }
    }
  })
})

describe('sitemap', () => {
  it('lists every page with lastmod and hreflang alternates, as well-formed XML', () => {
    const xml = sitemapXml()
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
    const locs = [...doc.getElementsByTagName('loc')].map((n) => n.textContent)
    expect(locs).toEqual(ROUTES.map(canonicalOf))
    expect(doc.getElementsByTagName('lastmod')).toHaveLength(ROUTES.length)
    expect(xml).toContain('hreflang="bn" href="https://aniruddhaadak80.github.io/ChhobiCut/bn/auto-captions-bengali/"')
  })
})

describe('guide page markup', () => {
  it('renders one h1, the steps and the FAQ for every guide', () => {
    for (const r of ROUTES.filter((x) => x.kind === 'guide')) {
      initLocale(r.locale)
      const html = renderToString(createElement(GuidePage, { route: r }))
      const doc = new DOMParser().parseFromString(html, 'text/html')
      expect(doc.querySelectorAll('h1'), r.id).toHaveLength(1)
      expect(doc.querySelector('h1')!.textContent).toBe(GUIDES[r.id].h1)
      expect([...doc.querySelectorAll('summary')].map((s) => s.textContent)).toEqual(GUIDES[r.id].faq.map((f) => f.q))
      expect(doc.querySelectorAll('ol li h3')).toHaveLength(GUIDES[r.id].steps.length)
      expect(html).not.toContain('undefined')
    }
    initLocale('en')
  })
})
