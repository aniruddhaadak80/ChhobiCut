import type { Guide } from './types'

export const srt: Guide = {
  id: 'srt',
  kicker: 'Subtitle files',
  h1: 'Free SRT and VTT subtitle generator',
  lede: 'Turn a video into SRT, VTT or ASS subtitles with accurate timings. Whisper transcribes on your own device, you correct the text, and the subtitle file downloads instantly. No upload, no sign-up.',
  intro: [
    'Subtitle files make videos searchable and accessible, and every major platform accepts them: YouTube and Vimeo take SRT or VTT, Facebook and LinkedIn take SRT, and editors such as Premiere Pro, DaVinci Resolve and Aegisub read SRT or ASS.',
  ],
  stepsTitle: 'How to make an SRT file from a video',
  steps: [
    { title: 'Open the video', body: 'Drop an MP4, MOV or WebM file.' },
    { title: 'Transcribe', body: 'Choose a Whisper model and the spoken language (99 are supported) or let it auto-detect. Every word gets its own start and end time.' },
    { title: 'Edit the text', body: 'Fix words inline, use find and replace for names, and set how many words appear per line. The subtitle cues follow the same lines you see in the preview.' },
    { title: 'Download', body: 'Open Export and choose SRT, VTT, ASS or JSON. You can also burn the captions into an MP4 in the same dialog.' },
  ],
  sections: [
    {
      title: 'Which format should I pick?',
      paras: ['All four come from the same transcript, so you can download more than one.'],
      bullets: [
        'SRT: the most widely accepted format. Use it for YouTube, Facebook, LinkedIn and most editors.',
        'VTT (WebVTT): the web standard for HTML5 video. ChhobiCut includes per-word timestamps, which some players use for karaoke-style highlighting.',
        'ASS: styled subtitles with karaoke timing, coloured to match your caption style, for Aegisub, VLC, mpv or ffmpeg.',
        'JSON: every word with its timing, for developers and other tools.',
      ],
    },
    {
      title: 'Convert or restyle subtitles you already have',
      paras: [
        'With your video open, import an existing SRT or VTT file instead of transcribing. You can then fix the timing and text, export it again as SRT, VTT or ASS, or burn it into the video with any of the 37 animated styles.',
      ],
    },
    {
      title: 'From the command line',
      paras: [
        'Developers can do the same from a terminal with the ChhobiCut CLI, for example transcribe with --format srt. It is not on npm yet, so run it from a clone of the GitHub repository; the documentation lives in docs/CLI.md.',
      ],
    },
  ],
  faqTitle: 'Subtitle generator: questions',
  faq: [
    { q: 'Is the SRT generator free?', a: 'Yes, with no limits, no account and no watermark. The app is open source under the MIT licence.' },
    { q: 'Is my video uploaded to make the subtitles?', a: 'No. Transcription runs in your browser with WebGPU or WebAssembly. Only the speech model is downloaded, once.' },
    { q: 'Can I make subtitles in Hindi or Bengali?', a: 'Yes. Whisper supports 99 languages including Hindi and Bengali, and the files are saved as UTF-8 so every script displays correctly.' },
    { q: 'Can I convert VTT to SRT?', a: 'Yes. Open the video, import the VTT file and export it as SRT. The text and timings carry over.' },
  ],
  related: ['no-watermark', 'bengali', 'hindi'],
}

export const noWatermark: Guide = {
  id: 'no-watermark',
  kicker: 'No watermark',
  h1: 'Add captions to a video online, free, with no watermark',
  lede: 'Auto-generate captions, style them and download an MP4 with nothing added that you did not put there. ChhobiCut runs in your browser: no sign-up, no upload, no watermark and no export limit.',
  intro: [
    'Many “free” caption tools put their logo on your video or cap free exports at 720p. ChhobiCut has no paid tier to upsell, so the free version is the whole product: exports go up to 1080p at 60 fps without a watermark.',
  ],
  stepsTitle: 'How to add captions to a video for free',
  steps: [
    { title: 'Drop your video', body: 'MP4, MOV and WebM all work. The file is opened in your browser, not uploaded.' },
    { title: 'Generate captions automatically', body: 'Whisper listens and writes every word with its timing. The first run downloads the speech model once.' },
    { title: 'Edit and style', body: 'Correct words, pick one of 37 animated styles, adjust the font, colours and position, and drag the captions where you want them.' },
    { title: 'Trim and reframe', body: 'Cut silences and filler words in one click, and reframe to 9:16 for TikTok, Reels and Shorts, 1:1 for feeds or 16:9 for YouTube.' },
    { title: 'Export without a watermark', body: 'Download an MP4 at 720p or 1080p and 24, 30 or 60 fps, a GIF, or a transparent caption overlay for another editor.' },
  ],
  sections: [
    {
      title: 'Why is there no watermark?',
      paras: [
        'Watermarks exist to push you to a paid plan. ChhobiCut has none: it is an open-source project under the MIT licence, and because your own device does the processing there is no server bill to recover.',
      ],
    },
    {
      title: 'What you need',
      paras: [
        'A recent browser. Chrome or Edge on a desktop are fastest because they use WebGPU for transcription and WebCodecs for export. Firefox and Safari work too, using WebAssembly where needed, which is slower. Phones work for short clips.',
      ],
    },
    {
      title: 'Captions people can turn off',
      paras: [
        'Burned-in captions are always visible, which suits short-form video. For YouTube and other players, you can also download SRT or VTT files so viewers can switch captions on and off and search engines can read them.',
      ],
    },
  ],
  faqTitle: 'Free captions with no watermark: questions',
  faq: [
    { q: 'Is there really no watermark on the free version?', a: 'There is only one version, and it never adds a watermark, logo or end card.' },
    { q: 'Do I need to create an account?', a: 'No. Open the page and drop a video. Projects are saved in your browser’s storage on your device.' },
    { q: 'Is there a limit on video length or exports?', a: 'There is no export limit. Very long videos are limited by your device’s memory, so desktops handle longer files than phones.' },
    { q: 'Can I use the captioned videos commercially?', a: 'Yes. Your exports are yours, with no attribution required.' },
  ],
  related: ['srt', 'submagic', 'opusclip'],
}
