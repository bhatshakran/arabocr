import { apiFetch, isPublicWeb, publicProviderLabel, publicServiceMessage, aiRequestError } from "./platform.js";
export const DEFAULT_AI_MODEL = "gemini/gemini-3.5-flash-lite";
export const DEFAULT_OPENAI_MODEL = DEFAULT_AI_MODEL;
export const DEFAULT_GEMINI_MODEL = DEFAULT_AI_MODEL;

export const AI_MODELS = [
  { value: "openrouter/deepseek/deepseek-v4.1-flash", label: "OpenRouter · DeepSeek V4.1 Flash — Best value Arabic + JSON ($0.05/$0.48)" },
  { value: "openrouter/deepseek/deepseek-v4.1-flash-1214:free", label: "OpenRouter · DeepSeek V4.1 Flash (Free Tier)" },
  { value: "openrouter/qwen/qwen3.7-plus", label: "OpenRouter · Qwen 3.7 Plus — Vision, Classical Arabic & strict JSON ($0.32/$1.28)" },
  { value: "openrouter/qwen/qwen3.7-flash", label: "OpenRouter · Qwen 3.7 Flash — Ultra-cheap preloads ($0.03/$0.13)" },
  { value: "deepseek/deepseek-flash", label: "DeepSeek Direct · V4.1 Flash ($0.15/$0.60 off-peak)" },
  { value: "deepseek/deepseek-v4-pro", label: "DeepSeek Direct · V4 Pro — Deep classical Arabic ($0.66/$1.98 off-peak)" },
  { value: "gemini/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite — Lowest-cost Gemini ($0.25/$1.50 · Free tier)" },
  { value: "gemini/gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite — Fast & great for Arabic ($0.30/$2.50 · Free tier)" },
  { value: "gemini/gemini-3.8-flash", label: "Gemini 3.8 Flash — Best Gemini for literary & dialect Arabic" },
  { value: "gemini/gemini-3.6-flash", label: "Gemini 3.6 Flash — Balanced Gemini 3" },
  { value: "gemini/gemini-4-neon", label: "Gemini 4 Neon — Fast next-gen" },
  { value: "gemini/gemini-4-carbon", label: "Gemini 4 Carbon — Deepest literary reasoning" },
  { value: "openai/gpt-6-luna", label: "OpenAI GPT-6 Luna — Ultra-reliable JSON ($0.10/$0.50)" },
  { value: "openai/gpt-4.1-mini", label: "OpenAI GPT-4.1 Mini — Fast & balanced" },
  { value: "openai/gpt-4.1", label: "OpenAI GPT-4.1 — Literary & dialect Arabic" },
  { value: "openai/gpt-5-mini", label: "OpenAI GPT-5 Mini — Reasoning (balanced)" },
  { value: "anthropic/claude-sonnet-4-5", label: "Claude Sonnet 4.5 — Deep literary nuance (LiteLLM)" },
  { value: "groq/llama-3.3-70b-versatile", label: "Groq Llama 3.3 70B — Instant speed (LiteLLM)" },
  { value: "ollama_chat/command-r7b-arabic", label: "Local · Command R7B Arabic (Ollama · 5.1 GB · Free)" },
  { value: "ollama_chat/aya-expanse:8b", label: "Local · Aya Expanse 8B — Arabic/Urdu/Hindi/English (Ollama · 5.1 GB · Free)" },
  { value: "ollama_chat/translategemma:12b", label: "Local · TranslateGemma 12B + CAMeL Tools Hybrid (Ollama · 8.1 GB · Free)" },
  { value: "ollama_chat/gemma4:12b-it-qat", label: "Local · Gemma 4 12B Vision + Arabic (Ollama · 7.5 GB · Free)" },
  { value: "ollama_chat/hf.co/mradermacher/Fanar-2-27B-Instruct-i1-GGUF:Q4_K_M", label: "Local · Fanar-2 27B Arabic (Ollama · 16.5 GB · 24GB+ RAM · Free)" },
];

export const ARABIC_DIALECTS = [
  { value: "auto", label: "Auto (MSA + regional dialect aware)" },
  { value: "msa", label: "Modern Standard Arabic (الفصحى)" },
  { value: "levantine", label: "MSA + Levantine / Palestinian (فصحى + شامية / فلسطينية)" },
  { value: "egyptian", label: "MSA + Egyptian (فصحى + مصرية)" },
  { value: "gulf", label: "MSA + Gulf / Khaleeji (فصحى + خليجية)" },
  { value: "maghrebi", label: "MSA + Maghrebi (فصحى + مغاربية)" },
  { value: "classical", label: "Classical / Turath (تراثي كلاسيكي)" },
];

const OPENAI_CHAT_ENDPOINT = "https://api.openai.com/v1/chat/completions";
const GEMINI_CHAT_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const AI_PERSISTENT_CACHE_KEY = "mutalaah.aiLookupCache.v2";
const AI_PERSISTENT_CACHE_MAX = 400;

const FALLBACK_MODELS = [];

const REASONING_MODEL_RE = /^(?:(?:openai\/)?(?:gpt-5|o1|o3|o4))(?:$|[-_])/i;
const VALID_LLM_MODEL_RE = /^[A-Za-z0-9._:/-]{2,128}$/;

export function isReasoningModel(model) {
  return REASONING_MODEL_RE.test(String(model || "").trim());
}

export function getAiModelProvider(model) {
  const norm = normalizeAiModel(model);
  const slash = norm.indexOf("/");
  return slash > 0 ? norm.slice(0, slash).toLowerCase() : "openai";
}

const DEPRECATED_MODEL_REMAP = {
  "gemini/gemini-2.5-flash": "gemini/gemini-3.5-flash-lite",
  "gemini/gemini-2.5-pro": "gemini/gemini-3.8-flash",
  "gemini/gemini-3-pro-preview": "gemini/gemini-3.8-flash",
  "deepseek/deepseek-chat": "deepseek/deepseek-flash",
  "deepseek/deepseek-reasoner": "deepseek/deepseek-flash",
  "deepseek/deepseek-v4-flash": "deepseek/deepseek-flash",
};

export function normalizeAiModel(model) {
  const clean = String(model || "").trim();
  if (!clean || !VALID_LLM_MODEL_RE.test(clean)) return DEFAULT_AI_MODEL;
  let norm = clean;
  if (clean.includes("/")) {
    const [prov, ...rest] = clean.split("/");
    const p = prov.toLowerCase();
    if (p === "qwen") {
      norm = `openrouter/qwen/${rest.join("/")}`;
    } else if (p === "deepseek" && (rest.join("/").toLowerCase().includes("v4.1") || rest.join("/").toLowerCase().includes(":free"))) {
      norm = `openrouter/deepseek/${rest.join("/")}`;
    } else {
      const normProv = (p === "google" || p === "google_ai_studio" || p === "aistudio") ? "gemini" : p;
      norm = `${normProv}/${rest.join("/")}`;
    }
  } else {
    const low = clean.toLowerCase();
    if (low.startsWith("gemini")) norm = `gemini/${clean}`;
    else if (/^(?:gpt-|o1|o3|o4|chatgpt-)/.test(low)) norm = `openai/${clean}`;
    else if (low.startsWith("claude")) norm = `anthropic/${clean}`;
    else if (low.startsWith("deepseek")) norm = `deepseek/${clean}`;
    else if (/^(?:command-r7b-arabic|aya-expanse|translategemma|gemma4|fanar|hf\.co\/)/.test(low)) norm = `ollama_chat/${clean}`;
  }
  return DEPRECATED_MODEL_REMAP[norm.toLowerCase()] || norm;
}

function buildArabicDialectInstruction(dialect = "auto", bookTitle = "") {
  const cleanTitle = String(bookTitle || "").replace(/\.pdf$/i, "").trim();
  const titleClause = cleanTitle ? `Book/source title: ${JSON.stringify(cleanTitle)}. ` : "";
  switch (String(dialect || "auto").trim().toLowerCase()) {
    case "levantine":
      return `${titleClause}Register: Literary Arabic blended with Levantine / Palestinian dialect (عامية شامية وفلسطينية). Check Levantine/Palestinian colloquial senses, idioms, and historical proper nouns/places BEFORE falling back to textbook MSA roots (e.g., لَمَّ = gathered/packed up, not only لَمْ; بوابة مندلبوم = Mandelbaum Gate; بزّات = uniforms). If a word is colloquial, give its contextual colloquial meaning and mention its MSA equivalent.`;
    case "egyptian":
      return `${titleClause}Register: Literary Arabic blended with Egyptian dialect (عامية مصرية). Recognize Egyptian colloquialisms, idioms, and regional nouns accurately alongside MSA, and note the MSA equivalent when colloquial.`;
    case "gulf":
      return `${titleClause}Register: Literary Arabic blended with Gulf / Khaleeji dialect (عامية خليجية). Recognize Gulf colloquialisms and regional vocabulary alongside MSA, and note the MSA equivalent when colloquial.`;
    case "maghrebi":
      return `${titleClause}Register: Literary Arabic blended with Maghrebi dialect (عامية مغاربية). Recognize Maghrebi colloquialisms and loanwords alongside MSA, and note the MSA equivalent when colloquial.`;
    case "classical":
      return `${titleClause}Register: Classical Arabic / Turath (العربية التراثية). Prioritize classical lexicographical, rhetorical, and juristic/historical senses.`;
    case "msa":
      return `${titleClause}Register: Modern Standard Arabic (العربية الفصحى المعاصرة). Also recognize historical place names, proper nouns, and established literary idioms without forcing artificial roots.`;
    default:
      return `${titleClause}Register: Auto-detect between MSA, Classical Arabic, and regional dialects (especially Levantine/Palestinian, Egyptian, Gulf) from the surrounding sentence. Always prioritize the true in-context literary or colloquial sense, idioms, and historical proper nouns/places rather than generic dictionary defaults; if colloquial, note the MSA equivalent.`;
  }
}

function readPersistentAiCache() {
  try {
    const raw = localStorage.getItem(AI_PERSISTENT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function getPersistentAiEntry(key) {
  const store = readPersistentAiCache();
  const entry = store[key];
  return entry && typeof entry === "object" ? entry : null;
}

function setPersistentAiEntry(key, value) {
  try {
    const store = readPersistentAiCache();
    delete store[key];
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > AI_PERSISTENT_CACHE_MAX) {
      for (const oldKey of keys.slice(0, keys.length - AI_PERSISTENT_CACHE_MAX)) {
        delete store[oldKey];
      }
    }
    localStorage.setItem(AI_PERSISTENT_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

function extractAiResponseText(payload) {
  const choiceMsg = payload?.choices?.[0]?.message?.content;
  if (typeof choiceMsg === "string" && choiceMsg.trim()) return choiceMsg.trim();
  if (Array.isArray(choiceMsg)) {
    const joined = choiceMsg.map((p) => (typeof p?.text === "string" ? p.text : "")).join("").trim();
    if (joined) return joined;
  }
  const candText = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim();
  if (candText) return candText;
  if (typeof payload?.text === "string" && payload.text.trim()) return payload.text.trim();
  return "";
}

async function callOpenAiTextOrVision({
  prompt,
  imageBase64 = "",
  apiKey = "",
  model = DEFAULT_OPENAI_MODEL,
  temperature = 1,
  maxOutputTokens = 650,
  jsonMode = true,
  allowFallbackModels = false,
  requestTag = "",
  meta = null,
  signal,
}) {
  const normalizedModel = normalizeAiModel(model);
  const modelsToTry = [normalizedModel];
  const hasBrowserKey = Boolean(String(apiKey || "").trim());
  const cleanImage = String(imageBase64 || "").replace(/^data:image\/[a-z+.-]+;base64,/i, "");
  let lastError = null;

  for (const candidateModel of modelsToTry) {
    const reasoning = isReasoningModel(candidateModel);
    let endpoint;
    let headers;
    let requestBody;

    const directBrowserOnly = hasBrowserKey && isPublicWeb();
    if (directBrowserOnly) {
      const prov = getAiModelProvider(candidateModel);
      const bareModel = candidateModel.includes("/") ? candidateModel.split("/").slice(1).join("/") : candidateModel;
      endpoint = prov === "gemini" ? GEMINI_CHAT_ENDPOINT : OPENAI_CHAT_ENDPOINT;
      headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${String(apiKey).trim()}`,
      };
      const userContent = cleanImage
        ? [
            { type: "image_url", image_url: { url: `data:image/png;base64,${cleanImage}`, detail: "auto" } },
            { type: "text", text: prompt },
          ]
        : prompt;
      requestBody = {
        model: bareModel,
        messages: [{ role: "user", content: userContent }],
      };
      requestBody.temperature = reasoning ? 1 : (Number.isFinite(temperature) ? temperature : 0.25);
      if (prov === "openai" && reasoning) {
        const lowerM = bareModel.toLowerCase();
        if (/^gpt-5(?!-pro|-chat)/i.test(lowerM)) {
          requestBody.reasoning_effort = "minimal";
        } else if (/^(?:o1|o3|o4)/i.test(lowerM)) {
          requestBody.reasoning_effort = "low";
        }
        requestBody.max_completion_tokens = Math.max(maxOutputTokens, 500);
      } else if (prov === "gemini") {
        requestBody.max_tokens = maxOutputTokens;
      } else {
        requestBody.max_completion_tokens = maxOutputTokens;
      }
      if (jsonMode) {
        requestBody.response_format = { type: "json_object" };
      }
    } else {
      // Route through local backend (/api/ai/generate) so LiteLLM handles Gemini, OpenAI, Anthropic, Groq, DeepSeek, Ollama
      // even when a session API key is entered in Settings!
      endpoint = requestTag
        ? `/api/ai/generate?tag=${encodeURIComponent(requestTag)}`
        : "/api/ai/generate";
      headers = { "Content-Type": "application/json" };
      const parts = cleanImage
        ? [
            { inline_data: { mime_type: "image/png", data: cleanImage } },
            { text: prompt },
          ]
        : [{ text: prompt }];
      const generationConfig = {
        temperature: reasoning ? 1 : (Number.isFinite(temperature) ? temperature : 0.25),
        maxOutputTokens,
        reasoningEffort: "minimal",
      };
      if (jsonMode) generationConfig.responseMimeType = "application/json";
      requestBody = {
        model: candidateModel,
        contents: [{ role: "user", parts }],
        generation_config: generationConfig,
      };
      if (meta && typeof meta === "object") {
        requestBody.meta = meta;
      }
      if (hasBrowserKey) {
        requestBody.api_key = String(apiKey).trim();
      }
    }

    const response = await apiFetch(endpoint, {
      method: "POST",
      signal,
      headers,
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = extractAiResponseText(payload);
      if (text) return { text, model: candidateModel };
      lastError = new Error("Mutalaah AI returned an empty response.");
      continue;
    }

    const detailMsg = typeof payload?.detail === "string"
      ? payload.detail
      : (payload?.error?.message || payload?.message || "");
    if (detailMsg) console.warn(`[Mutalaah AI] HTTP ${response.status}:`, detailMsg);
    lastError = new Error(detailMsg || aiRequestError(response.status));
    if (![429, 503].includes(response.status)) throw lastError;
  }

  throw lastError || new Error("All Mutalaah AI models are currently busy.");
}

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
  const clean = cleanWord(value)
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");
  if (!clean) return "";
  if (isArabicText(clean)) {
    return clean
      .replace(ARABIC_DIACRITICS_RE, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/[ؤ]/g, "و")
      .replace(/[ئىی]/g, "ي")
      .replace(/[ک]/g, "ك")
      .replace(/[ہھ]/g, "ه")
      .toLocaleLowerCase("ar");
  }
  return clean.toLocaleLowerCase("en");
}

export function arabicLooseKey(value) {
  const norm = normalizeWord(value);
  if (!norm) return "";
  return norm
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .trim();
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

const INVALID_MEANING_RE = /^(?:no definition(?: is)? available(?: yet)?\.?|lookup failed|add a cloud ai access key|translation unavailable|—|-)$/i;

export function isValidMeaningText(value) {
  const s = String(value || "").trim();
  if (!s) return false;
  return !INVALID_MEANING_RE.test(s);
}

export function isValidMeaningEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  const m = entry.meaning ?? entry.m ?? "";
  const t = entry.translation ?? entry.t ?? "";
  return isValidMeaningText(m) || isValidMeaningText(t);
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
    register: String(value.register || "").trim(),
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

const ARABIC_STOPWORD_GLOSSES = {
  "في": { v: "فِي", p: "particle", g: "حرف جر", m: "in, at, inside, regarding", ur: "میں", ar: "حرف جر للظرفية" },
  "من": { v: "مِنْ", p: "particle", g: "حرف جر", m: "from, of, out of, than", ur: "سے", ar: "حرف جر للابتداء أو التبعيض" },
  "علي": { v: "عَلَى", p: "particle", g: "حرف جر", m: "on, upon, over, against", ur: "پر", ar: "حرف جر للاستعلاء" },
  "الي": { v: "إِلَى", p: "particle", g: "حرف جر", m: "to, toward, until", ur: "کی طرف، تک", ar: "حرف جر لانتهاء الغاية" },
  "عن": { v: "عَنْ", p: "particle", g: "حرف جر", m: "about, from, off, concerning", ur: "کے بارے میں، سے", ar: "حرف جر للمجاوزة" },
  "مع": { v: "مَعَ", p: "adverb", g: "ظرف مكان/زمان", m: "with, together with, alongside", ur: "کے ساتھ", ar: "اسم يدل على المصاحبة" },
  "حتي": { v: "حَتَّى", p: "particle", g: "حرف غاية/جر", m: "until, up to, even, so that", ur: "یہاں تک کہ، تک", ar: "حرف لانتهاء الغاية" },
  "منذ": { v: "مُنْذُ", p: "particle", g: "حرف جر/ظرف", m: "since, for (time)", ur: "جب سے، سے", ar: "للابتداء في الزمان" },
  "عند": { v: "عِنْدَ", p: "adverb", g: "ظرف مكان/زمان", m: "at, near, by, with, in the presence of", ur: "کے پاس، پر", ar: "ظرف للحضور أو القرب" },
  "لدي": { v: "لَدَى", p: "adverb", g: "ظرف", m: "at, with, in the possession of", ur: "کے پاس", ar: "ظرف بمعنى عند" },
  "تحت": { v: "تَحْتَ", p: "adverb", g: "ظرف مكان", m: "under, beneath, below", ur: "کے نیچے", ar: "ظرف مكان" },
  "فوق": { v: "فَوْقَ", p: "adverb", g: "ظرف مكان", m: "above, over, on top of", ur: "کے اوپر", ar: "ظرف مكان" },
  "امام": { v: "أَمَامَ", p: "adverb", g: "ظرف مكان", m: "in front of, before", ur: "کے سامنے", ar: "ظرف مكان" },
  "خلف": { v: "خَلْفَ", p: "adverb", g: "ظرف مكان", m: "behind, in back of", ur: "کے پیچھے", ar: "ظرف مكان" },
  "و": { v: "وَ", p: "particle", g: "حرف عطف", m: "and", ur: "اور", ar: "حرف عطف للجمع" },
  "او": { v: "أَوْ", p: "particle", g: "حرف عطف", m: "or", ur: "یا", ar: "حرف عطف للتخيير" },
  "ثم": { v: "ثُمَّ", p: "particle", g: "حرف عطف", m: "then, afterwards, moreover", ur: "پھر", ar: "حرف عطف للترتيب والتراخي" },
  "بل": { v: "بَلْ", p: "particle", g: "حرف عطف وإضراب", m: "rather, nay, instead, in fact", ur: "بلکہ", ar: "حرف إضراب" },
  "لكن": { v: "لَكِنْ", p: "particle", g: "حرف استدراك", m: "but, however, yet", ur: "لیکن، مگر", ar: "حرف استدراك" },
  "لا": { v: "لَا", p: "particle", g: "حرف نفي/نهي", m: "no, not, do not", ur: "نہیں، مت", ar: "حرف نفي أو نهي" },
  "لن": { v: "لَنْ", p: "particle", g: "حرف نصب ونفي", m: "will not, never (future negation)", ur: "ہرگز نہیں", ar: "حرف نفي ونصب للاستقبال" },
  "ما": { v: "مَا", p: "particle", g: "حرف نفي / اسم موصول", m: "not; what, that which", ur: "نہیں؛ جو، کیا", ar: "أداة نفي أو استفهام أو موصول" },
  "قد": { v: "قَدْ", p: "particle", g: "حرف تحقيق/تقليل", m: "already, indeed (with past); may, might (with present)", ur: "بے شک، شاید", ar: "حرف للتحقيق أو التقليل" },
  "هل": { v: "هَلْ", p: "particle", g: "حرف استفهام", m: "question particle (is/do/did...?)", ur: "کیا", ar: "حرف استفهام" },
  "اذا": { v: "إِذَا", p: "particle", g: "ظرف لما يستقبل من الزمان", m: "when, if, whenever", ur: "جب، اگر", ar: "أداة شرط غير جازمة" },
  "اذ": { v: "إِذْ", p: "particle", g: "ظرف لما مضى من الزمان", m: "when, since, behold", ur: "جب، چونکہ", ar: "ظرف زمان أو للتعليل" },
  "لو": { v: "لَوْ", p: "particle", g: "حرف شرط", m: "if (counterfactual/conditional)", ur: "اگر", ar: "حرف امتناع لامتناع" },
  "ان": { v: "أَنْ / إِنَّ", p: "particle", g: "حرف مصدري / توكيد", m: "that, to; indeed, verily; if", ur: "کہ، بے شک، اگر", ar: "حرف مصدري أو توكيد أو شرط" },
  "لان": { v: "لِأَنَّ", p: "particle", g: "حرف تعليل", m: "because, since", ur: "کیونکہ", ar: "أداة تعليل" },
  "كي": { v: "كَيْ", p: "particle", g: "حرف نصب وتعليل", m: "in order to, so that", ur: "تاکہ", ar: "حرف تعليل ونصب" },
  "لكي": { v: "لِكَيْ", p: "particle", g: "حرف تعليل ونصب", m: "in order that, so that", ur: "تاکہ", ar: "حرف تعليل ونصب" },
  "هذا": { v: "هَذَا", p: "noun", g: "اسم إشارة للمفرد المذكر", m: "this (masculine singular)", ur: "یہ (مذکر)", ar: "اسم إشارة للقريب المذكر" },
  "هذه": { v: "هَذِهِ", p: "noun", g: "اسم إشارة للمفردة المؤنثة", m: "this (feminine singular)", ur: "یہ (مؤنث)", ar: "اسم إشارة للقريب المؤنث" },
  "ذلك": { v: "ذَلِكَ", p: "noun", g: "اسم إشارة للبعيد المذكر", m: "that (masculine singular)", ur: "وہ (مذکر)", ar: "اسم إشارة للبعيد المذكر" },
  "تلك": { v: "تِلْكَ", p: "noun", g: "اسم إشارة للبعيد المؤنث", m: "that (feminine singular)", ur: "وہ (مؤنث)", ar: "اسم إشارة للبعيد المؤنث" },
  "هؤلاء": { v: "هَؤُلَاءِ", p: "noun", g: "اسم إشارة للجمع", m: "these (plural)", ur: "یہ سب", ar: "اسم إشارة للجمع القريب" },
  "هو": { v: "هُوَ", p: "noun", g: "ضمير منفصل للغائب", m: "he, it", ur: "وہ (مذکر)", ar: "ضمير رفع منفصل للمفرد المذكر" },
  "هي": { v: "هِيَ", p: "noun", g: "ضمير منفصل للغائبة", m: "she, it", ur: "وہ (مؤنث)", ar: "ضمير رفع منفصل للمفردة المؤنثة" },
  "هم": { v: "هُمْ", p: "noun", g: "ضمير منفصل للغائبين", m: "they (masculine plural)", ur: "وہ سب", ar: "ضمير رفع منفصل لجمع المذكر" },
  "انا": { v: "أَنَا", p: "noun", g: "ضمير منفصل للمتكلم", m: "I", ur: "میں", ar: "ضمير رفع منفصل للمتكلم" },
  "نحن": { v: "نَحْنُ", p: "noun", g: "ضمير منفصل للمتكلمين", m: "we", ur: "ہم", ar: "ضمير رفع منفصل للجمع المتكلم" },
  "انت": { v: "أَنْتَ / أَنْتِ", p: "noun", g: "ضمير منفصل للمخاطب", m: "you (singular)", ur: "آپ، تم", ar: "ضمير رفع منفصل للمخاطب" },
  "الذي": { v: "الَّذِي", p: "noun", g: "اسم موصول للمفرد المذكر", m: "who, which, that (masc. sing.)", ur: "جو (مذکر)", ar: "اسم موصول للمفرد المذكر" },
  "التي": { v: "الَّتِي", p: "noun", g: "اسم موصول للمفردة المؤنثة", m: "who, which, that (fem. sing.)", ur: "جو (مؤنث)", ar: "اسم موصول للمفردة المؤنثة" },
  "الذين": { v: "الَّذِينَ", p: "noun", g: "اسم موصول لجمع المذكر", m: "who, whom, those who (masc. pl.)", ur: "جو لوگ", ar: "اسم موصول لجمع المذكر" },
  "كان": { v: "كَانَ", p: "verb", g: "فعل ماضٍ ناقص", m: "was, used to be, existed", ur: "تھا", ar: "فعل ماضٍ ناقص ناسخ" },
  "كانت": { v: "كَانَتْ", p: "verb", g: "فعل ماضٍ ناقص", m: "she/it was", ur: "تھی", ar: "فعل ماضٍ ناقص للتأنيث" },
  "كانوا": { v: "كَانُوا", p: "verb", g: "فعل ماضٍ ناقص", m: "they were", ur: "وہ تھے", ar: "فعل ماضٍ ناقص للجمع" },
  "يكون": { v: "يَكُونُ", p: "verb", g: "فعل مضارع ناقص", m: "is, will be, becomes", ur: "ہوتا ہے، ہوگا", ar: "فعل مضارع ناقص" },
  "ليس": { v: "لَيْسَ", p: "verb", g: "فعل ماضٍ ناقص جامد", m: "is not", ur: "نہیں ہے", ar: "فعل ناسخ للنفي" },
  "كل": { v: "كُلّ", p: "noun", g: "اسم يفيد الشمول", m: "every, each, all", ur: "ہر، سب", ar: "لفظ يفيد العموم والشمول" },
  "بعض": { v: "بَعْض", p: "noun", g: "اسم", m: "some, a part of, certain", ur: "کچھ، بعض", ar: "جزء من الشيء" },
  "ايضا": { v: "أَيْضًا", p: "adverb", g: "مفعول مطلق / ظرف", m: "also, too, as well", ur: "بھی", ar: "كذلك، زيادةً على ذلك" },
  "هنا": { v: "هُنَا", p: "adverb", g: "ظرف مكان", m: "here", ur: "یہاں", ar: "اسم إشارة للمكان القريب" },
  "هناك": { v: "هُنَاكَ", p: "adverb", g: "ظرف مكان", m: "there, over there; there is/are", ur: "وہاں", ar: "اسم إشارة للمكان البعيد" },
};

export function isCommonArabicStopword(word) {
  const norm = normalizeWord(cleanWord(word));
  return Boolean(norm && Object.prototype.hasOwnProperty.call(ARABIC_STOPWORD_GLOSSES, norm));
}

export function lookupLocalEntry(word, targetLanguage = "English") {
  const clean = cleanWord(word);
  const norm = normalizeWord(clean);
  if (!norm) return null;
  const hit = ARABIC_STOPWORD_GLOSSES[norm];
  if (!hit) return null;
  const lang = String(targetLanguage || "English").trim();
  let translation = "";
  if (lang === "English") translation = hit.m;
  else if (lang === "Urdu") translation = hit.ur || hit.m;
  else if (lang === "Arabic") translation = hit.ar || hit.m;
  else return null; // Let AI translate stopwords into other languages (Hindi, French, etc.)

  return normalizeEntry(
    {
      word: clean,
      vocalizedForm: hit.v || clean,
      lemma: hit.v || clean,
      language: "Arabic",
      direction: "rtl",
      partOfSpeech: hit.p,
      grammarLabel: hit.g,
      meaning: hit.m,
      translation,
      source: "Built-in Arabic lexicon",
    },
    clean,
    targetLanguage,
  );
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

const JSON_KEY_AFTER_COMMA_RE = /^\s*"(?:\\.|[^"\\\r\n]){1,80}"\s*:/;

function repairUnescapedQuotesInJson(src) {
  const s = String(src || "");
  let out = "";
  const stack = [];
  let inString = false;
  let isKeyString = false;
  let escaped = false;
  let expectKey = false;
  let lastTok = "";
  const n = s.length;

  const maybeInsertComma = (nextStarts) => {
    if (lastTok !== "value_end") return;
    const parent = stack[stack.length - 1] || "";
    if (parent === "[" && (nextStarts === "{" || nextStarts === "[" || nextStarts === '"' || nextStarts === "prim")) {
      out += ",";
      lastTok = "comma";
    } else if (parent === "{" && nextStarts === '"') {
      out += ",";
      expectKey = true;
      lastTok = "comma";
    }
  };

  for (let i = 0; i < n; i += 1) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else if (ch === '"') {
        let j = i + 1;
        while (j < n && (s[j] === " " || s[j] === "\t" || s[j] === "\r" || s[j] === "\n")) j += 1;
        const nxt = j < n ? s[j] : "";
        let isClosing = false;
        if (isKeyString) {
          isClosing = nxt === ":";
        } else if (nxt === "" || nxt === "}" || nxt === "]") {
          isClosing = true;
        } else if (nxt === ",") {
          const parent = stack[stack.length - 1] || "";
          if (parent === "{") {
            isClosing = JSON_KEY_AFTER_COMMA_RE.test(s.slice(j + 1, j + 120));
          } else if (parent === "[") {
            let k = j + 1;
            while (k < n && (s[k] === " " || s[k] === "\t" || s[k] === "\r" || s[k] === "\n")) k += 1;
            const afterComma = k < n ? s[k] : "";
            isClosing = Boolean(afterComma && ('"{[-tfn'.includes(afterComma) || (afterComma >= "0" && afterComma <= "9")));
          } else {
            isClosing = true;
          }
        } else if (nxt === '"' && (stack[stack.length - 1] || "") === "{") {
          isClosing = JSON_KEY_AFTER_COMMA_RE.test(s.slice(j, j + 120));
        }
        if (isClosing) {
          out += '"';
          inString = false;
          lastTok = isKeyString ? "key_end" : "value_end";
          isKeyString = false;
        } else {
          out += '\\"';
        }
      } else {
        out += ch;
      }
    } else {
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        out += ch;
      } else if (ch === '"') {
        maybeInsertComma('"');
        inString = true;
        isKeyString = expectKey;
        expectKey = false;
        out += ch;
      } else if (ch === "{") {
        maybeInsertComma("{");
        stack.push("{");
        expectKey = true;
        lastTok = "open";
        out += ch;
      } else if (ch === "[") {
        maybeInsertComma("[");
        stack.push("[");
        expectKey = false;
        lastTok = "open";
        out += ch;
      } else if (ch === "}") {
        if (stack[stack.length - 1] === "{") stack.pop();
        expectKey = false;
        lastTok = "value_end";
        out += ch;
      } else if (ch === "]") {
        if (stack[stack.length - 1] === "[") stack.pop();
        expectKey = false;
        lastTok = "value_end";
        out += ch;
      } else if (ch === ":") {
        expectKey = false;
        lastTok = "colon";
        out += ch;
      } else if (ch === ",") {
        expectKey = stack[stack.length - 1] === "{";
        lastTok = "comma";
        out += ch;
      } else {
        if ("-0123456789tfn".includes(ch) && lastTok === "value_end") maybeInsertComma("prim");
        out += ch;
        if ("0123456789el".includes(ch)) lastTok = "value_end";
      }
    }
  }
  return out;
}

function salvageWordsObjectFromRawJson(src) {
  const s = String(src || "");
  const header = s.match(/"(?:words|glossary|entries)"\s*:\s*\{/);
  const body = header ? s.slice(header.index + header[0].length) : s;
  const entryRe = /"((?:\\.|[^"\\\r\n]){1,80})"\s*:\s*\{/g;
  const words = {};
  let count = 0;
  const n = body.length;
  let m;
  while ((m = entryRe.exec(body)) !== null) {
    const key = m[1];
    const braceStart = m.index + m[0].length - 1;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let foundEnd = -1;
    for (let j = braceStart; j < n; j += 1) {
      const c = body[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') {
          let k = j + 1;
          while (k < n && (body[k] === " " || body[k] === "\t" || body[k] === "\r" || body[k] === "\n")) k += 1;
          const nxt = k < n ? body[k] : "";
          if (nxt === "" || nxt === ":" || nxt === "}" || nxt === "]" || nxt === "," || JSON_KEY_AFTER_COMMA_RE.test(body.slice(k, k + 120))) {
            inStr = false;
          }
        }
      } else {
        if (c === '"') inStr = true;
        else if (c === "{") depth += 1;
        else if (c === "}") {
          depth -= 1;
          if (depth === 0) {
            foundEnd = j;
            break;
          }
        }
      }
    }
    if (foundEnd > braceStart) {
      const chunk = body.slice(braceStart, foundEnd + 1);
      let obj = null;
      try { obj = JSON.parse(chunk); }
      catch {
        try { obj = JSON.parse(repairTruncatedJson(repairUnescapedQuotesInJson(chunk))); } catch { obj = null; }
      }
      if (obj && typeof obj === "object" && (obj.m || obj.meaning || obj.t || obj.translation)) {
        words[key] = obj;
        count += 1;
      }
      entryRe.lastIndex = foundEnd + 1;
    }
  }
  return count > 0 ? { words } : null;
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

  // Sanitized variants: strip trailing commas, fix raw newlines/tabs, escape unescaped inner double quotes, repair truncation
  const sanitized = escapeControlCharsInJsonStrings(sliced)
    .replace(/,\s*([}\]])/g, "$1");
  candidates.push(sanitized);
  candidates.push(repairTruncatedJson(sanitized));

  const quoteFixed = repairUnescapedQuotesInJson(sliced)
    .replace(/,\s*([}\]])/g, "$1");
  candidates.push(quoteFixed);
  candidates.push(repairTruncatedJson(quoteFixed));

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

  const salvaged = salvageWordsObjectFromRawJson(sliced);
  if (salvaged) return salvaged;

  throw new Error(lastError instanceof Error ? lastError.message : "Mutalaah AI returned invalid JSON.");
}

export async function lookupWithGemini({
  word,
  context = "",
  targetLanguage = "English",
  sourceLanguage = "auto",
  dialect = "auto",
  bookTitle = "",
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  bypassCache = false,
  signal,
}) {
  const clean = cleanWord(word);
  if (!clean) throw new Error("No word was selected.");

  const detected = detectTextLanguage(clean);
  const lang = detected !== "Unknown" ? detected : (sourceLanguage !== "auto" ? sourceLanguage : "Auto");
  const isAr = lang === "Arabic" || isArabicText(clean);
  const resolvedModel = normalizeAiModel(model);
  const cleanDialect = String(dialect || "auto").trim().toLowerCase() || "auto";
  const trimmedCtx = String(context || "").replace(/\s+/g, " ").trim().slice(0, 320);
  const ctxKey = trimmedCtx ? trimmedCtx.slice(0, 48) : "";
  const persistentKey = `w4:${normalizeWord(clean)}:${lang}:${targetLanguage}:${resolvedModel}:${cleanDialect}:${ctxKey}`;
  if (!bypassCache) {
    const cached = getPersistentAiEntry(persistentKey);
    if (isValidMeaningEntry(cached)) {
      return normalizeEntry({ ...cached, word: clean, source: `Mutalaah AI · ${resolvedModel}` }, clean, targetLanguage);
    }
  }

  const dialectNote = isAr ? buildArabicDialectInstruction(cleanDialect, bookTitle) : "";
  const schemaHint = isAr
    ? `{"language":"Arabic","direction":"rtl","word":"...","vocalizedForm":"fully vocalized with harakat as used in this sentence","lemma":"vocalized lemma","pronunciation":"transliteration","partOfSpeech":"noun|verb|adjective|adverb|particle|proper noun","grammarLabel":"Arabic grammatical label e.g. فعل ماضٍ / اسم مفرد / اسم علم","register":"فصحى | عامية شامية | عامية مصرية | عامية خليجية | اسم علم | تعبير اصطلاحي","meaning":"clear English meaning specifically in this sentence (if colloquial, note MSA equivalent; if a place/person/brand, explain what it is)","translation":"clear natural ${targetLanguage} translation matching the sentence context","examples":["1-2 short vocalized Arabic example sentences"],"synonyms":["up to 3 Arabic synonyms or MSA equivalents"],"arabicMorphology":{"root":"3-4 letter root e.g. ك ت ب (omit for foreign proper nouns)","pattern":"wazn e.g. فَعَلَ","form":"derived form e.g. Form I / الباب الأول","tense":"if verb","mood":"if verb","person":"if verb","gender":"مذكر|مؤنث","number":"مفرد|مثنى|جمع","case":"if clear in context","definiteness":"معرفة|نكرة","past":"الماضي (required for verbs)","present":"المضارع (required for verbs)","imperative":"الأمر (for verbs)","verbalNoun":"المصدر (for verbs)","activeParticiple":"اسم الفاعل (for verbs)","passiveParticiple":"اسم المفعول (for verbs)","singular":"المفرد (required for nouns/adjectives)","dual":"المثنى (for nouns/adjectives)","plural":"الجمع (for nouns/adjectives)","masculine":"if adjective","feminine":"if adjective","definite":"المعرّف (for nouns)"}}`
    : `{"language":"${lang}","direction":"ltr","word":"...","lemma":"...","pronunciation":"IPA","partOfSpeech":"noun|verb|adjective|adverb","meaning":"clear English contextual meaning","translation":"clear ${targetLanguage} translation","examples":["1-2 short example sentences"],"synonyms":["up to 3"],"verbForms":{"base":"","past":"","pastParticiple":"","presentParticiple":"","thirdPerson":""}}`;

  const prompt = `Detailed scholarly learner dictionary JSON for ${JSON.stringify(clean)} (${lang})${trimmedCtx ? ` in context ${JSON.stringify(trimmedCtx)}` : ""}. Target language: ${targetLanguage}.
${dialectNote ? `${dialectNote}\n` : ""}${isAr ? "IMPORTANT: Determine the exact sense from the sentence first (especially homographs like لَمَّ 'gathered/packed' vs لَمْ 'did not', colloquial words, and proper nouns/places like مندلبوم or أوغستا فكتوريا). Populate arabicMorphology thoroughly for Arabic words (verbs: root, pattern, form, tense, past, present, imperative, verbalNoun, activeParticiple, passiveParticiple; nouns/adjectives: root, pattern, gender, number, singular, dual, plural, definite). Omit morphology keys for foreign proper nouns." : "For verbs, populate all verbForms."}
Omit only truly inapplicable keys. Never use unescaped double quotes inside string values (use single quotes or «» instead). Return ONLY minified valid RFC-8259 JSON matching: ${schemaHint}`;

  const { text, model: usedModel } = await callOpenAiTextOrVision({
    prompt,
    apiKey,
    model: resolvedModel,
    temperature: 0.25,
    maxOutputTokens: 2400,
    jsonMode: true,
    requestTag: "word",
    meta: {
      task: "word",
      word: clean,
      context: trimmedCtx,
      sourceLanguage: lang,
      targetLanguage,
      dialect: cleanDialect,
    },
    signal,
  });
  const parsed = parseJsonText(text);
  const hasMeaning = isValidMeaningEntry(parsed);
  if (!hasMeaning) {
    throw new Error("AI response was truncated before returning a definition. Tap Try again.");
  }
  setPersistentAiEntry(persistentKey, parsed);
  return normalizeEntry({ ...parsed, source: `Mutalaah AI · ${usedModel || resolvedModel}` }, clean, targetLanguage);
}

export const lookupWithAI = lookupWithGemini;

export async function recognizeArabicWordWithGemini({ imageBase64, apiKey, model = DEFAULT_OPENAI_MODEL, signal }) {
  const key = String(apiKey || "").trim();
  const image = String(imageBase64 || "").replace(/^data:image\/[a-z+.-]+;base64,/i, "");
  if (!image) throw new Error("The isolated word image was empty.");

  const prompt = "The image contains one printed Arabic vocabulary word. Transcribe the complete Arabic word exactly as printed, including visible harakat or tanween. Arabic letters may be disconnected because letters such as ا د ذ ر ز و do not join to the following letter. Treat all glyphs on the same baseline as one word. Ignore lines and pictures. Return only the Arabic word, with no explanation, transliteration, quotation marks, or Markdown.";
  const { text: raw } = await callOpenAiTextOrVision({
    prompt,
    imageBase64: image,
    apiKey: key,
    model,
    temperature: 1,
    maxOutputTokens: 96,
    jsonMode: false,
    requestTag: "reread",
    signal,
  });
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
      meaning: (import.meta.env?.VITE_MUTALAAH_PUBLIC_WEB === "1" ? (typeof localStorage !== "undefined" && localStorage.getItem("mutalaah.cloud.auth.v1") ? "Contextual meaning is temporarily unavailable. Check your connection and try again." : "Sign in to your account to view contextual meaning and morphology.") : "Add a Cloud AI access key in Settings for contextual meaning and morphology."),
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
  dialect = "auto",
  bookTitle = "",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const image = String(imageBase64 || "").replace(/^data:image\/png;base64,/i, "");
  if (!image) throw new Error("The selected region image was empty.");

  const dialectNote = sourceLanguage === "Arabic" || sourceLanguage === "auto"
    ? buildArabicDialectInstruction(dialect, bookTitle)
    : "";
  const prompt = `You are a scholarly reading assistant for ${sourceLanguage} texts.
${dialectNote ? `${dialectNote}\n` : ""}Read ONLY the text inside the cropped image box and explain it clearly.
Translate to: ${targetLanguage}.
Return ONLY valid JSON with these keys:
{
  "title": "short 3-6 word topic title for this excerpt",
  "extractedText": "exact text transcribed from the box (preserve Arabic harakat if visible)",
  "translation": "accurate, natural translation in ${targetLanguage}",
  "meaning": "clear, concise explanation of the meaning, context, or key benefit (fawaid) of this excerpt",
  "notes": "optional brief grammar, vocabulary, or rhetorical notes"
}`;

  const { text } = await callOpenAiTextOrVision({
    prompt,
    imageBase64: image,
    apiKey,
    model,
    temperature: 1,
    maxOutputTokens: 2048,
    jsonMode: true,
    requestTag: "box",
    signal,
  });
  const parsed = parseJsonText(text);
  return {
    title: String(parsed.title || "").trim(),
    extractedText: String(parsed.extractedText || "").trim(),
    translation: String(parsed.translation || "").trim(),
    meaning: String(parsed.meaning || "").trim(),
    notes: String(parsed.notes || "").trim(),
    source: "Mutalaah AI",
  };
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

  const { text: raw } = await callOpenAiTextOrVision({
    prompt,
    imageBase64: image,
    apiKey,
    model,
    temperature: 1,
    maxOutputTokens: 1500,
    jsonMode: true,
    requestTag: "handwriting",
    signal,
  });
  const parsed = parseJsonText(raw);
  const text = String(parsed.text || "").trim();
  if (!text) throw new Error("Could not recognize any readable text in the handwriting.");
  return { text, source: "Mutalaah AI" };
}


export async function lookupSentenceWithGemini({
  sentence,
  pageText = "",
  targetLanguage = "English",
  sourceLanguage = "Arabic",
  dialect = "auto",
  bookTitle = "",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const cleanSentence = String(sentence || "").replace(/\s+/g, " ").trim();
  if (!cleanSentence) throw new Error("No sentence was selected.");

  const dialectNote = sourceLanguage === "Arabic" || sourceLanguage === "auto"
    ? buildArabicDialectInstruction(dialect, bookTitle)
    : "";
  const prompt = `You are a master ${sourceLanguage} teacher, literary translator, and dialect specialist.
${dialectNote ? `${dialectNote}\n` : ""}Analyze this sentence in context: ${JSON.stringify(cleanSentence.slice(0, 500))}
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

  const { text: raw } = await callOpenAiTextOrVision({
    prompt,
    apiKey,
    model,
    temperature: 1,
    maxOutputTokens: 2400,
    jsonMode: true,
    requestTag: "sentence",
    meta: {
      task: "sentence",
      sentence: cleanSentence.slice(0, 600),
      sourceLanguage,
      targetLanguage,
      dialect,
    },
    signal,
  });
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
    source: "Mutalaah AI",
  };
}

export function normalizeBundleWordEntry(word, rawItem, targetLanguage = "English") {
  const clean = cleanWord(word);
  if (!rawItem || typeof rawItem !== "object") return null;

  const vocalizedForm = String(rawItem.v || rawItem.vocalizedForm || clean).trim();
  const lemma = String(rawItem.l || rawItem.lemma || vocalizedForm || clean).trim();
  const pronunciation = String(rawItem.pr || rawItem.pronunciation || "").trim();
  const partOfSpeech = String(rawItem.p || rawItem.partOfSpeech || "unknown").trim();
  const grammarLabel = String(rawItem.g || rawItem.grammarLabel || "").trim();
  const register = String(rawItem.reg || rawItem.register || "").trim();
  const meaning = String(rawItem.m || rawItem.meaning || rawItem.definition || rawItem.gloss || rawItem.english || rawItem.t || rawItem.translation || "").trim();
  const translation = String(rawItem.t || rawItem.translation || (targetLanguage === "English" ? meaning : "")).trim();
  const isAr = isArabicText(clean) || isArabicText(vocalizedForm);

  const rawAm = rawItem.arabicMorphology && typeof rawItem.arabicMorphology === "object"
    ? rawItem.arabicMorphology
    : (rawItem.am && typeof rawItem.am === "object" ? rawItem.am : {});

  const pickMorph = (fullKey, shortKey) => String(rawAm[fullKey] || rawItem[fullKey] || rawItem[shortKey] || "").trim();
  const morphology = isAr
    ? {
        root: pickMorph("root", "r"),
        pattern: pickMorph("pattern", "pt"),
        form: pickMorph("form", "fm"),
        tense: pickMorph("tense", "tn"),
        mood: pickMorph("mood", "md"),
        person: pickMorph("person", "pe"),
        gender: pickMorph("gender", "gd"),
        number: pickMorph("number", "nm"),
        case: pickMorph("case", "cs"),
        definiteness: pickMorph("definiteness", "dn"),
        past: pickMorph("past", "pa"),
        present: pickMorph("present", "ps"),
        imperative: pickMorph("imperative", "im"),
        verbalNoun: pickMorph("verbalNoun", "vn"),
        activeParticiple: pickMorph("activeParticiple", "ap"),
        passiveParticiple: pickMorph("passiveParticiple", "pp"),
        singular: pickMorph("singular", "sg"),
        dual: pickMorph("dual", "du"),
        plural: pickMorph("plural", "pl"),
        masculine: pickMorph("masculine", "ms"),
        feminine: pickMorph("feminine", "fn"),
        definite: pickMorph("definite", "df"),
      }
    : null;

  const rawExamples = rawItem.examples ?? rawItem.ex;
  const examples = Array.isArray(rawExamples)
    ? rawExamples.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3)
    : (typeof rawExamples === "string" && rawExamples.trim() ? [rawExamples.trim()] : []);

  const rawSynonyms = rawItem.synonyms ?? rawItem.sy;
  const synonyms = Array.isArray(rawSynonyms)
    ? rawSynonyms.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6)
    : [];

  const verbForms = !isAr && (rawItem.verbForms || rawItem.vf)
    ? (rawItem.verbForms || rawItem.vf)
    : null;

  const entry = normalizeEntry(
    {
      word: clean,
      vocalizedForm,
      lemma,
      pronunciation,
      language: isAr ? "Arabic" : detectTextLanguage(clean),
      direction: isAr ? "rtl" : "ltr",
      partOfSpeech,
      grammarLabel,
      register,
      meaning: meaning || translation,
      translation,
      examples,
      synonyms,
      verbForms,
      arabicMorphology: morphology,
      source: "Mutalaah AI · Page Bundle",
    },
    clean,
    targetLanguage,
  );
  entry.fromPageBundle = true;
  return entry;
}

export function extractUniquePageWords(lines, { targetLanguage = "English", excludeNorm = "", maxWords = 240 } = {}) {
  const inputLines = Array.isArray(lines)
    ? lines.map((l) => String(l || "").replace(/\s+/g, " ").trim()).filter(Boolean)
    : [];
  const localLangSupported = ["English", "Urdu", "Arabic"].includes(String(targetLanguage || "English").trim());
  const uniqueWords = [];
  const seenNorm = new Set();
  if (excludeNorm) seenNorm.add(excludeNorm);

  for (const ln of inputLines) {
    for (const rawTok of ln.split(/\s+/)) {
      const cleaned = cleanWord(rawTok);
      if (!cleaned || !/\p{L}/u.test(cleaned)) continue;
      const norm = normalizeWord(cleaned);
      if (!norm || seenNorm.has(norm)) continue;
      if (localLangSupported && isCommonArabicStopword(cleaned)) continue;
      seenNorm.add(norm);
      uniqueWords.push(cleaned);
      if (uniqueWords.length >= maxWords) break;
    }
    if (uniqueWords.length >= maxWords) break;
  }
  return uniqueWords;
}

export async function tashkeelPageLinesWithAI({
  lines,
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  signal,
}) {
  const inputLines = Array.isArray(lines)
    ? lines.map((l) => String(l || "").replace(/\s+/g, " ").trim())
    : [];
  if (!inputLines.length) return [];

  const BATCH_SIZE = 45;
  const outputLines = [];

  for (let start = 0; start < inputLines.length; start += BATCH_SIZE) {
    const batch = inputLines.slice(start, start + BATCH_SIZE);
    const prevContext = start > 0 ? inputLines.slice(Math.max(0, start - 3), start).join(" ") : "";
    const prompt = `You are a specialist in Classical and Modern Standard Arabic Nahw (النحو), Sarf (الصرف), and editorial book vocalization (الضبط بالشكل التام).
Read the entire page as continuous prose first so you track every sentence across line breaks (فاعل، مفعول، مضاف إليه، نعت، خبر كان/إن، نواصب وجوازم المضارع، والمبني للمجهول), then add accurate Arabic harakat to every word.
${prevContext ? `\nPreceding context (do NOT include in output): ${JSON.stringify(prevContext)}\n` : ""}
Strict rules:
- Return ONLY valid JSON: { "lines": [ ... ] }
- "lines" MUST have the EXACT same length (${batch.length}) and exact line/word order as the input.
- NEVER add, delete, split, merge, or rewrite any word—only add accurate harakat (َ ِ ُ ْ ّ ً ٍ ٌ) on existing words.
- Follow authentic printed Arabic book conventions:
  • Do NOT place a sukun on long-vowel madd letters (ا، ى، و after ضمة، ي after كسرة) or on silent alif-al-fariqah (كانُوا not كانُواْ).
  • Do NOT place a vowel or sukun on the hamzat-wasl alif of ال; put sukun on ل before moon letters (الْكِتَابِ) and shadda on sun letters without sukun on ل (الشَّمْسِ).
  • Place tanwin fath (ً) on the consonant BEFORE the final alif (كِتَابًا، حَسَنًا).
  • Keep punctuation, quotes, and numbers unchanged.

Input lines JSON:
${JSON.stringify(batch)}`;

    const { text: raw } = await callOpenAiTextOrVision({
      prompt,
      apiKey,
      model,
      temperature: 1,
      maxOutputTokens: 6500,
      jsonMode: true,
      requestTag: "tashkil",
      signal,
    });

    const parsed = parseJsonText(raw);
    const returned = Array.isArray(parsed?.lines) ? parsed.lines : [];
    for (let i = 0; i < batch.length; i += 1) {
      const candidate = typeof returned[i] === "string" ? returned[i].trim() : "";
      outputLines.push(candidate || batch[i]);
    }
  }

  return outputLines;
}

export async function translatePageWordsWithAI({
  lines,
  targetWords = null,
  targetLanguage = "English",
  sourceLanguage = "Arabic",
  dialect = "auto",
  bookTitle = "",
  apiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  requestTag = "page-half",
  maxOutputTokens = 28000,
  signal,
}) {
  const inputLines = Array.isArray(lines)
    ? lines.map((l) => String(l || "").replace(/\s+/g, " ").trim()).filter(Boolean)
    : [];
  const rawTargets = Array.isArray(targetWords) && targetWords.length
    ? targetWords.map((w) => cleanWord(w)).filter(Boolean)
    : extractUniquePageWords(inputLines, { targetLanguage, maxWords: 240 });

  // Deduplicate by loose key while preserving exact surface word order
  const uniqueWords = [];
  const seenLoose = new Set();
  for (const w of rawTargets) {
    const lk = arabicLooseKey(w) || normalizeWord(w);
    if (!lk || seenLoose.has(lk)) continue;
    seenLoose.add(lk);
    uniqueWords.push(w);
  }
  if (!uniqueWords.length) return {};

  const pageContext = inputLines.join(" ").slice(0, 3200);
  const needSeparateTranslation = String(targetLanguage || "English").trim() !== "English";
  const indexedWords = uniqueWords.map((w, idx) => [idx, w]);

  const resolvedModel = normalizeAiModel(model);
  const dialectNote = sourceLanguage === "Arabic" || sourceLanguage === "auto"
    ? buildArabicDialectInstruction(dialect, bookTitle)
    : "";
  const wordSchema = needSeparateTranslation
    ? `{"v":"vocalized","l":"lemma","r":"root","pt":"wazn","p":"verb|noun|adjective|adverb|particle|proper noun","g":"Arabic grammar label","reg":"فصحى|عامية شامية|عامية مصرية|اسم علم","m":"contextual English meaning","t":"contextual ${targetLanguage} translation","pa":"الماضي","ps":"المضارع","vn":"المصدر","pl":"الجمع"}`
    : `{"v":"vocalized","l":"lemma","r":"root","pt":"wazn","p":"verb|noun|adjective|adverb|particle|proper noun","g":"Arabic grammar label","reg":"فصحى|عامية شامية|عامية مصرية|اسم علم","m":"contextual English meaning","pa":"الماضي","ps":"المضارع","vn":"المصدر","pl":"الجمع"}`;

  const prompt = `You are a specialist in ${sourceLanguage} literary lexicography, Arabic morphology (الصرف والنحو), and regional Arabic dialects.
${dialectNote ? `${dialectNote}\n` : ""}Read the passage carefully for context, then return a contextual glossary entry for EVERY [index, word] pair in Target Words.
Use the string index ("0", "1", "2", ...) as the JSON key inside "words". Do NOT skip any index.

Passage:
${JSON.stringify(pageContext)}

Target words (${indexedWords.length}):
${JSON.stringify(indexedWords)}

Value format: ${wordSchema}
Rules:
- Interpret EVERY word by its exact role in the passage (including colloquial/dialectal verbs, idioms, and historical proper nouns/places; omit "r" for foreign proper nouns).
- For verbs include "r", "pt", "pa" (الماضي), "ps" (المضارع), "vn" (المصدر) with harakat; omit "pl".
- For nouns/adjectives include "r", "pl" (الجمع) when applicable; omit "pa", "ps", "vn".
- Keep "m"${needSeparateTranslation ? ' and "t"' : ""} concise (2-7 words) and true to the literary/colloquial meaning in this sentence.
- Cover ALL ${indexedWords.length} indices from "0" through "${indexedWords.length - 1}" without stopping early or truncating.
- Omit inapplicable or empty keys.
Never use unescaped double quotes inside string values (use single quotes or «» instead). Return ONLY minified valid RFC-8259 JSON: {"words":{"0":{...},"1":{...}}}`;

  const { text: raw } = await callOpenAiTextOrVision({
    prompt,
    apiKey,
    model: resolvedModel,
    temperature: 0.25,
    maxOutputTokens,
    jsonMode: true,
    allowFallbackModels: false,
    requestTag,
    meta: {
      task: "preload",
      targetWords: uniqueWords,
      context: pageContext,
      sourceLanguage,
      targetLanguage,
      dialect,
    },
    signal,
  });

  const parsed = parseJsonText(raw);
  let container = parsed?.words ?? parsed?.glossary ?? parsed?.entries ?? parsed?.items ?? parsed;
  // If parsed was a single-key wrapper object like {"results": {...}}, unwrap it
  if (
    container
    && !Array.isArray(container)
    && typeof container === "object"
    && Object.keys(container).length === 1
  ) {
    const onlyVal = Object.values(container)[0];
    if (onlyVal && typeof onlyVal === "object" && !onlyVal.m && !onlyVal.meaning && !onlyVal.t && !onlyVal.translation) {
      container = onlyVal;
    }
  }

  // Build reverse lookup from loose key -> exact target word(s) so even word-keyed responses map cleanly
  const targetByLoose = new Map();
  for (const w of uniqueWords) {
    const lk = arabicLooseKey(w);
    if (lk && !targetByLoose.has(lk)) targetByLoose.set(lk, w);
  }

  const wordGlossary = {};

  const storeUnderKey = (keyCandidate, compact, overwrite = false) => {
    const clean = cleanWord(keyCandidate);
    if (!clean) return;
    const nk = normalizeWord(clean);
    const lk = arabicLooseKey(clean);
    if (nk && (overwrite || !wordGlossary[nk])) wordGlossary[nk] = compact;
    if (lk && (overwrite || !wordGlossary[lk])) wordGlossary[lk] = compact;
  };

  const recordItem = (rawKey, rawVal, fallbackIdx = -1) => {
    if (!rawVal || typeof rawVal !== "object") return;

    // Resolve exact target word from numeric index whenever possible (guaranteed 100% cache hit!)
    let mappedTargetWord = "";
    const keyTrim = String(rawKey ?? "").trim();
    const numericKey = /^\d+$/.test(keyTrim)
      ? Number(keyTrim)
      : (Number.isInteger(Number(rawVal.i)) ? Number(rawVal.i)
        : (Number.isInteger(Number(rawVal.idx)) ? Number(rawVal.idx) : fallbackIdx));
    if (Number.isInteger(numericKey) && numericKey >= 0 && numericKey < uniqueWords.length) {
      mappedTargetWord = uniqueWords[numericKey];
    }

    const keyWordStr = !/^\d+$/.test(keyTrim)
      ? keyTrim
      : String(rawVal.w || rawVal.word || rawVal.v || mappedTargetWord || "").trim();
    const effectiveWord = mappedTargetWord || keyWordStr;
    if (!effectiveWord) return;

    const am = rawVal.arabicMorphology && typeof rawVal.arabicMorphology === "object"
      ? rawVal.arabicMorphology
      : (rawVal.am && typeof rawVal.am === "object" ? rawVal.am : {});
    const pick = (shortK, fullK) => String(rawVal[shortK] || rawVal[fullK] || am[fullK] || "").trim();

    const compact = {
      v: String(rawVal.v || rawVal.vocalizedForm || effectiveWord).trim(),
      l: String(rawVal.l || rawVal.lemma || "").trim(),
      pr: String(rawVal.pr || rawVal.pronunciation || "").trim(),
      r: pick("r", "root"),
      pt: pick("pt", "pattern"),
      fm: pick("fm", "form"),
      p: String(rawVal.p || rawVal.partOfSpeech || "").trim(),
      g: String(rawVal.g || rawVal.grammarLabel || "").trim(),
      reg: String(rawVal.reg || rawVal.register || "").trim(),
      m: String(rawVal.m || rawVal.meaning || "").trim(),
      t: String(rawVal.t || rawVal.translation || (!needSeparateTranslation ? (rawVal.m || rawVal.meaning || "") : "")).trim(),
      tn: pick("tn", "tense"),
      md: pick("md", "mood"),
      pe: pick("pe", "person"),
      gd: pick("gd", "gender"),
      nm: pick("nm", "number"),
      cs: pick("cs", "case"),
      dn: pick("dn", "definiteness"),
      pa: pick("pa", "past"),
      ps: pick("ps", "present"),
      im: pick("im", "imperative"),
      vn: pick("vn", "verbalNoun"),
      ap: pick("ap", "activeParticiple"),
      pp: pick("pp", "passiveParticiple"),
      sg: pick("sg", "singular"),
      du: pick("du", "dual"),
      pl: pick("pl", "plural"),
      ms: pick("ms", "masculine"),
      fn: pick("fn", "feminine"),
      df: pick("df", "definite"),
    };
    const rawEx = rawVal.ex ?? rawVal.examples;
    if (Array.isArray(rawEx) && rawEx.length) compact.ex = rawEx.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 2);
    else if (typeof rawEx === "string" && rawEx.trim()) compact.ex = [rawEx.trim()];
    const rawSy = rawVal.sy ?? rawVal.synonyms;
    if (Array.isArray(rawSy) && rawSy.length) compact.sy = rawSy.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3);
    if (rawVal.vf || rawVal.verbForms) compact.vf = rawVal.vf || rawVal.verbForms;

    for (const k of Object.keys(compact)) {
      if (compact[k] === "" || compact[k] === null || compact[k] === undefined) {
        delete compact[k];
      }
    }
    if (!compact.m && !compact.t) return;

    // 1. Primary index: exact original target word from the page (100% match when user taps it!)
    if (mappedTargetWord) {
      storeUnderKey(mappedTargetWord, compact, true);
    }
    // 2. Key returned by model + reverse-matched target word
    if (keyWordStr) {
      storeUnderKey(keyWordStr, compact, !mappedTargetWord);
      const revTarget = targetByLoose.get(arabicLooseKey(keyWordStr));
      if (revTarget) storeUnderKey(revTarget, compact, false);
    }
    // 3. Vocalized form returned by model
    if (compact.v) {
      storeUnderKey(compact.v, compact, false);
    }
  };

  if (Array.isArray(container)) {
    container.forEach((item, idx) => {
      recordItem(item?.i ?? item?.idx ?? item?.w ?? item?.word ?? item?.k ?? "", item, idx);
    });
  } else if (container && typeof container === "object") {
    for (const [rawKey, rawVal] of Object.entries(container)) {
      recordItem(rawKey, rawVal, -1);
    }
  }
  return wordGlossary;
}
