import type { Guide } from './types'

export const bengali: Guide = {
  id: 'bengali',
  kicker: 'Bengali captions',
  h1: 'Auto captions in Bengali, free and private',
  lede: 'Generate Bengali (Bangla) captions from speech, style them word by word and export a video or an SRT file. Whisper runs inside your browser, so your video is never uploaded and nothing is watermarked.',
  intro: [
    'Most caption apps treat Bengali as an afterthought: broken conjuncts in the burned-in text, or Bengali locked behind a paid plan. ChhobiCut shapes Bengali with the Noto Sans Bengali font in both the preview and the export, so যুক্তাক্ষর and matras look right, and every feature is free.',
    'The whole interface is also available in Bengali. Switch it from the language menu at the top of the home page.',
  ],
  stepsTitle: 'How to add Bengali captions to a video',
  steps: [
    { title: 'Open your video', body: 'Drop an MP4, MOV or WebM file. It stays on your device.' },
    { title: 'Choose Bengali and a model', body: 'Set the language to Bengali (auto-detect also works for clear speech). For Bengali, the small model is noticeably more accurate than tiny or base if your device can run it.' },
    { title: 'Fix words inline', body: 'Click any word to correct spelling or names. Find and replace helps with words the model repeatedly gets wrong.' },
    { title: 'Style and cut', body: 'Pick one of 37 animated styles. Silence and filler cutting understands Bengali fillers such as মানে and আসলে as well as English ones.' },
    { title: 'Export', body: 'Download an MP4 with Bengali captions burned in, or an SRT, VTT or ASS file in UTF-8 for YouTube, Facebook or another editor.' },
  ],
  sections: [
    {
      title: 'How accurate is Bengali speech recognition?',
      paras: [
        'Whisper understands Bengali, but its accuracy is lower than for English, especially with background music, fast speech or strong regional accents. Expect to correct some words. The small model, clean audio and a single speaker give the best results, and the noise-removal tool in the Audio panel can help with a noisy room.',
      ],
    },
    {
      title: 'Banglish and English subtitles',
      paras: [
        'Captions come out in Bengali script. If you also want English subtitles, the AI panel can translate the captions on your device and show both lines together. Roman-script Banglish captions (Bengali written in English letters) are being built and are not available yet.',
      ],
    },
    {
      title: 'Privacy',
      paras: ['The speech model is downloaded once and then runs offline. Your recording is never sent to a server, which matters for interviews, classes and family videos.'],
    },
  ],
  faqTitle: 'Bengali captions: questions',
  faq: [
    { q: 'Is Bengali captioning free?', a: 'Yes. Every feature in ChhobiCut is free, with no watermark, no sign-up and no limit on the number of videos.' },
    { q: 'Will Bengali letters break in the exported video?', a: 'No. Captions are drawn with Noto Sans Bengali, which shapes conjuncts and vowel signs correctly in the preview and the MP4.' },
    { q: 'Can I get an SRT file in Bengali?', a: 'Yes. Export SRT, VTT or ASS from the Export dialog. The files are UTF-8, which YouTube and most editors read correctly.' },
    { q: 'Which model should I use for Bengali?', a: 'Use small on a laptop or desktop with a recent browser. On a phone, base is a reasonable trade-off between speed and accuracy.' },
  ],
  related: ['hindi', 'srt', 'no-watermark'],
}

export const bengaliBn: Guide = {
  id: 'bengali-bn',
  kicker: 'বাংলা ক্যাপশন',
  h1: 'বাংলায় অটো ক্যাপশন, ফ্রি ও প্রাইভেট',
  lede: 'কথা থেকে বাংলা ক্যাপশন তৈরি করুন, শব্দে শব্দে স্টাইল দিন, তারপর ভিডিও বা SRT ফাইল এক্সপোর্ট করুন। Whisper চলে আপনার ব্রাউজারের ভেতরেই, তাই ভিডিও কোথাও আপলোড হয় না, ওয়াটারমার্কও বসে না।',
  intro: [
    'অনেক ক্যাপশন অ্যাপে বাংলা অবহেলিত: এক্সপোর্ট করা ভিডিওতে যুক্তাক্ষর ভেঙে যায়, অথবা বাংলা শুধু পেইড প্ল্যানে মেলে। ChhobiCut প্রিভিউ আর এক্সপোর্ট দুই জায়গাতেই Noto Sans Bengali ফন্ট দিয়ে বাংলা লেখে, তাই যুক্তাক্ষর আর কার-চিহ্ন ঠিকঠাক দেখায়, আর প্রতিটি ফিচার বিনামূল্যে।',
    'পুরো ইন্টারফেসও বাংলায় পাওয়া যায়। হোম পেজের ওপরের ভাষা মেনু থেকে বদলে নিন।',
  ],
  stepsTitle: 'ভিডিওতে বাংলা ক্যাপশন যোগ করার নিয়ম',
  steps: [
    { title: 'ভিডিও খুলুন', body: 'একটি MP4, MOV বা WebM ফাইল ড্রপ করুন। ফাইলটি আপনার ডিভাইসেই থাকে।' },
    { title: 'বাংলা ও মডেল বেছে নিন', body: 'ভাষা হিসেবে Bengali বেছে নিন (স্পষ্ট কথায় অটো-ডিটেক্টও কাজ করে)। আপনার ডিভাইস চালাতে পারলে বাংলার জন্য small মডেল tiny বা base-এর চেয়ে স্পষ্টভাবে বেশি নির্ভুল।' },
    { title: 'শব্দ ঠিক করুন', body: 'যেকোনো শব্দে ক্লিক করে বানান বা নাম ঠিক করুন। মডেল বারবার ভুল করলে Find and replace কাজে আসে।' },
    { title: 'স্টাইল দিন ও কাটুন', body: '৩৭টি অ্যানিমেটেড স্টাইলের যেকোনো একটি বেছে নিন। নীরবতা ও ফিলার কাটার সময় মানে, আসলে-র মতো বাংলা ফিলারও চেনা যায়, ইংরেজিগুলোও।' },
    { title: 'এক্সপোর্ট করুন', body: 'বাংলা ক্যাপশনসহ MP4 ডাউনলোড করুন, অথবা YouTube, Facebook বা অন্য এডিটরের জন্য UTF-8 SRT, VTT বা ASS ফাইল নিন।' },
  ],
  sections: [
    {
      title: 'বাংলা কথা চেনায় কতটা নির্ভুল?',
      paras: [
        'Whisper বাংলা বোঝে, তবে ইংরেজির তুলনায় নির্ভুলতা কম, বিশেষ করে পেছনে গান থাকলে, দ্রুত কথায় বা জোরালো আঞ্চলিক টানে। কিছু শব্দ ঠিক করতে হবে ধরে রাখুন। small মডেল, পরিষ্কার অডিও আর একজন বক্তা হলে ফল সবচেয়ে ভালো; আওয়াজভরা ঘরের জন্য Audio প্যানেলের নয়েজ রিমুভাল সাহায্য করে।',
      ],
    },
    {
      title: 'Banglish ও ইংরেজি সাবটাইটেল',
      paras: [
        'ক্যাপশন আসে বাংলা হরফে। ইংরেজি সাবটাইটেলও চাইলে AI প্যানেল আপনার ডিভাইসেই ক্যাপশন অনুবাদ করে দুই লাইন একসঙ্গে দেখাতে পারে। রোমান হরফে Banglish ক্যাপশন (ইংরেজি অক্ষরে লেখা বাংলা) তৈরি হচ্ছে, এখনও পাওয়া যায় না।',
      ],
    },
    {
      title: 'প্রাইভেসি',
      paras: ['স্পিচ মডেল একবার ডাউনলোড হয়ে তারপর অফলাইনে চলে। আপনার রেকর্ডিং কখনও কোনো সার্ভারে যায় না, যা ইন্টারভিউ, ক্লাস বা পারিবারিক ভিডিওর জন্য জরুরি।'],
    },
  ],
  faqTitle: 'বাংলা ক্যাপশন: প্রশ্ন ও উত্তর',
  faq: [
    { q: 'বাংলা ক্যাপশন কি সত্যিই ফ্রি?', a: 'হ্যাঁ। ChhobiCut-এর প্রতিটি ফিচার ফ্রি: ওয়াটারমার্ক নেই, সাইন-আপ নেই, ভিডিওর সংখ্যারও কোনো সীমা নেই।' },
    { q: 'এক্সপোর্ট করা ভিডিওতে কি বাংলা অক্ষর ভেঙে যাবে?', a: 'না। ক্যাপশন আঁকা হয় Noto Sans Bengali দিয়ে, যা প্রিভিউ ও MP4 দুই জায়গাতেই যুক্তাক্ষর আর কার-চিহ্ন ঠিকভাবে সাজায়।' },
    { q: 'বাংলায় SRT ফাইল পাওয়া যাবে?', a: 'হ্যাঁ। Export ডায়ালগ থেকে SRT, VTT বা ASS এক্সপোর্ট করুন। ফাইলগুলো UTF-8, যা YouTube ও বেশিরভাগ এডিটর ঠিকঠাক পড়ে।' },
    { q: 'বাংলার জন্য কোন মডেল ভালো?', a: 'নতুন ব্রাউজারসহ ল্যাপটপ বা ডেস্কটপে small ব্যবহার করুন। ফোনে base গতি আর নির্ভুলতার মধ্যে ভালো ভারসাম্য দেয়।' },
  ],
  related: ['hindi', 'srt', 'no-watermark'],
}

export const hindi: Guide = {
  id: 'hindi',
  kicker: 'Hindi captions',
  h1: 'Auto captions in Hindi and Hinglish, free',
  lede: 'Make Hindi captions for Reels, Shorts and YouTube from your own speech, styled word by word and exported without a watermark. Everything runs in your browser; your video is never uploaded.',
  intro: [
    'ChhobiCut transcribes Hindi with Whisper on your device and draws Devanagari with Noto Sans Devanagari, so matras and half letters render correctly in the exported video. The interface is available in Hindi too.',
  ],
  stepsTitle: 'How to add Hindi captions to a video',
  steps: [
    { title: 'Open your video', body: 'Drop an MP4, MOV or WebM file. Nothing is uploaded.' },
    { title: 'Choose Hindi', body: 'Set the language to Hindi for Devanagari captions. The small model gives the best accuracy on a laptop; base is a good choice on phones.' },
    { title: 'Correct and clean up', body: 'Fix any word inline. Filler cutting knows Hindi and Hinglish fillers such as मतलब, matlab, toh and “kya bolte hain”, alongside English ones.' },
    { title: 'Style', body: 'Choose one of 37 animated styles, highlight key words, add emoji and auto-zoom.' },
    { title: 'Export', body: 'Download a 9:16 MP4 with captions burned in, or SRT, VTT and ASS subtitle files.' },
  ],
  sections: [
    {
      title: 'What about Hinglish?',
      paras: [
        'Hinglish speech, Hindi mixed with English, is transcribed today, but with Hindi selected the captions are mostly written in Devanagari, and English words may come out in either script. That suits Hindi-first videos.',
        'If your audience reads Hinglish in Roman letters (“kya scene hai”), you can fix lines by hand today; a dedicated Roman-script Hinglish mode is being built and is not available yet.',
      ],
    },
    {
      title: 'Hindi captions with English subtitles',
      paras: [
        'The AI panel can translate the captions on your device and show Hindi and English as two lines, useful when your audience is split. The translation model is downloaded the first time you use it.',
      ],
    },
    {
      title: 'Accuracy, honestly',
      paras: [
        'Whisper handles clear Hindi speech well, but music beds, crowd noise and very fast delivery cause mistakes. Use the small model, remove background noise in the Audio panel, and check names and numbers before exporting.',
      ],
    },
  ],
  faqTitle: 'Hindi captions: questions',
  faq: [
    { q: 'Is Hindi captioning free?', a: 'Yes, with no watermark, no sign-up and no limit on videos. The app is open source under the MIT licence.' },
    { q: 'Can I get Hinglish captions in English letters?', a: 'Not automatically yet. Captions come out mostly in Devanagari; you can edit them by hand, and a Roman-script Hinglish mode is in development.' },
    { q: 'Will Devanagari render correctly in the video?', a: 'Yes. Captions use Noto Sans Devanagari in both the preview and the exported MP4.' },
    { q: 'Can I upload the subtitles to YouTube?', a: 'Yes. Export an SRT or VTT file and add it in YouTube Studio under Subtitles.' },
  ],
  related: ['bengali', 'srt', 'captions-ai'],
}

export const hindiHi: Guide = {
  id: 'hindi-hi',
  kicker: 'हिंदी कैप्शन',
  h1: 'हिंदी और Hinglish में ऑटो कैप्शन, मुफ़्त',
  lede: 'अपनी आवाज़ से Reels, Shorts और YouTube के लिए हिंदी कैप्शन बनाइए, शब्द-दर-शब्द स्टाइल के साथ, बिना वॉटरमार्क के एक्सपोर्ट कीजिए। सब कुछ आपके ब्राउज़र में चलता है; वीडियो कभी अपलोड नहीं होता।',
  intro: [
    'ChhobiCut आपके डिवाइस पर Whisper से हिंदी ट्रांसक्राइब करता है और देवनागरी को Noto Sans Devanagari फ़ॉन्ट से लिखता है, ताकि एक्सपोर्ट किए गए वीडियो में मात्राएँ और आधे अक्षर सही दिखें। इंटरफ़ेस भी हिंदी में उपलब्ध है।',
  ],
  stepsTitle: 'वीडियो में हिंदी कैप्शन कैसे जोड़ें',
  steps: [
    { title: 'वीडियो खोलें', body: 'MP4, MOV या WebM फ़ाइल ड्रॉप करें। कुछ भी अपलोड नहीं होता।' },
    { title: 'हिंदी चुनें', body: 'देवनागरी कैप्शन के लिए भाषा Hindi चुनें। लैपटॉप पर small मॉडल सबसे सटीक है; फ़ोन पर base अच्छा विकल्प है।' },
    { title: 'सुधारें और साफ़ करें', body: 'कोई भी शब्द वहीं ठीक करें। फ़िलर कटिंग मतलब, matlab, toh और “kya bolte hain” जैसे हिंदी और Hinglish फ़िलर पहचानती है, अंग्रेज़ी वाले भी।' },
    { title: 'स्टाइल दें', body: '37 एनिमेटेड स्टाइल में से एक चुनें, अहम शब्द हाइलाइट करें, इमोजी और ऑटो-ज़ूम जोड़ें।' },
    { title: 'एक्सपोर्ट करें', body: 'कैप्शन वाला 9:16 MP4 डाउनलोड करें, या SRT, VTT और ASS सबटाइटल फ़ाइलें लें।' },
  ],
  sections: [
    {
      title: 'Hinglish का क्या?',
      paras: [
        'Hinglish, यानी अंग्रेज़ी मिली हिंदी, आज भी ट्रांसक्राइब होती है, लेकिन Hindi चुनने पर कैप्शन ज़्यादातर देवनागरी में आते हैं और अंग्रेज़ी शब्द किसी भी लिपि में आ सकते हैं। हिंदी-प्रधान वीडियो के लिए यह ठीक है।',
        'अगर आपके दर्शक रोमन अक्षरों में Hinglish पढ़ते हैं (“kya scene hai”), तो आज आप लाइनें हाथ से सुधार सकते हैं; रोमन-लिपि Hinglish मोड बन रहा है और अभी उपलब्ध नहीं है।',
      ],
    },
    {
      title: 'हिंदी कैप्शन के साथ अंग्रेज़ी सबटाइटल',
      paras: [
        'AI पैनल आपके डिवाइस पर कैप्शन का अनुवाद करके हिंदी और अंग्रेज़ी को दो लाइनों में दिखा सकता है, जब दर्शक दोनों भाषाओं के हों। अनुवाद मॉडल पहली बार इस्तेमाल पर एक बार डाउनलोड होता है।',
      ],
    },
    {
      title: 'सटीकता, ईमानदारी से',
      paras: [
        'Whisper साफ़ हिंदी अच्छी तरह समझता है, पर बैकग्राउंड म्यूज़िक, भीड़ का शोर और बहुत तेज़ बोलने से गलतियाँ होती हैं। small मॉडल इस्तेमाल करें, Audio पैनल में शोर हटाएँ, और एक्सपोर्ट से पहले नाम और नंबर जाँच लें।',
      ],
    },
  ],
  faqTitle: 'हिंदी कैप्शन: सवाल-जवाब',
  faq: [
    { q: 'क्या हिंदी कैप्शन मुफ़्त हैं?', a: 'हाँ, न वॉटरमार्क, न साइन-अप, न वीडियो की कोई सीमा। ऐप MIT लाइसेंस के तहत ओपन सोर्स है।' },
    { q: 'क्या अंग्रेज़ी अक्षरों में Hinglish कैप्शन मिल सकते हैं?', a: 'अभी अपने-आप नहीं। कैप्शन ज़्यादातर देवनागरी में आते हैं; आप उन्हें हाथ से बदल सकते हैं, और रोमन-लिपि Hinglish मोड पर काम चल रहा है।' },
    { q: 'क्या वीडियो में देवनागरी सही दिखेगी?', a: 'हाँ। प्रीव्यू और एक्सपोर्ट किए गए MP4, दोनों में कैप्शन Noto Sans Devanagari से बनते हैं।' },
    { q: 'क्या सबटाइटल YouTube पर डाल सकते हैं?', a: 'हाँ। SRT या VTT फ़ाइल एक्सपोर्ट करें और YouTube Studio में Subtitles के तहत जोड़ें।' },
  ],
  related: ['bengali', 'srt', 'captions-ai'],
}
