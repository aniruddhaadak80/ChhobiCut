/**
 * Public pages of the site: the landing (in English, Bengali and Hindi) and the guide pages.
 * Small on purpose: the app bundle uses it to pick what to render for a URL, while the guide text
 * itself lives in ./guides and loads only on a guide page. The build (scripts/prerender.mjs) turns
 * every route into a static HTML file with its own title, description, canonical, hreflang, Open
 * Graph image and JSON-LD, and lists it in sitemap.xml.
 */
export type SeoLocale = 'en' | 'bn' | 'hi'

export interface SeoRoute {
  id: string
  /** Path below the site base, '' for the home page; always ends in '/' otherwise. */
  path: string
  locale: SeoLocale
  /** Routes with the same group are translations of each other (hreflang alternates). */
  group: string
  kind: 'home' | 'guide'
  /** <title>: unique per page. */
  title: string
  /** <meta name="description">: unique per page, under ~160 characters. */
  description: string
  /** Short name for breadcrumbs and "related" links. */
  name: string
  /** Open Graph / Twitter title (the page title without the brand suffix). */
  ogTitle: string
  /** File in public/og/ (1200x630 PNG, rendered by `npm run og`). */
  ogImage: string
  ogAlt: string
  /** Date the page content was last changed (sitemap lastmod, "Updated" line). */
  updated: string
}

/** Production origin + base. Canonical URLs always point here, also on mirrors such as Vercel. */
export const SITE_URL = 'https://aniruddhaadak80.github.io/ChhobiCut/'

export const ROUTES: SeoRoute[] = [
  {
    id: 'home',
    path: '',
    locale: 'en',
    group: 'home',
    kind: 'home',
    title: 'ChhobiCut — free, local-first AI video editor in your browser',
    description:
      'Free, open-source AI video editor that runs on your device: captions in 90+ languages, edit by text, smart cuts, reframing and MP4 export. Nothing is uploaded.',
    name: 'ChhobiCut',
    ogTitle: 'ChhobiCut: the AI video editor that never uploads',
    ogImage: 'home.png',
    ogAlt: 'ChhobiCut: a free, local-first AI video editor that runs in the browser',
    updated: '2026-12-04',
  },
  {
    id: 'home-bn',
    path: 'bn/',
    locale: 'bn',
    group: 'home',
    kind: 'home',
    title: 'ChhobiCut (ছবিকাট) — ব্রাউজারেই ফ্রি লোকাল-ফার্স্ট AI ভিডিও এডিটর',
    description:
      'ফ্রি, ওপেন-সোর্স AI ভিডিও এডিটর, পুরোটাই আপনার ডিভাইসে: 90+ ভাষায় ক্যাপশন, লেখা এডিট করে কাটা, স্মার্ট কাট, রিফ্রেম ও MP4 এক্সপোর্ট। কিছুই আপলোড হয় না।',
    name: 'ChhobiCut (বাংলা)',
    ogTitle: 'ChhobiCut: যে AI ভিডিও এডিটর কিছুই আপলোড করে না',
    ogImage: 'home-bn.png',
    ogAlt: 'ChhobiCut: ব্রাউজারে চলা ফ্রি, লোকাল-ফার্স্ট AI ভিডিও এডিটর',
    updated: '2026-12-04',
  },
  {
    id: 'home-hi',
    path: 'hi/',
    locale: 'hi',
    group: 'home',
    kind: 'home',
    title: 'ChhobiCut — ब्राउज़र में मुफ़्त, लोकल-फ़र्स्ट AI वीडियो एडिटर',
    description:
      'मुफ़्त, ओपन-सोर्स AI वीडियो एडिटर, पूरी तरह आपके डिवाइस पर: 90+ भाषाओं में कैप्शन, टेक्स्ट एडिट करके कट, स्मार्ट कट, रीफ़्रेम और MP4 एक्सपोर्ट। कुछ भी अपलोड नहीं होता।',
    name: 'ChhobiCut (हिन्दी)',
    ogTitle: 'ChhobiCut: वह AI वीडियो एडिटर जो कुछ अपलोड नहीं करता',
    ogImage: 'home-hi.png',
    ogAlt: 'ChhobiCut: ब्राउज़र में चलने वाला मुफ़्त, लोकल-फ़र्स्ट AI वीडियो एडिटर',
    updated: '2026-12-04',
  },
  {
    id: 'submagic',
    path: 'free-submagic-alternative/',
    locale: 'en',
    group: 'submagic',
    kind: 'guide',
    title: 'Free Submagic Alternative: No Credits, No Watermark | ChhobiCut',
    description:
      'ChhobiCut is a free, open-source Submagic alternative: animated word-by-word captions, silence cutting and 9:16 export in your browser. Prices compared Dec 2026.',
    name: 'Free Submagic alternative',
    ogTitle: 'A free Submagic alternative that runs in your browser',
    ogImage: 'submagic.png',
    ogAlt: 'Free Submagic alternative: ChhobiCut, $0, no credits, no watermark',
    updated: '2026-12-04',
  },
  {
    id: 'opusclip',
    path: 'free-opusclip-alternative/',
    locale: 'en',
    group: 'opusclip',
    kind: 'guide',
    title: 'Free OpusClip Alternative: AI Clips Without Credits | ChhobiCut',
    description:
      'Find the best moments in a long video, caption them and export 9:16 clips with no credits and no watermark. An honest OpusClip comparison, prices checked Dec 2026.',
    name: 'Free OpusClip alternative',
    ogTitle: 'A free OpusClip alternative with on-device AI clips',
    ogImage: 'opusclip.png',
    ogAlt: 'Free OpusClip alternative: ChhobiCut finds clips on your device',
    updated: '2026-12-04',
  },
  {
    id: 'captions-ai',
    path: 'free-captions-ai-alternative/',
    locale: 'en',
    group: 'captions-ai',
    kind: 'guide',
    title: 'Free Captions.ai Alternative for Animated Captions | ChhobiCut',
    description:
      'Need animated captions but not AI avatars? ChhobiCut gives you 37 caption styles, 99 languages and MP4 export for free, in the browser. Compared with Captions.ai.',
    name: 'Free Captions.ai alternative',
    ogTitle: 'A free Captions.ai alternative for animated captions',
    ogImage: 'captions-ai.png',
    ogAlt: 'Free Captions.ai alternative: 37 animated caption styles for $0',
    updated: '2026-12-04',
  },
  {
    id: 'bengali',
    path: 'auto-captions-bengali/',
    locale: 'en',
    group: 'bengali',
    kind: 'guide',
    title: 'Auto Captions in Bengali: Free Bangla Subtitles | ChhobiCut',
    description:
      'Generate Bengali (Bangla) captions and subtitles from speech for free, in your browser. Correct Bengali script in the video, SRT export, no upload and no watermark.',
    name: 'Auto captions in Bengali',
    ogTitle: 'Auto captions in Bengali, free and private',
    ogImage: 'bengali.png',
    ogAlt: 'Bengali auto captions: বাংলা ক্যাপশন rendered in a vertical video',
    updated: '2026-12-04',
  },
  {
    id: 'bengali-bn',
    path: 'bn/auto-captions-bengali/',
    locale: 'bn',
    group: 'bengali',
    kind: 'guide',
    title: 'বাংলায় অটো ক্যাপশন: ফ্রি বাংলা সাবটাইটেল | ChhobiCut',
    description:
      'কথা থেকে বাংলা ক্যাপশন ও সাবটাইটেল তৈরি করুন বিনামূল্যে, সরাসরি ব্রাউজারে। ভিডিওতে সঠিক বাংলা হরফ, SRT এক্সপোর্ট, আপলোড বা ওয়াটারমার্ক নেই।',
    name: 'বাংলায় অটো ক্যাপশন',
    ogTitle: 'বাংলায় অটো ক্যাপশন, ফ্রি ও প্রাইভেট',
    ogImage: 'bengali-bn.png',
    ogAlt: 'বাংলা অটো ক্যাপশন: ভার্টিক্যাল ভিডিওতে বাংলা ক্যাপশন',
    updated: '2026-12-04',
  },
  {
    id: 'hindi',
    path: 'auto-captions-hindi-hinglish/',
    locale: 'en',
    group: 'hindi',
    kind: 'guide',
    title: 'Auto Captions in Hindi & Hinglish, Free | ChhobiCut',
    description:
      'Free Hindi auto captions in Devanagari for Reels, Shorts and YouTube, made in your browser. What works for Hinglish today, SRT export, no upload, no watermark.',
    name: 'Auto captions in Hindi / Hinglish',
    ogTitle: 'Hindi and Hinglish auto captions, free',
    ogImage: 'hindi.png',
    ogAlt: 'Hindi auto captions: हिंदी कैप्शन rendered in a vertical video',
    updated: '2026-12-04',
  },
  {
    id: 'hindi-hi',
    path: 'hi/auto-captions-hindi-hinglish/',
    locale: 'hi',
    group: 'hindi',
    kind: 'guide',
    title: 'हिंदी में ऑटो कैप्शन, मुफ़्त और बिना वॉटरमार्क | ChhobiCut',
    description:
      'Reels, Shorts और YouTube के लिए देवनागरी में मुफ़्त हिंदी ऑटो कैप्शन, सीधे ब्राउज़र में। Hinglish के लिए आज क्या चलता है, SRT एक्सपोर्ट, न अपलोड, न वॉटरमार्क।',
    name: 'हिंदी में ऑटो कैप्शन',
    ogTitle: 'हिंदी और Hinglish ऑटो कैप्शन, मुफ़्त',
    ogImage: 'hindi-hi.png',
    ogAlt: 'हिंदी ऑटो कैप्शन: वर्टिकल वीडियो में हिंदी कैप्शन',
    updated: '2026-12-04',
  },
  {
    id: 'srt',
    path: 'srt-vtt-subtitle-generator/',
    locale: 'en',
    group: 'srt',
    kind: 'guide',
    title: 'Free SRT & VTT Subtitle Generator (Video to SRT) | ChhobiCut',
    description:
      'Turn a video into SRT, VTT or ASS subtitles for free. Whisper transcribes in your browser with word timings; edit the text, then download. No upload, no sign-up.',
    name: 'Free SRT / VTT subtitle generator',
    ogTitle: 'Free SRT and VTT subtitle generator',
    ogImage: 'srt.png',
    ogAlt: 'Video to SRT, VTT and ASS subtitles, made in the browser',
    updated: '2026-12-04',
  },
  {
    id: 'no-watermark',
    path: 'add-captions-to-video-free-no-watermark/',
    locale: 'en',
    group: 'no-watermark',
    kind: 'guide',
    title: 'Add Captions to Video Online Free, No Watermark | ChhobiCut',
    description:
      'Add captions to any video online for free, with no watermark and no sign-up. Auto captions with Whisper, 37 animated styles and an MP4 export made on your device.',
    name: 'Add captions to video, no watermark',
    ogTitle: 'Add captions to a video for free, with no watermark',
    ogImage: 'no-watermark.png',
    ogAlt: 'Add captions to video online free: MP4 export with no watermark',
    updated: '2026-12-04',
  },
]

export const GUIDE_IDS = ROUTES.filter((r) => r.kind === 'guide' && r.locale === 'en').map((r) => r.id)

export function routeById(id: string): SeoRoute {
  const r = ROUTES.find((x) => x.id === id)
  if (!r) throw new Error(`unknown route ${id}`)
  return r
}

/** Translations of a route, itself included, in en/bn/hi order. */
export function alternatesOf(route: SeoRoute): SeoRoute[] {
  return ROUTES.filter((r) => r.group === route.group)
}

/** Href of a route below `base` (the Vite base, e.g. '/ChhobiCut/'). */
export function hrefOf(route: SeoRoute, base: string): string {
  return `${base.endsWith('/') ? base : `${base}/`}${route.path}`
}

/** Absolute canonical URL of a route on the production site. */
export function canonicalOf(route: SeoRoute): string {
  return `${SITE_URL}${route.path}`
}

/**
 * The route for a pathname, or null when it is not one of ours (the app then shows the landing).
 * Accepts the path with or without the trailing slash or a trailing index.html.
 */
export function matchRoute(pathname: string, base: string): SeoRoute | null {
  const b = base.endsWith('/') ? base : `${base}/`
  let p = pathname
  if (p.startsWith(b)) p = p.slice(b.length)
  else if (`${p}/` === b) p = ''
  else return null
  p = p.replace(/index\.html$/, '')
  if (p && !p.endsWith('/')) p += '/'
  return ROUTES.find((r) => r.path === p) ?? null
}
