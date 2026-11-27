export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export const TRANSLATION_LANGUAGES = [
  "English",
  "Arabic",
  "Hindi",
  "Urdu",
  "Bengali",
  "Tamil",
  "Malayalam",
  "Telugu",
  "Kannada",
  "Marathi",
  "Gujarati",
  "Punjabi",
  "Spanish",
  "French",
  "German",
  "Portuguese",
  "Japanese",
  "Korean",
  "Chinese",
];

export const DOCUMENT_LANGUAGES = [
  { value: "auto", label: "Auto detect" },
  { value: "Arabic", label: "Arabic" },
  { value: "English", label: "English" },
  { value: "Urdu", label: "Urdu" },
  { value: "Mixed", label: "Mixed / bilingual" },
];

export const OCR_LANGUAGES = [
  { value: "ara+eng", label: "Arabic + English (recommended)" },
  { value: "ara", label: "Arabic" },
  { value: "eng", label: "English" },
  { value: "urd+ara+eng", label: "Urdu + Arabic + English" },
  { value: "urd", label: "Urdu" },
  { value: "hin", label: "Hindi" },
  { value: "eng+hin", label: "English + Hindi" },
  { value: "ben", label: "Bengali" },
  { value: "tam", label: "Tamil" },
  { value: "mal", label: "Malayalam" },
  { value: "tel", label: "Telugu" },
  { value: "kan", label: "Kannada" },
  { value: "mar", label: "Marathi" },
  { value: "guj", label: "Gujarati" },
  { value: "pan", label: "Punjabi" },
  { value: "spa", label: "Spanish" },
  { value: "fra", label: "French" },
  { value: "deu", label: "German" },
  { value: "por", label: "Portuguese" },
];

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u;
const ARABIC_CHAR_RE = /[\u0621-\u063A\u0641-\u064A\u066E-\u06D3\u06FA-\u06FC]/gu;
const LATIN_CHAR_RE = /[A-Za-z]/g;
const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;
const TATWEEL_RE = /\u0640/gu;

export function isArabicText(value) {
  return ARABIC_SCRIPT_RE.test(String(value || ""));
}

export function detectTextLanguage(value) {
  const text = String(value || "");
  const arabicCount = (text.match(ARABIC_CHAR_RE) || []).length;
  const latinCount = (text.match(LATIN_CHAR_RE) || []).length;
  if (arabicCount > 0 && arabicCount >= latinCount) return "Arabic";
  if (latinCount > 0) return "English";
  return "Unknown";
}

export function getTextDirection(value, preference = "auto") {
  if (preference === "rtl" || preference === "ltr") return preference;
  return isArabicText(value) ? "rtl" : "ltr";
}

export function normalizeArabicForSearch(value, { ignoreDiacritics = true, normalizeLetters = true } = {}) {
  let text = String(value || "").normalize("NFKC").replace(TATWEEL_RE, "");
  if (ignoreDiacritics) text = text.replace(ARABIC_DIACRITICS_RE, "");
  if (normalizeLetters) {
    text = text
      .replace(/[أإآٱ]/g, "ا")
      .replace(/[ؤ]/g, "و")
      .replace(/[ئ]/g, "ي")
      .replace(/[ى]/g, "ي");
  }
  return text;
}

export function cleanWord(value) {
  return String(value || "")
    .normalize("NFC")
    .trim()
    .replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}'’\-]+$/gu, "")
    .replace(/[’]/g, "'");
}

export function normalizeWord(value, options = {}) {
  const clean = cleanWord(value).normalize("NFKC");
  if (!clean) return "";
  if (isArabicText(clean)) return normalizeArabicForSearch(clean, options).toLocaleLowerCase("ar");
  return clean.toLocaleLowerCase("en");
}

const IRREGULAR_VERBS = {
  be: { base: "be", past: "was/were", pastParticiple: "been", presentParticiple: "being", thirdPerson: "is" },
  begin: { base: "begin", past: "began", pastParticiple: "begun", presentParticiple: "beginning", thirdPerson: "begins" },
  bring: { base: "bring", past: "brought", pastParticiple: "brought", presentParticiple: "bringing", thirdPerson: "brings" },
  build: { base: "build", past: "built", pastParticiple: "built", presentParticiple: "building", thirdPerson: "builds" },
  buy: { base: "buy", past: "bought", pastParticiple: "bought", presentParticiple: "buying", thirdPerson: "buys" },
  come: { base: "come", past: "came", pastParticiple: "come", presentParticiple: "coming", thirdPerson: "comes" },
  do: { base: "do", past: "did", pastParticiple: "done", presentParticiple: "doing", thirdPerson: "does" },
  drink: { base: "drink", past: "drank", pastParticiple: "drunk", presentParticiple: "drinking", thirdPerson: "drinks" },
  eat: { base: "eat", past: "ate", pastParticiple: "eaten", presentParticiple: "eating", thirdPerson: "eats" },
  feel: { base: "feel", past: "felt", pastParticiple: "felt", presentParticiple: "feeling", thirdPerson: "feels" },
  find: { base: "find", past: "found", pastParticiple: "found", presentParticiple: "finding", thirdPerson: "finds" },
  get: { base: "get", past: "got", pastParticiple: "got/gotten", presentParticiple: "getting", thirdPerson: "gets" },
  give: { base: "give", past: "gave", pastParticiple: "given", presentParticiple: "giving", thirdPerson: "gives" },
  go: { base: "go", past: "went", pastParticiple: "gone", presentParticiple: "going", thirdPerson: "goes" },
  grow: { base: "grow", past: "grew", pastParticiple: "grown", presentParticiple: "growing", thirdPerson: "grows" },
  have: { base: "have", past: "had", pastParticiple: "had", presentParticiple: "having", thirdPerson: "has" },
  hear: { base: "hear", past: "heard", pastParticiple: "heard", presentParticiple: "hearing", thirdPerson: "hears" },
  know: { base: "know", past: "knew", pastParticiple: "known", presentParticiple: "knowing", thirdPerson: "knows" },
  lead: { base: "lead", past: "led", pastParticiple: "led", presentParticiple: "leading", thirdPerson: "leads" },
  learn: { base: "learn", past: "learned/learnt", pastParticiple: "learned/learnt", presentParticiple: "learning", thirdPerson: "learns" },
  leave: { base: "leave", past: "left", pastParticiple: "left", presentParticiple: "leaving", thirdPerson: "leaves" },
  make: { base: "make", past: "made", pastParticiple: "made", presentParticiple: "making", thirdPerson: "makes" },
  read: { base: "read", past: "read", pastParticiple: "read", presentParticiple: "reading", thirdPerson: "reads" },
  run: { base: "run", past: "ran", pastParticiple: "run", presentParticiple: "running", thirdPerson: "runs" },
  say: { base: "say", past: "said", pastParticiple: "said", presentParticiple: "saying", thirdPerson: "says" },
  see: { base: "see", past: "saw", pastParticiple: "seen", presentParticiple: "seeing", thirdPerson: "sees" },
  sit: { base: "sit", past: "sat", pastParticiple: "sat", presentParticiple: "sitting", thirdPerson: "sits" },
  speak: { base: "speak", past: "spoke", pastParticiple: "spoken", presentParticiple: "speaking", thirdPerson: "speaks" },
  take: { base: "take", past: "took", pastParticiple: "taken", presentParticiple: "taking", thirdPerson: "takes" },
  teach: { base: "teach", past: "taught", pastParticiple: "taught", presentParticiple: "teaching", thirdPerson: "teaches" },
  think: { base: "think", past: "thought", pastParticiple: "thought", presentParticiple: "thinking", thirdPerson: "thinks" },
  write: { base: "write", past: "wrote", pastParticiple: "written", presentParticiple: "writing", thirdPerson: "writes" },
};

const entries = [
  {
    word: "quiet",
    partOfSpeech: "adjective",
    pronunciation: "/ˈkwaɪət/",
    meaning: "Making little or no noise; calm and peaceful.",
    translations: { Hindi: "शांत", Urdu: "پُرسکون", Spanish: "tranquilo", French: "calme" },
    examples: ["The library was quiet in the morning."],
  },
  {
    word: "garden",
    partOfSpeech: "noun",
    pronunciation: "/ˈɡɑːrdən/",
    meaning: "A piece of land where flowers, vegetables, or other plants are grown.",
    translations: { Hindi: "बगीचा", Urdu: "باغ", Spanish: "jardín", French: "jardin" },
    examples: ["They sat together in the garden."],
  },
  {
    word: "library",
    partOfSpeech: "noun",
    pronunciation: "/ˈlaɪbreri/",
    meaning: "A place where books and other resources are kept for reading or borrowing.",
    translations: { Hindi: "पुस्तकालय", Urdu: "کتب خانہ", Spanish: "biblioteca", French: "bibliothèque" },
    examples: ["She borrowed a book from the library."],
  },
  {
    word: "peaceful",
    partOfSpeech: "adjective",
    pronunciation: "/ˈpiːsfəl/",
    meaning: "Calm, quiet, and free from disturbance.",
    translations: { Hindi: "शांतिपूर्ण", Urdu: "پُرامن", Spanish: "pacífico", French: "paisible" },
    examples: ["The garden felt peaceful after the rain."],
  },
  {
    word: "inspired",
    lemma: "inspire",
    partOfSpeech: "adjective",
    pronunciation: "/ɪnˈspaɪərd/",
    meaning: "Feeling strongly motivated, creative, or full of new ideas.",
    translations: { Hindi: "प्रेरित; उत्साहित", Urdu: "متاثر؛ حوصلہ افزا", Spanish: "inspirado", French: "inspiré" },
    examples: ["She felt inspired by the beautiful garden.", "The story inspired him to write."],
    verbForms: { base: "inspire", past: "inspired", pastParticiple: "inspired", presentParticiple: "inspiring", thirdPerson: "inspires" },
  },
  {
    word: "inspire",
    partOfSpeech: "verb",
    pronunciation: "/ɪnˈspaɪər/",
    meaning: "To make someone feel motivated to do something creative or worthwhile.",
    translations: { Hindi: "प्रेरित करना", Urdu: "حوصلہ دینا", Spanish: "inspirar", French: "inspirer" },
    examples: ["Good teachers inspire their students."],
  },
  {
    word: "prepare",
    partOfSpeech: "verb",
    pronunciation: "/prɪˈper/",
    meaning: "To make yourself or something ready for a future activity or purpose.",
    translations: { Hindi: "तैयार करना", Urdu: "تیار کرنا", Spanish: "preparar", French: "préparer" },
    examples: ["She prepared carefully for the exam."],
  },
  {
    word: "preparing",
    lemma: "prepare",
    partOfSpeech: "verb",
    pronunciation: "/prɪˈperɪŋ/",
    meaning: "Getting ready for something.",
    translations: { Hindi: "तैयारी करना", Urdu: "تیاری کرنا", Spanish: "preparando", French: "préparant" },
    examples: ["She was preparing for an important exam."],
    verbForms: { base: "prepare", past: "prepared", pastParticiple: "prepared", presentParticiple: "preparing", thirdPerson: "prepares" },
  },
  {
    word: "focus",
    partOfSpeech: "verb",
    pronunciation: "/ˈfoʊkəs/",
    meaning: "To direct your full attention toward a particular task or subject.",
    translations: { Hindi: "ध्यान केंद्रित करना", Urdu: "توجہ مرکوز کرنا", Spanish: "concentrarse", French: "se concentrer" },
    examples: ["A quiet room helped her focus."],
  },
  {
    word: "notice",
    partOfSpeech: "verb",
    pronunciation: "/ˈnoʊtɪs/",
    meaning: "To become aware of something by seeing, hearing, or feeling it.",
    translations: { Hindi: "ध्यान देना; देखना", Urdu: "غور کرنا", Spanish: "notar", French: "remarquer" },
    examples: ["She noticed a sign beside the tree."],
  },
  {
    word: "noticed",
    lemma: "notice",
    partOfSpeech: "verb",
    pronunciation: "/ˈnoʊtɪst/",
    meaning: "Became aware of something.",
    translations: { Hindi: "ध्यान दिया", Urdu: "غور کیا", Spanish: "notó", French: "a remarqué" },
    examples: ["She noticed a small sign."],
    verbForms: { base: "notice", past: "noticed", pastParticiple: "noticed", presentParticiple: "noticing", thirdPerson: "notices" },
  },
  {
    word: "return",
    partOfSpeech: "verb",
    pronunciation: "/rɪˈtɜːrn/",
    meaning: "To go or come back to a place or person.",
    translations: { Hindi: "लौटना", Urdu: "واپس آنا", Spanish: "volver", French: "retourner" },
    examples: ["She returned to the garden the next day."],
  },
  {
    word: "returned",
    lemma: "return",
    partOfSpeech: "verb",
    pronunciation: "/rɪˈtɜːrnd/",
    meaning: "Went or came back to a place.",
    translations: { Hindi: "वापस लौटी", Urdu: "واپس آئی", Spanish: "regresó", French: "est retourné" },
    examples: ["She returned to the garden every evening."],
    verbForms: { base: "return", past: "returned", pastParticiple: "returned", presentParticiple: "returning", thirdPerson: "returns" },
  },
  {
    word: "journey",
    partOfSpeech: "noun",
    pronunciation: "/ˈdʒɜːrni/",
    meaning: "An act of travelling from one place to another, or a process of personal change.",
    translations: { Hindi: "यात्रा", Urdu: "سفر", Spanish: "viaje", French: "voyage" },
    examples: ["Learning a language is a long journey."],
  },
  {
    word: "challenge",
    partOfSpeech: "noun",
    pronunciation: "/ˈtʃælɪndʒ/",
    meaning: "A difficult task or situation that tests a person's ability.",
    translations: { Hindi: "चुनौती", Urdu: "چیلنج", Spanish: "desafío", French: "défi" },
    examples: ["The exam was a difficult challenge."],
  },
  {
    word: "opportunity",
    partOfSpeech: "noun",
    pronunciation: "/ˌɑːpərˈtuːnəti/",
    meaning: "A suitable chance to do something useful or desirable.",
    translations: { Hindi: "अवसर", Urdu: "موقع", Spanish: "oportunidad", French: "occasion" },
    examples: ["The course gave her an opportunity to learn."],
  },
  {
    word: "learn",
    partOfSpeech: "verb",
    pronunciation: "/lɜːrn/",
    meaning: "To gain knowledge or skill through study, experience, or teaching.",
    translations: { Hindi: "सीखना", Urdu: "سیکھنا", Spanish: "aprender", French: "apprendre" },
    examples: ["Children learn by asking questions."],
  },
  {
    word: "grow",
    partOfSpeech: "verb",
    pronunciation: "/ɡroʊ/",
    meaning: "To become larger, older, stronger, or more developed.",
    translations: { Hindi: "बढ़ना", Urdu: "بڑھنا", Spanish: "crecer", French: "grandir" },
    examples: ["Plants grow toward the light."],
  },
  {
    word: "read",
    partOfSpeech: "verb",
    pronunciation: "/riːd/",
    meaning: "To look at and understand written or printed words.",
    translations: { Hindi: "पढ़ना", Urdu: "پڑھنا", Spanish: "leer", French: "lire" },
    examples: ["He likes to read in the evening."],
  },
  {
    word: "think",
    partOfSpeech: "verb",
    pronunciation: "/θɪŋk/",
    meaning: "To use the mind to consider, understand, or decide something.",
    translations: { Hindi: "सोचना", Urdu: "سوچنا", Spanish: "pensar", French: "penser" },
    examples: ["Take a moment to think before answering."],
  },
  {
    word: "rest",
    partOfSpeech: "verb",
    pronunciation: "/rest/",
    meaning: "To relax, sleep, or stop working in order to recover energy.",
    translations: { Hindi: "आराम करना", Urdu: "آرام کرنا", Spanish: "descansar", French: "se reposer" },
    examples: ["They stopped under a tree to rest."],
  },
  {
    word: "mind",
    partOfSpeech: "noun",
    pronunciation: "/maɪnd/",
    meaning: "The part of a person that thinks, understands, remembers, and feels.",
    translations: { Hindi: "मन; मस्तिष्क", Urdu: "ذہن", Spanish: "mente", French: "esprit" },
    examples: ["A quiet mind can think more clearly."],
  },
  {
    word: "clear",
    partOfSpeech: "adjective",
    pronunciation: "/klɪr/",
    meaning: "Easy to understand, see, or hear; not confusing.",
    translations: { Hindi: "स्पष्ट", Urdu: "واضح", Spanish: "claro", French: "clair" },
    examples: ["Her explanation was clear."],
  },
  {
    word: "path",
    partOfSpeech: "noun",
    pronunciation: "/pæθ/",
    meaning: "A track made for walking, or a course of action toward a goal.",
    translations: { Hindi: "रास्ता; पथ", Urdu: "راستہ", Spanish: "camino", French: "chemin" },
    examples: ["The path led through the trees."],
  },
  {
    word: "different",
    partOfSpeech: "adjective",
    pronunciation: "/ˈdɪfrənt/",
    meaning: "Not the same as another person or thing.",
    translations: { Hindi: "अलग", Urdu: "مختلف", Spanish: "diferente", French: "différent" },
    examples: ["The garden looked different in the evening."],
  },
  {
    word: "important",
    partOfSpeech: "adjective",
    pronunciation: "/ɪmˈpɔːrtənt/",
    meaning: "Having great value, influence, or effect.",
    translations: { Hindi: "महत्वपूर्ण", Urdu: "اہم", Spanish: "importante", French: "important" },
    examples: ["She was preparing for an important exam."],
  },
  {
    word: "exam",
    partOfSpeech: "noun",
    pronunciation: "/ɪɡˈzæm/",
    meaning: "A formal test of a person's knowledge or ability in a subject.",
    translations: { Hindi: "परीक्षा", Urdu: "امتحان", Spanish: "examen", French: "examen" },
    examples: ["The final exam is next week."],
  },

  {
    word: "كتاب",
    vocalizedForm: "كِتَابٌ",
    lemma: "كتاب",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم",
    pronunciation: "kitāb",
    meaning: "A written or printed work made of pages; a book.",
    translations: { English: "book", Hindi: "किताब", Urdu: "کتاب", Arabic: "مُؤَلَّفٌ مَكْتُوبٌ أَوْ مَطْبُوعٌ" },
    examples: ["أَقْرَأُ كِتَابًا جَدِيدًا كُلَّ أُسْبُوعٍ."],
    synonyms: ["مؤلَّف", "مجلَّد"],
    lookupForms: ["الكتاب", "كِتاب", "كِتَابٌ"],
    arabicMorphology: {
      root: "ك-ت-ب",
      pattern: "فِعَال",
      singular: "كِتَاب",
      dual: "كِتَابَانِ",
      plural: "كُتُب",
      gender: "مذكّر",
      definite: "الْكِتَاب",
    },
  },
  {
    word: "يكتب",
    vocalizedForm: "يَكْتُبُ",
    lemma: "كَتَبَ",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "verb",
    grammarLabel: "فعل مضارع",
    pronunciation: "yaktubu",
    meaning: "Third-person masculine singular present form of كَتَبَ: he writes or is writing.",
    translations: { English: "he writes", Hindi: "वह लिखता है", Urdu: "وہ لکھتا ہے", Arabic: "هُوَ يَكْتُبُ" },
    examples: ["يَكْتُبُ الطَّالِبُ الْكَلِمَاتِ الْجَدِيدَةَ فِي دَفْتَرِهِ."],
    synonyms: ["يدوّن", "يسجّل"],
    lookupForms: ["يَكْتُبُ", "يكتبُ"],
    arabicMorphology: {
      root: "ك-ت-ب",
      pattern: "يَفْعُلُ",
      tense: "المضارع",
      person: "الغائب",
      gender: "مذكّر",
      number: "مفرد",
      past: "كَتَبَ",
      present: "يَكْتُبُ",
      imperative: "اُكْتُبْ",
      verbalNoun: "كِتَابَة",
      activeParticiple: "كَاتِب",
      passiveParticiple: "مَكْتُوب",
    },
  },
  {
    word: "كتب",
    vocalizedForm: "كَتَبَ",
    lemma: "كَتَبَ",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "verb",
    grammarLabel: "فعل ماضٍ",
    pronunciation: "kataba",
    meaning: "Third-person masculine singular past form: he wrote.",
    translations: { English: "he wrote", Hindi: "उसने लिखा", Urdu: "اس نے لکھا", Arabic: "هُوَ كَتَبَ" },
    examples: ["كَتَبَ الطَّالِبُ جُمْلَةً قَصِيرَةً."],
    synonyms: ["دوّن", "سجّل"],
    lookupForms: ["كَتَبَ"],
    arabicMorphology: {
      root: "ك-ت-ب",
      pattern: "فَعَلَ",
      tense: "الماضي",
      person: "الغائب",
      gender: "مذكّر",
      number: "مفرد",
      past: "كَتَبَ",
      present: "يَكْتُبُ",
      imperative: "اُكْتُبْ",
      verbalNoun: "كِتَابَة",
      activeParticiple: "كَاتِب",
      passiveParticiple: "مَكْتُوب",
    },
  },
  {
    word: "شبل",
    vocalizedForm: "شِبْلٌ",
    lemma: "شِبْل",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم",
    pronunciation: "shibl",
    meaning: "A young lion; a lion cub.",
    translations: { English: "lion cub", Hindi: "शेर का बच्चा", Urdu: "شیر کا بچہ", Arabic: "صَغِيرُ الْأَسَدِ" },
    examples: ["يَلْعَبُ شِبْلُ الْأَسَدِ قُرْبَ أُمِّهِ."],
    synonyms: ["صغير الأسد"],
    lookupForms: ["شِبْل", "شِبْلٌ", "الشبل", "الشِّبْل"],
    arabicMorphology: {
      root: "ش-ب-ل",
      pattern: "فِعْل",
      singular: "شِبْل",
      dual: "شِبْلَانِ",
      plural: "أَشْبَال",
      gender: "مذكّر",
      definite: "الشِّبْل",
    },
  },
  {
    word: "دودة",
    vocalizedForm: "دُودَةٌ",
    lemma: "دُودَة",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم مؤنث",
    pronunciation: "dūda",
    meaning: "A small soft-bodied invertebrate animal; a worm.",
    translations: { English: "worm", Hindi: "कीड़ा", Urdu: "کیڑا", Arabic: "حَيَوَانٌ صَغِيرٌ رَخْوُ الْجِسْمِ" },
    examples: ["تَزْحَفُ الدُّودَةُ عَلَى التُّرَابِ بَعْدَ الْمَطَرِ."],
    synonyms: ["يَرَقَة"],
    lookupForms: ["دُودَة", "دُودَةٌ", "الدودة", "الدُّودَة"],
    arabicMorphology: {
      root: "د-و-د",
      pattern: "فُعْلَة",
      singular: "دُودَة",
      dual: "دُودَتَانِ",
      plural: "دِيدَان",
      gender: "مؤنث",
      definite: "الدُّودَة",
    },
  },
  {
    word: "قراءة",
    vocalizedForm: "قِرَاءَةٌ",
    lemma: "قراءة",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "مصدر",
    pronunciation: "qirāʾa",
    meaning: "The act or skill of reading.",
    translations: { English: "reading", Hindi: "पढ़ना", Urdu: "پڑھنا", Arabic: "فِعْلُ قِرَاءَةِ النَّصِّ" },
    examples: ["الْقِرَاءَةُ تُسَاعِدُنَا عَلَى تَعَلُّمِ كَلِمَاتٍ جَدِيدَةٍ."],
    synonyms: ["مطالعة"],
    lookupForms: ["القراءة", "قِرَاءَة"],
    arabicMorphology: { root: "ق-ر-أ", pattern: "فِعَالَة", singular: "قِرَاءَة", gender: "مؤنث", definite: "الْقِرَاءَة" },
  },
  {
    word: "حديقة",
    vocalizedForm: "حَدِيقَةٌ",
    lemma: "حديقة",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم",
    pronunciation: "ḥadīqa",
    meaning: "A piece of land where flowers, trees, or other plants are grown; a garden.",
    translations: { English: "garden", Hindi: "बगीचा", Urdu: "باغ", Arabic: "مَكَانٌ تُزْرَعُ فِيهِ النَّبَاتَاتُ" },
    examples: ["جَلَسْنَا فِي الْحَدِيقَةِ بَعْدَ الْمَطَرِ."],
    synonyms: ["بستان", "روضة"],
    lookupForms: ["الحديقة", "حَدِيقَة"],
    arabicMorphology: { root: "ح-د-ق", pattern: "فَعِيلَة", singular: "حَدِيقَة", dual: "حَدِيقَتَانِ", plural: "حَدَائِق", gender: "مؤنث", definite: "الْحَدِيقَة" },
  },
  {
    word: "هادئ",
    vocalizedForm: "هَادِئٌ",
    lemma: "هادئ",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "adjective",
    grammarLabel: "صفة",
    pronunciation: "hādiʾ",
    meaning: "Calm, quiet, and free from noise or disturbance.",
    translations: { English: "quiet; calm", Hindi: "शांत", Urdu: "پُرسکون", Arabic: "سَاكِنٌ وَقَلِيلُ الضَّوْضَاءِ" },
    examples: ["الْمَكَانُ هَادِئٌ وَمُنَاسِبٌ لِلْقِرَاءَةِ."],
    synonyms: ["ساكن", "مطمئن"],
    lookupForms: ["هادئة", "الهادئ", "هَادِئ"],
    arabicMorphology: { root: "ه-د-أ", pattern: "فَاعِل", masculine: "هَادِئ", feminine: "هَادِئَة", plural: "هَادِئُونَ / هَادِئَات" },
  },
  {
    word: "طالب",
    vocalizedForm: "طَالِبٌ",
    lemma: "طالب",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم فاعل",
    pronunciation: "ṭālib",
    meaning: "A person who studies at a school, college, or university; a student.",
    translations: { English: "student", Hindi: "छात्र", Urdu: "طالب علم", Arabic: "شَخْصٌ يَدْرُسُ" },
    examples: ["الطَّالِبُ يَقْرَأُ النَّصَّ بِعِنَايَةٍ."],
    synonyms: ["متعلّم", "دارس"],
    lookupForms: ["الطالب", "طَالِب"],
    arabicMorphology: { root: "ط-ل-ب", pattern: "فَاعِل", singular: "طَالِب", dual: "طَالِبَانِ", plural: "طُلَّاب", gender: "مذكّر", feminine: "طَالِبَة", definite: "الطَّالِب" },
  },
  {
    word: "لغة",
    vocalizedForm: "لُغَةٌ",
    lemma: "لغة",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "noun",
    grammarLabel: "اسم",
    pronunciation: "lugha",
    meaning: "A system of words and grammar used by a community to communicate.",
    translations: { English: "language", Hindi: "भाषा", Urdu: "زبان", Arabic: "نِظَامٌ لِلتَّوَاصُلِ" },
    examples: ["أَتَعَلَّمُ اللُّغَةَ الْعَرَبِيَّةَ كُلَّ يَوْمٍ."],
    synonyms: ["لسان"],
    lookupForms: ["اللغة", "لُغَة"],
    arabicMorphology: { root: "ل-غ-و", singular: "لُغَة", dual: "لُغَتَانِ", plural: "لُغَات", gender: "مؤنث", definite: "اللُّغَة" },
  },
  {
    word: "يتعلم",
    vocalizedForm: "يَتَعَلَّمُ",
    lemma: "تَعَلَّمَ",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "verb",
    grammarLabel: "فعل مضارع - مزيد",
    pronunciation: "yataʿallamu",
    meaning: "He learns or is learning.",
    translations: { English: "he learns", Hindi: "वह सीखता है", Urdu: "وہ سیکھتا ہے", Arabic: "هُوَ يَتَعَلَّمُ" },
    examples: ["يَتَعَلَّمُ الطَّالِبُ كَلِمَاتٍ جَدِيدَةً مِنَ الْكِتَابِ."],
    synonyms: ["يدرس", "يكتسب"],
    lookupForms: ["يَتَعَلَّمُ"],
    arabicMorphology: {
      root: "ع-ل-م",
      pattern: "تَفَعَّلَ / يَتَفَعَّلُ",
      form: "Form V",
      tense: "المضارع",
      person: "الغائب",
      gender: "مذكّر",
      number: "مفرد",
      past: "تَعَلَّمَ",
      present: "يَتَعَلَّمُ",
      imperative: "تَعَلَّمْ",
      verbalNoun: "تَعَلُّم",
      activeParticiple: "مُتَعَلِّم",
    },
  },
  {
    word: "جديد",
    vocalizedForm: "جَدِيدٌ",
    lemma: "جديد",
    language: "Arabic",
    direction: "rtl",
    partOfSpeech: "adjective",
    grammarLabel: "صفة",
    pronunciation: "jadīd",
    meaning: "Not existing before; recently made, discovered, or learned; new.",
    translations: { English: "new", Hindi: "नया", Urdu: "نیا", Arabic: "حَدِيثٌ أَوْ غَيْرُ قَدِيمٍ" },
    examples: ["حَفِظْتُ كَلِمَةً جَدِيدَةً الْيَوْمَ."],
    synonyms: ["حديث", "مستجد"],
    lookupForms: ["جديدة", "الجديد", "جَدِيد"],
    arabicMorphology: { root: "ج-د-د", pattern: "فَعِيل", masculine: "جَدِيد", feminine: "جَدِيدَة", plural: "جُدُد" },
  },
];

const LOCAL_ENTRIES = new Map();
for (const entry of entries) {
  const lookupValues = [entry.word, entry.vocalizedForm, ...(entry.lookupForms || [])].filter(Boolean);
  for (const lookupValue of lookupValues) LOCAL_ENTRIES.set(normalizeWord(lookupValue), entry);
}

const ALIASES = new Map([
  ["gardens", "garden"],
  ["libraries", "library"],
  ["flowers", "flower"],
  ["journeys", "journey"],
  ["challenges", "challenge"],
  ["opportunities", "opportunity"],
  ["learned", "learn"],
  ["learnt", "learn"],
  ["learning", "learn"],
  ["grows", "grow"],
  ["grew", "grow"],
  ["grown", "grow"],
  ["reads", "read"],
  ["reading", "read"],
  ["thinks", "think"],
  ["thinking", "think"],
  ["rested", "rest"],
  ["resting", "rest"],
  ["prepares", "prepare"],
  ["prepared", "prepare"],
  ["focuses", "focus"],
  ["focused", "focus"],
  ["focusing", "focus"],
  ["notices", "notice"],
  ["noticing", "notice"],
  ["returns", "return"],
  ["returning", "return"],
  ["inspiring", "inspire"],
  ["inspires", "inspire"],

  ["الكتاب", "كتاب"],
  ["كِتَاب", "كتاب"],
  ["كِتَابٌ", "كتاب"],
  ["يَكْتُبُ", "يكتب"],
  ["كَتَبَ", "كتب"],
  ["القراءة", "قراءة"],
  ["الحديقة", "حديقة"],
  ["هادئة", "هادئ"],
  ["الطالب", "طالب"],
  ["اللغة", "لغة"],
  ["يَتَعَلَّمُ", "يتعلم"],
  ["جديدة", "جديد"],
].map(([from, to]) => [normalizeWord(from), normalizeWord(to)]));

function titleCase(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function normalizePartOfSpeech(value) {
  const raw = String(value || "unknown").trim().toLowerCase();
  if (/فعل|verb/.test(raw)) return "verb";
  if (/اسم|noun/.test(raw)) return "noun";
  if (/صفة|adjective/.test(raw)) return "adjective";
  if (/حال|ظرف|adverb/.test(raw)) return "adverb";
  if (/ضمير|pronoun/.test(raw)) return "pronoun";
  if (/حرف جر|preposition/.test(raw)) return "preposition";
  if (/حرف عطف|conjunction/.test(raw)) return "conjunction";
  return raw || "unknown";
}

function normalizeArabicMorphology(raw) {
  if (!raw || typeof raw !== "object") return null;
  const source = raw;
  const values = {
    root: String(source.root || "").trim(),
    pattern: String(source.pattern || source.wazn || "").trim(),
    form: String(source.form || source.verbForm || source.verb_form || "").trim(),
    tense: String(source.tense || source.aspect || "").trim(),
    mood: String(source.mood || "").trim(),
    person: String(source.person || "").trim(),
    gender: String(source.gender || "").trim(),
    number: String(source.number || "").trim(),
    case: String(source.case || "").trim(),
    definiteness: String(source.definiteness || "").trim(),
    past: String(source.past || "").trim(),
    present: String(source.present || "").trim(),
    imperative: String(source.imperative || "").trim(),
    verbalNoun: String(source.verbalNoun || source.verbal_noun || source.masdar || "").trim(),
    activeParticiple: String(source.activeParticiple || source.active_participle || "").trim(),
    passiveParticiple: String(source.passiveParticiple || source.passive_participle || "").trim(),
    singular: String(source.singular || "").trim(),
    dual: String(source.dual || "").trim(),
    plural: String(source.plural || "").trim(),
    masculine: String(source.masculine || "").trim(),
    feminine: String(source.feminine || "").trim(),
    definite: String(source.definite || source.definiteForm || source.definite_form || "").trim(),
  };
  return Object.values(values).some(Boolean) ? values : null;
}

export function lookupLocalEntry(word, targetLanguage = "English") {
  const normalized = normalizeWord(word);
  let key = LOCAL_ENTRIES.has(normalized) ? normalized : ALIASES.get(normalized);
  if (!key && isArabicText(word) && normalized.startsWith("ال") && normalized.length > 3) {
    const withoutArticle = normalized.slice(2);
    key = LOCAL_ENTRIES.has(withoutArticle) ? withoutArticle : ALIASES.get(withoutArticle);
  }
  if (!key) return null;

  const source = clone(LOCAL_ENTRIES.get(key));
  const translation = source.translations?.[targetLanguage]
    || (targetLanguage === "English" ? source.translations?.English : "")
    || "";
  delete source.translations;
  delete source.lookupForms;

  const result = {
    ...source,
    word: cleanWord(word) || source.word,
    lemma: source.lemma || source.word,
    translation,
    targetLanguage,
    source: isArabicText(source.word) ? "Built-in Arabic learner dictionary" : "Built-in local dictionary",
  };

  if (!result.verbForms && result.partOfSpeech === "verb" && !isArabicText(result.word)) {
    result.verbForms = deriveVerbForms(result.lemma);
  }
  return normalizeEntry(result, word, targetLanguage);
}

export function guessLemma(word) {
  const normalized = normalizeWord(word);
  if (!normalized) return "";
  if (ALIASES.has(normalized)) return ALIASES.get(normalized);
  const local = LOCAL_ENTRIES.get(normalized);
  if (local?.lemma) return cleanWord(local.lemma);
  if (isArabicText(normalized)) return cleanWord(word);
  if (IRREGULAR_VERBS[normalized]) return normalized;

  const irregularMatch = Object.entries(IRREGULAR_VERBS).find(([, forms]) =>
    Object.values(forms).some((form) => String(form).split("/").includes(normalized)),
  );
  if (irregularMatch) return irregularMatch[0];

  if (normalized.endsWith("ies") && normalized.length > 4) return `${normalized.slice(0, -3)}y`;
  if (normalized.endsWith("ing") && normalized.length > 5) {
    const base = normalized.slice(0, -3);
    if (/([b-df-hj-np-tv-z])\1$/i.test(base)) return base.slice(0, -1);
    if (LOCAL_ENTRIES.has(`${base}e`)) return `${base}e`;
    return base;
  }
  if (normalized.endsWith("ied") && normalized.length > 4) return `${normalized.slice(0, -3)}y`;
  if (normalized.endsWith("ed") && normalized.length > 4) {
    const base = normalized.slice(0, -2);
    if (/([b-df-hj-np-tv-z])\1$/i.test(base)) return base.slice(0, -1);
    if (LOCAL_ENTRIES.has(`${base}e`)) return `${base}e`;
    return base;
  }
  if (normalized.endsWith("es") && normalized.length > 4) return normalized.slice(0, -2);
  if (normalized.endsWith("s") && normalized.length > 3) return normalized.slice(0, -1);
  return normalized;
}

export function deriveVerbForms(input) {
  if (isArabicText(input)) return null;
  const base = guessLemma(input);
  if (!base) return null;
  if (IRREGULAR_VERBS[base]) return clone(IRREGULAR_VERBS[base]);

  let past;
  let presentParticiple;
  let thirdPerson;

  if (/[^aeiou]y$/i.test(base)) {
    past = `${base.slice(0, -1)}ied`;
    thirdPerson = `${base.slice(0, -1)}ies`;
  } else if (base.endsWith("e")) {
    past = `${base}d`;
    presentParticiple = `${base.slice(0, -1)}ing`;
    thirdPerson = `${base}s`;
  } else {
    const shouldDouble = /^[a-z]*[aeiou][b-df-hj-np-tv-z]$/i.test(base) && !/[wxy]$/i.test(base);
    const stem = shouldDouble ? `${base}${base.slice(-1)}` : base;
    past = `${stem}ed`;
    presentParticiple = `${stem}ing`;
    thirdPerson = /(?:s|sh|ch|x|z|o)$/i.test(base) ? `${base}es` : `${base}s`;
  }

  return {
    base,
    past,
    pastParticiple: past,
    presentParticiple: presentParticiple || `${base}ing`,
    thirdPerson,
  };
}

export function normalizeEntry(raw, fallbackWord, targetLanguage = "English") {
  const value = raw && typeof raw === "object" ? raw : {};
  const word = cleanWord(value.word || fallbackWord);
  const language = String(value.language || detectTextLanguage(word)).trim() || "Unknown";
  const isArabic = language.toLowerCase() === "arabic" || isArabicText(word);
  const partOfSpeech = normalizePartOfSpeech(value.partOfSpeech || value.part_of_speech || value.grammarLabel);
  const examples = Array.isArray(value.examples)
    ? value.examples.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 4)
    : [];
  const synonyms = Array.isArray(value.synonyms)
    ? [...new Set(value.synonyms.map((item) => cleanWord(item)).filter(Boolean))].slice(0, 8)
    : [];

  let verbForms = value.verbForms || value.verb_forms || null;
  if (verbForms && typeof verbForms === "object") {
    verbForms = {
      base: cleanWord(verbForms.base || verbForms.baseVerb || verbForms.base_verb),
      past: cleanWord(verbForms.past || verbForms.pastTense || verbForms.past_tense),
      pastParticiple: cleanWord(verbForms.pastParticiple || verbForms.past_participle),
      presentParticiple: cleanWord(verbForms.presentParticiple || verbForms.present_participle),
      thirdPerson: cleanWord(verbForms.thirdPerson || verbForms.third_person || verbForms.thirdPersonSingular),
    };
    if (!Object.values(verbForms).some(Boolean)) verbForms = null;
  }

  if (isArabic) verbForms = null;
  else if (!verbForms && partOfSpeech === "verb") verbForms = deriveVerbForms(value.lemma || word);

  const arabicMorphology = isArabic
    ? normalizeArabicMorphology(value.arabicMorphology || value.arabic_morphology || value.morphology || {
      root: value.root,
      pattern: value.pattern,
      form: value.form,
    })
    : null;

  return {
    word,
    vocalizedForm: String(value.vocalizedForm || value.vocalized_form || value.vocalized || "").trim(),
    lemma: cleanWord(value.lemma || guessLemma(word) || word),
    language: isArabic ? "Arabic" : language,
    direction: String(value.direction || (isArabic ? "rtl" : getTextDirection(word))).trim(),
    pronunciation: String(value.pronunciation || "").trim(),
    partOfSpeech,
    grammarLabel: String(value.grammarLabel || value.grammar_label || "").trim(),
    meaning: String(value.meaning || value.definition || "No definition is available yet.").trim(),
    translation: String(value.translation || "").trim(),
    targetLanguage: String(value.targetLanguage || targetLanguage).trim(),
    examples,
    synonyms,
    verbForms,
    arabicMorphology,
    root: String(value.root || arabicMorphology?.root || "").trim(),
    pattern: String(value.pattern || arabicMorphology?.pattern || "").trim(),
    source: String(value.source || "Lookup").trim(),
  };
}

export async function lookupFreeDictionary(word, targetLanguage = "English", signal) {
  const clean = cleanWord(word);
  if (!clean) throw new Error("No word was selected.");
  if (isArabicText(clean)) throw new Error("The free fallback dictionary supports English words only. Configure Gemini for full Arabic analysis.");

  const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`, {
    signal,
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(response.status === 404 ? `No dictionary entry was found for “${clean}”.` : "The online dictionary could not be reached.");
  }

  const payload = await response.json();
  const first = Array.isArray(payload) ? payload[0] : null;
  if (!first) throw new Error(`No dictionary entry was found for “${clean}”.`);

  const meanings = Array.isArray(first.meanings) ? first.meanings : [];
  const preferred = meanings.find((item) => item.partOfSpeech === "verb") || meanings[0] || {};
  const definitions = Array.isArray(preferred.definitions) ? preferred.definitions : [];
  const pronunciation = first.phonetic || first.phonetics?.find((item) => item.text)?.text || "";
  const examples = definitions.map((item) => item.example).filter(Boolean).slice(0, 3);
  const synonyms = [
    ...(Array.isArray(preferred.synonyms) ? preferred.synonyms : []),
    ...definitions.flatMap((item) => (Array.isArray(item.synonyms) ? item.synonyms : [])),
  ];

  return normalizeEntry(
    {
      word: first.word || clean,
      lemma: guessLemma(first.word || clean),
      language: "English",
      direction: "ltr",
      pronunciation,
      partOfSpeech: preferred.partOfSpeech || "unknown",
      meaning: definitions[0]?.definition || "No definition is available.",
      translation: "",
      examples,
      synonyms,
      source: "Free Dictionary API",
    },
    clean,
    targetLanguage,
  );
}

function extractGeminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) return parts.map((part) => part?.text || "").join("").trim();
  return "";
}

function parseJsonText(text) {
  const clean = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  try {
    return JSON.parse(clean);
  } catch {
    const firstBrace = clean.indexOf("{");
    const lastBrace = clean.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) return JSON.parse(clean.slice(firstBrace, lastBrace + 1));
    throw new Error("Gemini returned a response that could not be parsed.");
  }
}

export async function lookupWithGemini({
  word,
  context = "",
  targetLanguage = "English",
  sourceLanguage = "auto",
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const clean = cleanWord(word);
  if (!clean) throw new Error("No word was selected.");
  if (!apiKey) throw new Error("Enter a Gemini API key in Vocabulary settings first.");

  const detectedLanguage = detectTextLanguage(clean);
  const languageHint = detectedLanguage !== "Unknown"
    ? detectedLanguage
    : (sourceLanguage && sourceLanguage !== "auto" ? sourceLanguage : "Auto detect");
  const prompt = `You are a concise multilingual learner's dictionary with strong expertise in Modern Standard Arabic morphology. Analyze the selected word exactly as it is used in the supplied sentence context.

Selected word: ${JSON.stringify(clean)}
Detected/source language: ${languageHint}
Sentence or page context: ${JSON.stringify(String(context || "").slice(0, 1200))}
Translation language: ${targetLanguage}

Return ONLY one valid JSON object with exactly these keys:
{
  "language": "Arabic, English, or the detected language",
  "direction": "rtl or ltr",
  "word": "selected surface form",
  "vocalizedForm": "fully vocalized Arabic surface form when applicable, otherwise empty string",
  "lemma": "dictionary lemma; for Arabic include helpful vowel marks when confident",
  "root": "Arabic root separated by hyphens when applicable, otherwise empty string",
  "pattern": "Arabic wazn/pattern or derived-form label when applicable, otherwise empty string",
  "pronunciation": "IPA or a simple transliteration when useful, otherwise empty string",
  "partOfSpeech": "canonical English category such as noun, verb, adjective, adverb",
  "grammarLabel": "precise grammar label in the source language, e.g. فعل مضارع",
  "meaning": "clear contextual learner definition in simple English",
  "translation": "concise contextual translation into ${targetLanguage}",
  "examples": ["one short example in the source language", "a second short example when useful"],
  "synonyms": ["up to five contextual synonyms in the source language"],
  "verbForms": {
    "base": "English base form only",
    "past": "English past only",
    "pastParticiple": "English past participle only",
    "presentParticiple": "English present participle only",
    "thirdPerson": "English third-person singular only"
  },
  "arabicMorphology": {
    "root": "",
    "pattern": "",
    "form": "derived verb form such as Form II when applicable",
    "tense": "",
    "mood": "",
    "person": "",
    "gender": "",
    "number": "",
    "case": "",
    "definiteness": "",
    "past": "",
    "present": "",
    "imperative": "",
    "verbalNoun": "",
    "activeParticiple": "",
    "passiveParticiple": "",
    "singular": "",
    "dual": "",
    "plural": "",
    "masculine": "",
    "feminine": "",
    "definite": ""
  }
}

Rules:
- If the word is Arabic, NEVER manufacture English -ed, -ing, or -s forms. Keep all English verbForms values empty and fill arabicMorphology instead.
- For Arabic verbs, identify the contextual tense/aspect, person, gender, number, lemma, root, and useful principal forms.
- For Arabic nouns/adjectives, provide singular/dual/plural or masculine/feminine forms only when known.
- Preserve the selected Arabic surface form and do not reverse its letters.
- If the word is not Arabic, leave arabicMorphology values empty and fill English verbForms only when it is a verb.
- Do not invent uncertain morphology; use empty strings instead.`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.15,
        },
      }),
    },
  );

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Gemini request failed with status ${response.status}.`;
    throw new Error(message);
  }

  const text = extractGeminiText(payload);
  if (!text) throw new Error("Gemini returned an empty response.");
  const parsed = parseJsonText(text);
  return normalizeEntry({ ...parsed, source: `Gemini · ${model}` }, clean, targetLanguage);
}

export function createFallbackEntry(word, targetLanguage = "English") {
  const clean = cleanWord(word);
  const arabic = isArabicText(clean);
  return normalizeEntry(
    {
      word: clean,
      language: arabic ? "Arabic" : detectTextLanguage(clean),
      direction: arabic ? "rtl" : "ltr",
      lemma: guessLemma(clean),
      partOfSpeech: "unknown",
      meaning: arabic
        ? "No built-in Arabic entry was found. Add a Gemini API key for contextual meaning, root, lemma, and morphology, or save the word for later review."
        : "No offline definition was found. You can still save this word, or configure Gemini for an AI-generated explanation.",
      translation: "",
      examples: [],
      synonyms: [],
      source: arabic ? "Arabic local fallback" : "Local fallback",
    },
    clean,
    targetLanguage,
  );
}

export function getSentenceContext(text, word) {
  const cleanText = String(text || "").replace(/\s+/g, " ").trim();
  const needle = normalizeWord(word);
  if (!cleanText || !needle) return cleanText.slice(0, 320);

  const sentences = cleanText.match(/[^.!?؟؛۔]+[.!?؟؛۔]?/gu) || [cleanText];
  const match = sentences.find((sentence) => normalizeWord(sentence).includes(needle));
  return String(match || cleanText).trim().slice(0, 420);
}

export function speakWord(word, language = "auto") {
  if (!("speechSynthesis" in window)) return false;
  const text = String(word || "");
  const resolvedLanguage = language === "auto" ? (isArabicText(text) ? "ar-SA" : "en-US") : language;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = resolvedLanguage;
  utterance.rate = isArabicText(text) ? 0.78 : 0.88;
  const voices = window.speechSynthesis.getVoices?.() || [];
  const prefix = resolvedLanguage.toLowerCase().split("-")[0];
  const voice = voices.find((item) => String(item.lang || "").toLowerCase().startsWith(prefix));
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
  return true;
}

export function csvEscape(value) {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function dictionaryEntryToCsvRow(entry) {
  const forms = entry.verbForms || {};
  const arabic = entry.arabicMorphology || {};
  return [
    entry.word,
    entry.vocalizedForm,
    entry.lemma,
    entry.language,
    entry.direction,
    entry.partOfSpeech,
    entry.grammarLabel,
    entry.pronunciation,
    entry.meaning,
    entry.translation,
    entry.targetLanguage,
    entry.root || arabic.root,
    entry.pattern || arabic.pattern,
    arabic.form,
    arabic.tense,
    arabic.mood,
    arabic.person,
    arabic.gender,
    arabic.number,
    arabic.past,
    arabic.present,
    arabic.imperative,
    arabic.verbalNoun,
    arabic.activeParticiple,
    arabic.passiveParticiple,
    arabic.singular,
    arabic.dual,
    arabic.plural,
    arabic.masculine,
    arabic.feminine,
    arabic.definite,
    forms.base,
    forms.past,
    forms.pastParticiple,
    forms.presentParticiple,
    forms.thirdPerson,
    (entry.examples || []).join(" | "),
    (entry.synonyms || []).join(" | "),
    entry.context,
    entry.documentName,
    entry.pageNumber,
    entry.extractionSource,
    entry.source,
    entry.savedAt,
  ].map(csvEscape).join(",");
}

export function makeDictionaryId(word) {
  const normalized = normalizeWord(word) || "word";
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${normalized}-${random}`;
}

export function displayLanguageName(value) {
  return titleCase(value);
}
