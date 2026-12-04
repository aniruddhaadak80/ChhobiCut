import type { Guide } from './types'

/**
 * Competitor alternative pages. Every price below was read from the vendor's public pricing page
 * on 2026-12-04 (USD); update `checked` and the figures together.
 */
const CHECKED = '2026-12-04'

const PRIVACY_STEP = {
  title: 'Nothing is uploaded',
  body: 'The video is read, transcribed, edited and exported inside your browser tab. The only downloads are the app and the Whisper speech model, fetched once and cached.',
}

export const submagic: Guide = {
  id: 'submagic',
  kicker: 'Submagic alternative',
  h1: 'A free Submagic alternative that runs in your browser',
  lede: 'ChhobiCut does the core Submagic job, animated word-by-word captions with silences cut and a vertical export, without credits, a subscription or an upload. It is open source under the MIT licence.',
  intro: [
    'Submagic is a polished cloud editor and its Starter plan is cheap. The catch for many creators is the meter: Starter allows 15 captioned videos a month of up to 2 minutes each, and the free option is a trial. If you mostly need captions that pop, plus tight pacing, you can do that here for $0 and keep your footage on your own device.',
    'ChhobiCut uses Whisper, the same family of speech models most caption tools are built on, running on your GPU through WebGPU (or WebAssembly when WebGPU is missing).',
  ],
  stepsTitle: 'How to caption a video like Submagic, for free',
  steps: [
    { title: 'Open your video', body: 'Drop an MP4, MOV or WebM file on this page or on the home page. There is no account to create.' },
    { title: 'Generate captions', body: 'Pick a Whisper model (tiny, base or small) and a language, or leave language on auto-detect. Captions arrive word by word with timings.' },
    { title: 'Pick a style', body: 'Choose from 37 animated styles such as karaoke, highlighter, neon and bold pop. Change fonts, colours, size and position, or emphasise single words.' },
    { title: 'Cut the dead air', body: 'Remove silences and filler words in one click, and clear bad takes from the text view. Every cut stays reviewable on the timeline.' },
    { title: 'Export', body: 'Reframe to 9:16, 1:1 or 16:9 and export an MP4 at up to 1080p and 60 fps with the captions burned in, or download SRT, VTT or ASS subtitles.' },
  ],
  comparison: {
    title: 'Submagic vs ChhobiCut at a glance',
    lede: 'Submagic figures are from its public pricing page. ChhobiCut has no plans: everything below is included.',
    them: 'Submagic',
    rows: [
      { label: 'Price', them: 'Starter $12/mo billed yearly ($144/yr) or $19 month to month; Pro $23/mo yearly or $39 monthly', us: '$0, no plans' },
      { label: 'Free option', them: 'Free trial', us: 'Everything, permanently' },
      { label: 'Captioned videos per month', them: '15 on Starter, 40 on Pro', us: 'No limit' },
      { label: 'Length per video', them: '2 min on Starter, 5 min on Pro, 30 min on Business', us: 'No fixed cap; limited by your device’s memory' },
      { label: 'Export quality', them: '1080p 30 fps on Starter, 2K on Pro, 4K 60 fps on Business', us: 'Up to 1080p at 24, 30 or 60 fps' },
      { label: 'Remove silences and bad takes', them: 'Pro plan and up', us: 'Included' },
      { label: 'Where your video goes', them: 'Uploaded to Submagic’s cloud', us: 'Stays on your device' },
      { label: 'Account required', them: 'Yes', us: 'No' },
      { label: 'Open source', them: 'No', us: 'Yes, MIT' },
    ],
    sources: [{ label: 'submagic.co/pricing', url: 'https://www.submagic.co/pricing' }],
    checked: CHECKED,
  },
  sections: [
    {
      title: 'Where Submagic is still the better pick',
      paras: ['We would rather you choose the right tool than the free one. Submagic is worth paying for if you need:'],
      bullets: [
        'Stock B-roll and music from Storyblocks, AI eye-contact correction or its Iris AI editor.',
        'Publishing and analytics for social accounts, team workspaces or an API.',
        '4K exports, or speed that does not depend on your own computer: its servers do the work.',
      ],
    },
    {
      title: 'What you give up by staying local',
      paras: [
        'Speed depends on your hardware. A recent laptop with Chrome or Edge transcribes a short clip in seconds; an older phone on the WebAssembly fallback is much slower, so keep clips short there.',
        'The first run downloads the speech model once (from about 45 MB for tiny up to a few hundred MB for small). After that it loads from the browser cache and works offline.',
      ],
    },
    { title: 'Privacy', paras: [PRIVACY_STEP.body] },
  ],
  faqTitle: 'Submagic alternative: questions',
  faq: [
    { q: 'Is ChhobiCut really free, with no watermark?', a: 'Yes. There is no paid tier, no credit system and no watermark on exports. The app runs on your own device, so there is no server bill to pass on.' },
    { q: 'Are the captions as accurate as Submagic?', a: 'Both rely on Whisper-class speech recognition, so accuracy is in the same range. Use the base or small model for accents and noisy audio, and fix any word inline before you export.' },
    { q: 'Can I import captions I already made in Submagic?', a: 'Yes. Export an SRT or VTT file from Submagic and import it in ChhobiCut to restyle it and burn it into a new export.' },
    { q: 'Does it work on a phone?', a: 'Yes, in Chrome on Android and Safari on iPhone. Pick the tiny or base model and keep clips to a few minutes, because everything runs in the phone’s memory.' },
  ],
  related: ['opusclip', 'captions-ai', 'no-watermark'],
}

export const opusclip: Guide = {
  id: 'opusclip',
  kicker: 'OpusClip alternative',
  h1: 'A free OpusClip alternative with on-device AI clips',
  lede: 'Turn a long talk or podcast into short, captioned vertical clips without credits or a watermark. ChhobiCut scores the best moments, captions them and exports 9:16 videos, all inside your browser.',
  intro: [
    'OpusClip’s free plan gives you 60 credits a month, watermarks the clips, has no editing and keeps exports for 3 days. Paid plans start at $15 a month. If what you need is “find the good bits, caption them, export vertical”, ChhobiCut does that on your own machine for free.',
  ],
  stepsTitle: 'How to turn a long video into clips for free',
  steps: [
    { title: 'Open the full recording', body: 'Drop the long video (MP4, MOV or WebM). Longer recordings need more memory; a desktop browser handles much longer files than a phone.' },
    { title: 'Transcribe it', body: 'Whisper writes a word-by-word transcript on your device. You can fix words inline at any time.' },
    { title: 'Run AI Clips', body: 'In the AI panel, AI Clips scores 15 to 60 second moments on hook, complete thought, keywords, vocal energy and pace. Each gets a virality score with a breakdown, a hook title and hashtags.' },
    { title: 'Reframe and style', body: 'Face tracking keeps the speaker centred in 9:16, 1:1 or 16:9, with optional auto-zoom. Pick one of 37 caption styles.' },
    { title: 'Batch export', body: 'Export the top clips as MP4s with no watermark, or download their subtitles as SRT, VTT or ASS.' },
  ],
  comparison: {
    title: 'OpusClip vs ChhobiCut at a glance',
    lede: 'OpusClip figures are from its public pricing page.',
    them: 'OpusClip',
    rows: [
      { label: 'Price', them: 'Starter $15/mo (monthly only); Pro $29/mo, or $14.50/mo billed yearly', us: '$0, no plans' },
      { label: 'Free plan', them: '60 credits a month, watermark, no editing, exports expire after 3 days', us: 'Everything, no watermark, no expiry' },
      { label: 'AI clip finding', them: 'ClipAnything with virality score, in the cloud', us: 'AI Clips with virality score, hook titles and hashtags, on your device' },
      { label: 'Aspect ratios', them: '9:16 on Free and Starter; 9:16, 1:1, 16:9 on Pro', us: '9:16, 1:1 and 16:9' },
      { label: 'Filler and silence removal', them: 'Starter and up', us: 'Included' },
      { label: 'Import from YouTube or Zoom links', them: 'Yes', us: 'No, local files only' },
      { label: 'Where your video goes', them: 'Uploaded to OpusClip’s cloud', us: 'Stays on your device' },
      { label: 'Open source', them: 'No', us: 'Yes, MIT' },
    ],
    sources: [{ label: 'opus.pro/pricing', url: 'https://www.opus.pro/pricing' }],
    checked: CHECKED,
  },
  sections: [
    {
      title: 'Where OpusClip is still the better pick',
      paras: ['OpusClip is a strong product. Pay for it if you need:'],
      bullets: [
        'Importing straight from YouTube, Zoom, Google Drive and other links instead of a local file.',
        'Multi-hour videos processed on servers, so your laptop’s memory never matters.',
        'A social scheduler, auto-posting, team workspaces, Premiere Pro or DaVinci Resolve XML export, or AI dubbing.',
      ],
    },
    {
      title: 'How the clip scoring works here',
      paras: [
        'AI Clips reads the transcript and audio on your device. It favours moments that open with a hook, finish their thought, carry strong keywords, and have lively energy and pacing, and it shows why each clip scored the way it did, so you can disagree with it.',
      ],
    },
    { title: 'Privacy', paras: [PRIVACY_STEP.body] },
  ],
  faqTitle: 'OpusClip alternative: questions',
  faq: [
    { q: 'Is there a limit on how many clips I can make?', a: 'No. There are no credits. The only limit is your device: long recordings need more memory, so desktop browsers handle longer videos than phones.' },
    { q: 'Do the clips have a watermark?', a: 'No. Nothing is added to your video that you did not put there.' },
    { q: 'Can I paste a YouTube link?', a: 'Not yet. ChhobiCut works on files you have. It never downloads videos from other platforms.' },
    { q: 'How good are the hook titles?', a: 'They come from a small on-device model, so treat them as drafts. A larger on-device model for better titles is planned.' },
  ],
  related: ['submagic', 'captions-ai', 'srt'],
}

export const captionsAi: Guide = {
  id: 'captions-ai',
  kicker: 'Captions.ai alternative',
  h1: 'A free Captions.ai alternative for animated captions',
  lede: 'If you use Captions mainly for its captions, ChhobiCut gives you 37 animated caption styles, 99 speech languages and an MP4 export for free, in any modern browser, with nothing uploaded.',
  intro: [
    'Captions has grown into a generative video studio: AI avatars, a digital twin, lip-synced translation and AI B-roll. Its paid Max plan is $29.99 a month on iOS, and the free plan includes one caption template. If you only need great-looking captions on your own footage, that is a lot to pay for.',
  ],
  stepsTitle: 'How to add Captions-style animated captions for free',
  steps: [
    { title: 'Open your clip', body: 'Drop a video recorded on your phone or camera. It never leaves the browser tab.' },
    { title: 'Transcribe', body: 'Whisper recognises 99 languages and finds each word’s timing. Choose the language or let it detect it.' },
    { title: 'Style the captions', body: 'Browse 37 animated styles, save favourites, upload your own font and set up a brand kit so every video looks the same.' },
    { title: 'Polish', body: 'Add emoji and keyword highlights, auto-zoom on emphasis, sound effects, a progress bar or a title card.' },
    { title: 'Export', body: 'Download an MP4 with the captions burned in, a GIF, a transparent caption overlay to use in another editor, or subtitle files.' },
  ],
  comparison: {
    title: 'Captions.ai vs ChhobiCut at a glance',
    lede: 'Captions figures are from its public pricing page, which lists iOS prices.',
    them: 'Captions.ai',
    rows: [
      { label: 'Price', them: 'Max $29.99/mo; Frontier from $69.99/mo (iOS prices)', us: '$0, no plans' },
      { label: 'Free plan', them: '1 caption template, no AI credits', us: 'All 37 caption styles and every feature' },
      { label: 'Caption languages', them: '100+', us: '99 (Whisper), plus on-device translation' },
      { label: 'AI avatars, twins and lip-sync dubbing', them: 'Yes, on paid plans', us: 'No' },
      { label: 'Where your video goes', them: 'Processed in Captions’ cloud', us: 'Stays on your device' },
      { label: 'Platforms', them: 'Mobile app and web app', us: 'Any modern browser; installable as an app' },
      { label: 'Open source', them: 'No', us: 'Yes, MIT' },
    ],
    sources: [{ label: 'captions.ai/pricing', url: 'https://www.captions.ai/pricing' }],
    checked: CHECKED,
  },
  sections: [
    {
      title: 'Where Captions.ai is still the better pick',
      paras: ['Choose Captions if your videos depend on generative AI:'],
      bullets: [
        'AI avatars, a digital twin of yourself or AI-generated actors.',
        'Translating your voice with lip-sync, or generating B-roll, music and voiceovers.',
        'A teleprompter and a mobile-first editing app.',
      ],
    },
    {
      title: 'Captions that look the same everywhere',
      paras: [
        'ChhobiCut renders captions with the same engine in the preview and in the export, so what you see is what you download. Bengali and Devanagari text is shaped with Noto fonts, so conjuncts and matras render correctly.',
      ],
    },
    { title: 'Privacy', paras: [PRIVACY_STEP.body] },
  ],
  faqTitle: 'Captions.ai alternative: questions',
  faq: [
    { q: 'Does ChhobiCut have an iPhone app?', a: 'It is a web app you can install: in Safari tap Share, then Add to Home Screen. It then opens full screen and works offline after the first use.' },
    { q: 'Can I translate my captions?', a: 'Yes. The AI panel translates captions on your device and can show the original and the translation as two lines. The translation model downloads once the first time you use it.' },
    { q: 'Can I use my own font?', a: 'Yes. Upload a font file and it is used in both the preview and the export.' },
    { q: 'Is it free for commercial videos?', a: 'Yes. What you export is yours, with no watermark and no attribution required.' },
  ],
  related: ['submagic', 'no-watermark', 'hindi'],
}
