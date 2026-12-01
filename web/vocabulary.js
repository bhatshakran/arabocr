import { apiFetch, isPublicWeb, publicProviderLabel, publicServiceMessage, aiRequestError } from "./platform.js";
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemma-4-26b-a4b-it",
];

export const TRANSLATION_LANGUAGES = [
  "English",
  "Arabic",
  "Urdu",
  "Hindi",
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
];

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u;
const ARABIC_CHAR_RE = /[\u0621-\u063A\u0641-\u064A\u066E-\u06D3\u06FA-\uFEFC]/gu;
const LATIN_CHAR_RE = /[A-Za-z]/g;
const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/gu;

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

export function cleanWord(value) {
  return String(value || "")
    .normalize("NFC")
    .trim()
    .replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}'’\-]+$/gu, "")
    .replace(/[’]/g, "'");
}

export function normalizeWord(value) {
  const clean = cleanWord(value).normalize("NFKC");
  if (!clean) return "";
  if (isArabicText(clean)) {
    return clean
      .replace(ARABIC_DIACRITICS_RE, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/[ؤ]/g, "و")
      .replace(/[ئى]/g, "ي")
      .toLocaleLowerCase("ar");
  }
  return clean.toLocaleLowerCase("en");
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
  const keys = [
    "root", "pattern", "form", "tense", "mood", "person", "gender", "number",
    "case", "definiteness", "past", "present", "imperative", "verbalNoun",
    "activeParticiple", "passiveParticiple", "singular", "dual", "plural",
    "masculine", "feminine", "definite",
  ];
  const result = {};
  let hasAny = false;
  for (const key of keys) {
    const val = String(raw[key] || "").trim();
    if (val) {
      result[key] = val;
      hasAny = true;
    }
  }
  return hasAny ? result : null;
}

export function normalizeEntry(raw, fallbackWord, targetLanguage = "English") {
  const value = raw && typeof raw === "object" ? raw : {};
  const word = cleanWord(value.word || fallbackWord);
  const language = String(value.language || detectTextLanguage(word)).trim() || "Unknown";
  const isArabic = language.toLowerCase() === "arabic" || isArabicText(word);

  const examples = Array.isArray(value.examples)
    ? value.examples.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 3)
    : [];
  const synonyms = Array.isArray(value.synonyms)
    ? [...new Set(value.synonyms.map((item) => cleanWord(item)).filter(Boolean))].slice(0, 6)
    : [];

  let verbForms = !isArabic && value.verbForms && typeof value.verbForms === "object"
    ? {
        base: cleanWord(value.verbForms.base),
        past: cleanWord(value.verbForms.past),
        pastParticiple: cleanWord(value.verbForms.pastParticiple),
        presentParticiple: cleanWord(value.verbForms.presentParticiple),
        thirdPerson: cleanWord(value.verbForms.thirdPerson),
      }
    : null;
  if (verbForms && !Object.values(verbForms).some(Boolean)) verbForms = null;

  const arabicMorphology = isArabic
    ? normalizeArabicMorphology(value.arabicMorphology || { root: value.root, pattern: value.pattern })
    : null;

  return {
    word,
    vocalizedForm: String(value.vocalizedForm || "").trim(),
    lemma: cleanWord(value.lemma || word),
    language: isArabic ? "Arabic" : language,
    direction: String(value.direction || (isArabic ? "rtl" : getTextDirection(word))).trim(),
    pronunciation: String(value.pronunciation || "").trim(),
    partOfSpeech: normalizePartOfSpeech(value.partOfSpeech || value.grammarLabel),
    grammarLabel: String(value.grammarLabel || "").trim(),
    meaning: String(value.meaning || "No definition is available yet.").trim(),
    translation: String(value.translation || "").trim(),
    targetLanguage: String(value.targetLanguage || targetLanguage).trim(),
    examples,
    synonyms,
    verbForms,
    arabicMorphology,
    root: String(value.root || arabicMorphology?.root || "").trim(),
    pattern: String(value.pattern || arabicMorphology?.pattern || "").trim(),
    source: publicProviderLabel(value.source || "Lookup").trim(),
  };
}

export function lookupLocalEntry() {
  return null;
}

export async function lookupFreeDictionary(word, targetLanguage = "English", signal) {
  const clean = cleanWord(word);
  if (!clean) throw new Error("No word was selected.");
  if (isArabicText(clean)) {
    throw new Error("Configure Mutalaah AI for Arabic lookups.");
  }

  const response = await apiFetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`,
    { signal, headers: { Accept: "application/json" } },
  );
  if (!response.ok) {
    throw new Error(response.status === 404 ? `No entry found for “${clean}”.` : "Dictionary unreachable.");
  }

  const [first] = (await response.json()) || [];
  if (!first) throw new Error(`No entry found for “${clean}”.`);

  const preferred = first.meanings?.find((m) => m.partOfSpeech === "verb") || first.meanings?.[0] || {};
  const definitions = preferred.definitions || [];

  return normalizeEntry(
    {
      word: first.word || clean,
      language: "English",
      direction: "ltr",
      pronunciation: first.phonetic || first.phonetics?.find((p) => p.text)?.text || "",
      partOfSpeech: preferred.partOfSpeech || "unknown",
      meaning: definitions[0]?.definition || "No definition available.",
      examples: definitions.map((d) => d.example).filter(Boolean).slice(0, 2),
      synonyms: preferred.synonyms || [],
      source: "Free Dictionary API",
    },
    clean,
    targetLanguage,
  );
}

function escapeControlCharsInJsonStrings(input) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function repairTruncatedJson(input) {
  let text = input.trim();
  const stack = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === "{" || ch === "[") stack.push(ch);
      else if (ch === "}" && stack[stack.length - 1] === "{") stack.pop();
      else if (ch === "]" && stack[stack.length - 1] === "[") stack.pop();
    }
  }

  if (inString) {
    if (escaped) text = text.slice(0, -1);
    text += '"';
  }
  // Strip incomplete trailing key/colon/comma fragments before closing containers
  text = text.replace(/,\s*"[^"]*"\s*:\s*$/u, "");
  text = text.replace(/,\s*"[^"]*"\s*$/u, "");
  text = text.replace(/[,:]\s*$/u, "");
  text = text.replace(/,\s*([}\]])/g, "$1");

  while (stack.length) {
    const open = stack.pop();
    text += open === "{" ? "}" : "]";
  }
  return text.replace(/,\s*([}\]])/g, "$1");
}

function parseJsonText(text) {
  const stripped = String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  const sliced = start >= 0
    ? (end > start ? stripped.slice(start, end + 1) : stripped.slice(start))
    : stripped;

  const candidates = [
    stripped,
    sliced,
  ];

  // Sanitized variants: strip trailing commas, fix raw newlines/tabs inside strings, repair truncation
  const sanitized = escapeControlCharsInJsonStrings(sliced)
    .replace(/,\s*([}\]])/g, "$1");
  candidates.push(sanitized);
  candidates.push(repairTruncatedJson(sanitized));

  let lastError = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed;
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(lastError instanceof Error ? lastError.message : "Mutalaah AI returned invalid JSON.");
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

  const detected = detectTextLanguage(clean);
  const lang = detected !== "Unknown" ? detected : (sourceLanguage !== "auto" ? sourceLanguage : "Auto");

  const prompt = `Concise learner dictionary. Analyze ${JSON.stringify(clean)} (${lang}) in context: ${JSON.stringify(String(context || "").slice(0, 300))}.
Translate to: ${targetLanguage}.
Return ONLY strict RFC-8259 valid JSON (no trailing commas, no markdown) with these keys (omit empty/inapplicable keys):
{
  "language": "Arabic|English|...",
  "direction": "rtl|ltr",
  "word": "surface form",
  "vocalizedForm": "vocalized Arabic if applicable",
  "lemma": "dictionary lemma",
  "pronunciation": "transliteration or IPA",
  "partOfSpeech": "noun|verb|adjective|adverb|...",
  "grammarLabel": "e.g. فعل مضارع",
  "meaning": "short contextual definition in English",
  "translation": "concise translation in ${targetLanguage}",
  "examples": ["1 short example in source language"],
  "synonyms": ["up to 3 synonyms"],
  "arabicMorphology": { "root":"", "pattern":"", "form":"", "tense":"", "past":"", "present":"", "imperative":"", "verbalNoun":"", "singular":"", "plural":"", "gender":"" },
  "verbForms": { "base":"", "past":"", "pastParticiple":"", "presentParticiple":"", "thirdPerson":"" }
}
Rules: For Arabic, omit verbForms and fill only known arabicMorphology fields. For non-Arabic, omit arabicMorphology.`;

  const modelsToTry = isPublicWeb() ? [model || DEFAULT_GEMINI_MODEL] : [...new Set([model || DEFAULT_GEMINI_MODEL, ...FALLBACK_MODELS])];
  let lastError = null;

  for (const candidateModel of modelsToTry) {
    const generationConfig = {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 900,
    };
    if (candidateModel.startsWith("gemini-4")) {
      generationConfig.thinkingConfig = { thinkingLevel: "low" };
    }

    const contents = [{ role: "user", parts: [{ text: prompt }] }];
    // Preserve the original working behavior: a key pasted into Vocabulary settings
    // is sent directly from this browser to Google, not through Python/urllib. This
    // avoids making a working browser key depend on the Python process's CA store.
    // The server proxy is used only when the user relies on a key from the local .env.
    const hasBrowserKey = Boolean(String(apiKey || "").trim());
    const endpoint = hasBrowserKey
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`
      : "/api/gemini/generate";
    const requestBody = hasBrowserKey
      ? { contents, generationConfig }
      : { model: candidateModel, contents, generation_config: generationConfig };
    const response = await apiFetch(endpoint, {
      method: "POST",
      signal,
      headers: hasBrowserKey
        ? { "Content-Type": "application/json", "x-goog-api-key": String(apiKey).trim() }
        : { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim() || "";
      if (!text) {
        lastError = new Error("Mutalaah AI returned an empty response.");
        continue;
      }
      try {
        return normalizeEntry({ ...parseJsonText(text), source: `Mutalaah AI` }, clean, targetLanguage);
      } catch (parseErr) {
        lastError = parseErr instanceof Error ? parseErr : new Error("Mutalaah AI returned invalid JSON.");
        continue;
      }
    }

    lastError = new Error(aiRequestError(response.status));
    if (![429, 503].includes(response.status)) throw lastError;
  }

  throw lastError || new Error("All Mutalaah AI models are currently busy.");
}

export async function recognizeArabicWordWithGemini({ imageBase64, apiKey, model = DEFAULT_GEMINI_MODEL, signal }) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Paste your Cloud AI access key in Vocabulary settings first.");
  const image = String(imageBase64 || "").replace(/^data:image\/png;base64,/i, "");
  if (!image) throw new Error("The isolated word image was empty.");

  const prompt = "The image contains one printed Arabic vocabulary word. Transcribe the complete Arabic word exactly as printed, including visible harakat or tanween. Arabic letters may be disconnected because letters such as ا د ذ ر ز و do not join to the following letter. Treat all glyphs on the same baseline as one word. Ignore lines and pictures. Return only the Arabic word, with no explanation, transliteration, quotation marks, or Markdown.";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || DEFAULT_GEMINI_MODEL)}:generateContent`;
  const response = await apiFetch(endpoint, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [
          { inline_data: { mime_type: "image/png", data: image } },
          { text: prompt },
        ],
      }],
      generationConfig: { temperature: 0, maxOutputTokens: 96 },
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(aiRequestError(response.status));
  }
  const raw = payload?.candidates?.[0]?.content?.parts?.map((part) => part?.text || "").join(" ").trim() || "";
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:arabic)?/gi, "").trim();
  const runs = cleaned.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s]+/gu) || [];
  const word = runs
    .map((run) => run.replace(/\s+/g, "").replace(/^[،؛؟.,:;!?()\[\]{}"'`ـ-]+|[،؛؟.,:;!?()\[\]{}"'`ـ-]+$/g, ""))
    .filter((run) => isArabicText(run))
    .sort((a, b) => b.length - a.length)[0] || "";
  if (!word) throw new Error("Mutalaah AI did not return an Arabic word for the selected crop.");
  return word;
}

export function createFallbackEntry(word, targetLanguage = "English") {
  const clean = cleanWord(word);
  const arabic = isArabicText(clean);
  return normalizeEntry(
    {
      word: clean,
      language: arabic ? "Arabic" : detectTextLanguage(clean),
      direction: arabic ? "rtl" : "ltr",
      lemma: clean,
      partOfSpeech: "unknown",
      meaning: "Add a Cloud AI access key in Settings for contextual meaning and morphology.",
      source: "Local fallback",
    },
    clean,
    targetLanguage,
  );
}

export function getSentenceContext(text, word) {
  const cleanText = String(text || "").replace(/\s+/g, " ").trim();
  const needle = normalizeWord(word);
  if (!cleanText || !needle) return cleanText.slice(0, 260);
  const sentences = cleanText.match(/[^.،,;؛!?؟۔]+[.،,;؛!?؟۔]?/gu) || [cleanText];
  const match = sentences.find((sentence) => normalizeWord(sentence).includes(needle));
  return String(match || cleanText).trim().slice(0, 420);
}

export function speakWord(word, language = "auto") {
  if (!("speechSynthesis" in window)) return false;
  const text = String(word || "");
  const resolved = language === "auto" ? (isArabicText(text) ? "ar-SA" : "en-US") : language;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = resolved;
  utterance.rate = isArabicText(text) ? 0.78 : 0.88;
  const prefix = resolved.toLowerCase().split("-")[0];
  const voice = (window.speechSynthesis.getVoices?.() || []).find((v) =>
    String(v.lang || "").toLowerCase().startsWith(prefix),
  );
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
  return true;
}

function csvEscape(value) {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function dictionaryEntryToCsvRow(entry) {
  const forms = entry.verbForms || {};
  const arabic = entry.arabicMorphology || {};
  return [
    entry.word, entry.vocalizedForm, entry.lemma, entry.language, entry.direction,
    entry.partOfSpeech, entry.grammarLabel, entry.pronunciation, entry.meaning,
    entry.translation, entry.targetLanguage, entry.root || arabic.root,
    entry.pattern || arabic.pattern, arabic.form, arabic.tense, arabic.mood,
    arabic.person, arabic.gender, arabic.number, arabic.past, arabic.present,
    arabic.imperative, arabic.verbalNoun, arabic.activeParticiple, arabic.passiveParticiple,
    arabic.singular, arabic.dual, arabic.plural, arabic.masculine, arabic.feminine,
    arabic.definite, forms.base, forms.past, forms.pastParticiple,
    forms.presentParticiple, forms.thirdPerson, (entry.examples || []).join(" | "),
    (entry.synonyms || []).join(" | "), entry.context, entry.documentName,
    entry.pageNumber, publicProviderLabel(entry.extractionSource), publicProviderLabel(entry.source), entry.savedAt,
  ].map(csvEscape).join(",");
}

export function makeDictionaryId(word) {
  const normalized = normalizeWord(word) || "word";
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${normalized}-${random}`;
}


export async function explainBoxWithGemini({
  imageBase64,
  targetLanguage = "English",
  sourceLanguage = "Arabic",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const image = String(imageBase64 || "").replace(/^data:image\/png;base64,/i, "");
  if (!image) throw new Error("The selected region image was empty.");

  const prompt = `You are a scholarly reading assistant for ${sourceLanguage} texts.
Read ONLY the text inside the cropped image box and explain it clearly.
Translate to: ${targetLanguage}.
Return ONLY valid JSON with these keys:
{
  "title": "short 3-6 word topic title for this excerpt",
  "extractedText": "exact text transcribed from the box (preserve Arabic harakat if visible)",
  "translation": "accurate, natural translation in ${targetLanguage}",
  "meaning": "clear, concise explanation of the meaning, context, or key benefit (fawaid) of this excerpt",
  "notes": "optional brief grammar, vocabulary, or rhetorical notes"
}`;

  const modelsToTry = isPublicWeb() ? [model || DEFAULT_GEMINI_MODEL] : [...new Set([model || DEFAULT_GEMINI_MODEL, ...FALLBACK_MODELS])];
  let lastError = null;

  for (const candidateModel of modelsToTry) {
    const generationConfig = {
      responseMimeType: "application/json",
      temperature: 0.15,
      maxOutputTokens: 1200,
    };
    if (candidateModel.startsWith("gemini-4")) {
      generationConfig.thinkingConfig = { thinkingLevel: "low" };
    }

    const contents = [{
      role: "user",
      parts: [
        { inline_data: { mime_type: "image/png", data: image } },
        { text: prompt },
      ],
    }];

    const hasBrowserKey = Boolean(String(apiKey || "").trim());
    const endpoint = hasBrowserKey
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`
      : "/api/gemini/generate";
    const requestBody = hasBrowserKey
      ? { contents, generationConfig }
      : { model: candidateModel, contents, generation_config: generationConfig };

    const response = await apiFetch(endpoint, {
      method: "POST",
      signal,
      headers: hasBrowserKey
        ? { "Content-Type": "application/json", "x-goog-api-key": String(apiKey).trim() }
        : { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim() || "";
      if (!text) {
        lastError = new Error("Mutalaah AI returned an empty response.");
        continue;
      }
      try {
        const parsed = parseJsonText(text);
        return {
          title: String(parsed.title || "").trim(),
          extractedText: String(parsed.extractedText || "").trim(),
          translation: String(parsed.translation || "").trim(),
          meaning: String(parsed.meaning || "").trim(),
          notes: String(parsed.notes || "").trim(),
          source: `Mutalaah AI`,
        };
      } catch (parseErr) {
        lastError = parseErr instanceof Error ? parseErr : new Error("Mutalaah AI returned invalid JSON.");
        continue;
      }
    }

    lastError = new Error(aiRequestError(response.status));
    if (![429, 503].includes(response.status)) throw lastError;
  }

  throw lastError || new Error("All Mutalaah AI models are currently busy.");
}


export async function transcribeHandwritingWithGemini({
  imageBase64,
  sourceLanguage = "auto",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const image = String(imageBase64 || "").replace(/^data:image\/png;base64,/i, "");
  if (!image) throw new Error("No handwriting strokes found to transcribe.");

  const langHint = sourceLanguage && sourceLanguage !== "auto"
    ? `The handwriting is likely in ${sourceLanguage} (or English/Arabic/Urdu).`
    : "The handwriting may be in Arabic, English, or Urdu.";

  const prompt = `Transcribe the handwritten notes in this image into clean, accurate digital text.
${langHint}
Preserve line breaks, punctuation, and visible Arabic harakat if written. Do not add commentary or explanations.
Return ONLY valid JSON:
{
  "text": "transcribed text here"
}`;

  const modelsToTry = isPublicWeb() ? [model || DEFAULT_GEMINI_MODEL] : [...new Set([model || DEFAULT_GEMINI_MODEL, ...FALLBACK_MODELS])];
  let lastError = null;

  for (const candidateModel of modelsToTry) {
    const generationConfig = {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 1000,
    };
    if (candidateModel.startsWith("gemini-4")) {
      generationConfig.thinkingConfig = { thinkingLevel: "low" };
    }

    const contents = [{
      role: "user",
      parts: [
        { inline_data: { mime_type: "image/png", data: image } },
        { text: prompt },
      ],
    }];

    const hasBrowserKey = Boolean(String(apiKey || "").trim());
    const endpoint = hasBrowserKey
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`
      : "/api/gemini/generate";
    const requestBody = hasBrowserKey
      ? { contents, generationConfig }
      : { model: candidateModel, contents, generation_config: generationConfig };

    const response = await apiFetch(endpoint, {
      method: "POST",
      signal,
      headers: hasBrowserKey
        ? { "Content-Type": "application/json", "x-goog-api-key": String(apiKey).trim() }
        : { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const raw = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim() || "";
      if (!raw) throw new Error("Mutalaah AI returned an empty transcription.");
      const parsed = parseJsonText(raw);
      const text = String(parsed.text || "").trim();
      if (!text) throw new Error("Could not recognize any readable text in the handwriting.");
      return { text, source: `Mutalaah AI` };
    }

    lastError = new Error(aiRequestError(response.status));
    if (![429, 503].includes(response.status)) throw lastError;
  }

  throw lastError || new Error("All Mutalaah AI models are currently busy.");
}


export async function lookupSentenceWithGemini({
  sentence,
  pageText = "",
  targetLanguage = "English",
  sourceLanguage = "Arabic",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const cleanSentence = String(sentence || "").replace(/\s+/g, " ").trim();
  if (!cleanSentence) throw new Error("No sentence was selected.");

  const prompt = `You are a master ${sourceLanguage} teacher and philologist.
Analyze this sentence in context: ${JSON.stringify(cleanSentence.slice(0, 500))}
Surrounding excerpt (optional): ${JSON.stringify(String(pageText || "").slice(0, 400))}
Target language: ${targetLanguage}.
Return ONLY strict RFC-8259 valid JSON (no markdown, no trailing commas) with these keys:
{
  "sentence": "original sentence vocalized with accurate Arabic harakat if Arabic",
  "translation": "fluent, accurate translation in ${targetLanguage}",
  "meaning": "concise explanation of the nuance, rhetorical force, or contextual meaning",
  "grammar": "brief syntax/i'rab breakdown (الإعراب والتركيب) highlighting key grammatical structures",
  "keyWords": [
    { "word": "key word", "root": "Arabic root if applicable", "meaning": "short meaning in ${targetLanguage}" }
  ]
}
Keep keyWords to at most 6 useful vocabulary items.`;

  const modelsToTry = isPublicWeb() ? [model || DEFAULT_GEMINI_MODEL] : [...new Set([model || DEFAULT_GEMINI_MODEL, ...FALLBACK_MODELS])];
  let lastError = null;

  for (const candidateModel of modelsToTry) {
    const generationConfig = {
      responseMimeType: "application/json",
      temperature: 0.15,
      maxOutputTokens: 1600,
    };
    if (candidateModel.startsWith("gemini-4")) {
      generationConfig.thinkingConfig = { thinkingLevel: "low" };
    }

    const contents = [{ role: "user", parts: [{ text: prompt }] }];
    const hasBrowserKey = Boolean(String(apiKey || "").trim());
    const endpoint = hasBrowserKey
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`
      : "/api/gemini/generate";
    const requestBody = hasBrowserKey
      ? { contents, generationConfig }
      : { model: candidateModel, contents, generation_config: generationConfig };

    const response = await apiFetch(endpoint, {
      method: "POST",
      signal,
      headers: hasBrowserKey
        ? { "Content-Type": "application/json", "x-goog-api-key": String(apiKey).trim() }
        : { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const raw = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim() || "";
      if (!raw) {
        lastError = new Error("Mutalaah AI returned an empty sentence analysis.");
        continue;
      }
      try {
        const parsed = parseJsonText(raw);
        return {
          sentence: String(parsed.sentence || cleanSentence).trim(),
          translation: String(parsed.translation || "").trim(),
          meaning: String(parsed.meaning || "").trim(),
          grammar: String(parsed.grammar || "").trim(),
          keyWords: Array.isArray(parsed.keyWords)
            ? parsed.keyWords
                .filter((k) => k && k.word)
                .map((k) => ({
                  word: String(k.word || "").trim(),
                  root: String(k.root || "").trim(),
                  meaning: String(k.meaning || "").trim(),
                }))
                .slice(0, 6)
            : [],
          source: `Mutalaah AI`,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error("Mutalaah AI returned invalid JSON.");
        continue;
      }
    }

    lastError = new Error(aiRequestError(response.status));
    if (![429, 503].includes(response.status)) throw lastError;
  }

  throw lastError || new Error("All Mutalaah AI models are currently busy.");
}
