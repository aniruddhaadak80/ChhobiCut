/**
 * Common profanity, matched against normalised words (lower-case, punctuation stripped).
 * `STEMS` match a word that starts with the stem (fuck → fucking, fucker); `EXACT` only match
 * the whole word, for short or ambiguous entries. Hindi and Bengali are listed in both their
 * own script and the usual romanisation. Deliberately conservative: words with a common clean
 * meaning (e.g. "bal", "kutta", "ass" inside "class") are left out or exact-only.
 */
export const STEMS: Record<'en' | 'hi' | 'bn', readonly string[]> = {
  en: ['fuck', 'motherfuck', 'shit', 'bullshit', 'bitch', 'cunt', 'asshole', 'dickhead', 'bastard', 'wanker', 'twat', 'pussy', 'whore', 'slut', 'faggot', 'douchebag', 'jackass', 'goddamn'],
  hi: [
    'chutiy', 'chutiya', 'madarchod', 'maderchod', 'bhenchod', 'behenchod', 'bhanchod', 'bhosdi', 'bhosad', 'lund', 'lauda', 'gaand', 'gandu', 'randi', 'harami', 'chod',
    'चूतिय', 'चुतिय', 'मादरचोद', 'भेनचोद', 'बहनचोद', 'भोसड़', 'भोसडी', 'लौड़', 'लंड', 'गांडू', 'गांड', 'रंडी', 'हरामी', 'चोद',
  ],
  bn: [
    'bokachoda', 'bokachod', 'khanki', 'banchod', 'bainchod', 'chudir', 'choda', 'gudmarani', 'shuorer',
    'বোকাচোদা', 'বোকাচোদ', 'খানকি', 'বাঞ্চোত', 'বানচোদ', 'চুদির', 'চোদা', 'শুয়োরের', 'মাগি',
  ],
}

export const EXACT: Record<'en' | 'hi' | 'bn', readonly string[]> = {
  en: ['ass', 'arse', 'dick', 'cock', 'damn', 'piss', 'crap', 'fck', 'fk', 'wtf', 'stfu', 'mf', 'bs', 'tits', 'prick', 'nigger', 'niggers', 'nigga', 'niggas'],
  hi: ['bc', 'mc', 'bsdk', 'saala', 'kamina', 'kutiya', 'साला', 'कमीना', 'कुतिया'],
  bn: ['magi', 'shala', 'chudi', 'গুদ', 'চুদি', 'haramjada', 'হারামজাদা', 'শালা'],
}
