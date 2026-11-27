import { parseSrt } from "./srt.js?v=20261127-page-word-map-v1";
import {
  DEFAULT_GEMINI_MODEL,
  DOCUMENT_LANGUAGES,
  OCR_LANGUAGES,
  TRANSLATION_LANGUAGES,
  cleanWord,
  createFallbackEntry,
  detectTextLanguage,
  dictionaryEntryToCsvRow,
  getSentenceContext,
  getTextDirection,
  isArabicText,
  lookupFreeDictionary,
  lookupLocalEntry,
  lookupWithGemini,
  makeDictionaryId,
  normalizeEntry,
  normalizeWord,
  speakWord,
} from "./vocabulary.js?v=20261127-page-word-map-v1";

const PDFJS_VERSION = "6.5.438";
const PDFJS_LOCAL_URL = "./vendor/pdfjs/pdf.min.mjs";
const PDFJS_LOCAL_WORKER_URL = "./vendor/pdfjs/pdf.worker.min.mjs";
const PDFJS_REMOTE_SOURCES = [
  {
    module: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.mjs`,
    worker: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.mjs`,
    name: "cdnjs",
  },
  {
    module: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`,
    worker: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`,
    name: "jsDelivr",
  },
];
const PDF_SERVER_API = "/api/pdf";
const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const DICTIONARY_STORAGE_KEY = "captionReader.dictionary.v2";
const OCR_STATUS_API = "/api/ocr/status";
const OCR_PROVIDERS_STATUS_API = "/api/ocr/providers/status";
const PAGE_OCR_CONFIDENCE_REREAD_THRESHOLD = 0.78;
const DEFAULT_NUQTA_MODEL = "hf.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF:Q4_K_M";

const state = {
  pdfFile: null,
  mediaFile: null,
  srtFile: null,
  mediaUrl: null,
  pdfUrl: null,
  cues: [],
  activeCueIndex: -1,
  subtitleOffset: 0,
  zoom: 1,
  pdfDocument: null,
  pdfBackend: null,
  serverPdfSession: null,
  serverPdfHash: null,
  serverPageSizes: [],
  currentPage: 1,
  pdfObserver: null,
  pageObserver: null,
  renderingPages: new Map(),
  animationFrame: null,
  pdfjs: null,
  pdfJsSource: null,
  lookupMode: false,
  lookupAvailable: true,
  lookupProvider: "smart",
  documentLanguage: "Arabic",
  translationLanguage: "English",
  textDirection: "auto",
  extractionMode: "page_ocr",
  pageOcrProvider: "auto",
  pageOcrAvailable: false,
  pageOcrStatus: null,
  pageWordMaps: new Map(),
  pageWordMapRequests: new Map(),
  ocrEngine: "nuqta",
  ocrLanguage: "ara+eng",
  nuqtaModel: DEFAULT_NUQTA_MODEL,
  pauseOnLookup: true,
  geminiModel: DEFAULT_GEMINI_MODEL,
  geminiApiKey: "",
  pageText: new Map(),
  ocrCache: new Map(),
  ocrWorker: null,
  ocrWorkerLanguage: null,
  ocrStatusPage: null,
  ocrTapSequence: 0,
  activeWordElement: null,
  activeOcrHighlight: null,
  currentLookupRequest: null,
  currentLookupEntry: null,
  currentLookupContext: null,
  lookupSequence: 0,
  dictionary: [],
  toastTimer: null,
};

const els = {
  setupScreen: document.querySelector("#setupScreen"),
  readerScreen: document.querySelector("#readerScreen"),
  pdfInput: document.querySelector("#pdfInput"),
  videoInput: document.querySelector("#videoInput"),
  srtInput: document.querySelector("#srtInput"),
  pdfPicker: document.querySelector("#pdfPicker"),
  videoPicker: document.querySelector("#videoPicker"),
  srtPicker: document.querySelector("#srtPicker"),
  pdfMeta: document.querySelector("#pdfMeta"),
  videoMeta: document.querySelector("#videoMeta"),
  srtMeta: document.querySelector("#srtMeta"),
  pdfState: document.querySelector("#pdfState"),
  videoState: document.querySelector("#videoState"),
  srtState: document.querySelector("#srtState"),
  setupMessage: document.querySelector("#setupMessage"),
  startButton: document.querySelector("#startButton"),
  backButton: document.querySelector("#backButton"),
  documentName: document.querySelector("#documentName"),
  pageIndicator: document.querySelector("#pageIndicator"),
  pdfScroll: document.querySelector("#pdfScroll"),
  pdfPages: document.querySelector("#pdfPages"),
  pdfStatus: document.querySelector("#pdfStatus"),
  captionOverlay: document.querySelector("#captionOverlay"),
  captionLanguage: document.querySelector("#captionLanguage"),
  captionText: document.querySelector("#captionText"),
  cueTime: document.querySelector("#cueTime"),
  mediaElement: document.querySelector("#mediaElement"),
  mediaName: document.querySelector("#mediaName"),
  seekInput: document.querySelector("#seekInput"),
  currentTimeLabel: document.querySelector("#currentTimeLabel"),
  durationLabel: document.querySelector("#durationLabel"),
  playPauseButton: document.querySelector("#playPauseButton"),
  playIcon: document.querySelector("#playIcon"),
  pauseIcon: document.querySelector("#pauseIcon"),
  backTenButton: document.querySelector("#backTenButton"),
  forwardTenButton: document.querySelector("#forwardTenButton"),
  previousCueButton: document.querySelector("#previousCueButton"),
  nextCueButton: document.querySelector("#nextCueButton"),
  speedSelect: document.querySelector("#speedSelect"),
  zoomOutButton: document.querySelector("#zoomOutButton"),
  zoomInButton: document.querySelector("#zoomInButton"),
  zoomValue: document.querySelector("#zoomValue"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsPanel: document.querySelector("#settingsPanel"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  fontSizeInput: document.querySelector("#fontSizeInput"),
  fontSizeOutput: document.querySelector("#fontSizeOutput"),
  opacityInput: document.querySelector("#opacityInput"),
  opacityOutput: document.querySelector("#opacityOutput"),
  widthInput: document.querySelector("#widthInput"),
  widthOutput: document.querySelector("#widthOutput"),
  offsetMinusButton: document.querySelector("#offsetMinusButton"),
  offsetPlusButton: document.querySelector("#offsetPlusButton"),
  offsetOutput: document.querySelector("#offsetOutput"),
  cueTimingToggle: document.querySelector("#cueTimingToggle"),
  fullscreenButton: document.querySelector("#fullscreenButton"),
  lookupModeButton: document.querySelector("#lookupModeButton"),
  closeLookupModeButton: document.querySelector("#closeLookupModeButton"),
  lookupModeBanner: document.querySelector("#lookupModeBanner"),
  dictionaryButton: document.querySelector("#dictionaryButton"),
  dictionaryCountBadge: document.querySelector("#dictionaryCountBadge"),
  lookupProviderSelect: document.querySelector("#lookupProviderSelect"),
  sourceLanguageSelect: document.querySelector("#sourceLanguageSelect"),
  translationLanguageSelect: document.querySelector("#translationLanguageSelect"),
  textDirectionSelect: document.querySelector("#textDirectionSelect"),
  extractionModeSelect: document.querySelector("#extractionModeSelect"),
  pageOcrProviderSelect: document.querySelector("#pageOcrProviderSelect"),
  testPageOcrButton: document.querySelector("#testPageOcrButton"),
  rescanCurrentPageButton: document.querySelector("#rescanCurrentPageButton"),
  pageOcrStatus: document.querySelector("#pageOcrStatus"),
  ocrEngineSelect: document.querySelector("#ocrEngineSelect"),
  ocrLanguageSelect: document.querySelector("#ocrLanguageSelect"),
  nuqtaModelInput: document.querySelector("#nuqtaModelInput"),
  testNuqtaButton: document.querySelector("#testNuqtaButton"),
  nuqtaStatus: document.querySelector("#nuqtaStatus"),
  geminiApiKeyInput: document.querySelector("#geminiApiKeyInput"),
  toggleApiKeyButton: document.querySelector("#toggleApiKeyButton"),
  geminiModelInput: document.querySelector("#geminiModelInput"),
  testGeminiButton: document.querySelector("#testGeminiButton"),
  geminiStatus: document.querySelector("#geminiStatus"),
  pauseOnLookupToggle: document.querySelector("#pauseOnLookupToggle"),
  dictionaryPanel: document.querySelector("#dictionaryPanel"),
  closeDictionaryButton: document.querySelector("#closeDictionaryButton"),
  dictionarySummary: document.querySelector("#dictionarySummary"),
  dictionarySearchInput: document.querySelector("#dictionarySearchInput"),
  dictionaryFilterSelect: document.querySelector("#dictionaryFilterSelect"),
  dictionaryEmpty: document.querySelector("#dictionaryEmpty"),
  dictionaryList: document.querySelector("#dictionaryList"),
  exportJsonButton: document.querySelector("#exportJsonButton"),
  exportCsvButton: document.querySelector("#exportCsvButton"),
  clearDictionaryButton: document.querySelector("#clearDictionaryButton"),
  lookupBackdrop: document.querySelector("#lookupBackdrop"),
  lookupPanel: document.querySelector("#lookupPanel"),
  lookupWord: document.querySelector("#lookupWord"),
  lookupVocalized: document.querySelector("#lookupVocalized"),
  lookupPronunciation: document.querySelector("#lookupPronunciation"),
  lookupLemma: document.querySelector("#lookupLemma"),
  lookupPartOfSpeech: document.querySelector("#lookupPartOfSpeech"),
  lookupGrammarLabel: document.querySelector("#lookupGrammarLabel"),
  speakLookupButton: document.querySelector("#speakLookupButton"),
  lookupStarButton: document.querySelector("#lookupStarButton"),
  closeLookupButton: document.querySelector("#closeLookupButton"),
  lookupLoading: document.querySelector("#lookupLoading"),
  lookupLoadingTitle: document.querySelector("#lookupLoadingTitle"),
  lookupLoadingDetail: document.querySelector("#lookupLoadingDetail"),
  lookupError: document.querySelector("#lookupError"),
  lookupContent: document.querySelector("#lookupContent"),
  lookupRecognitionSection: document.querySelector("#lookupRecognitionSection"),
  lookupRecognitionProvider: document.querySelector("#lookupRecognitionProvider"),
  lookupRecognitionConfidence: document.querySelector("#lookupRecognitionConfidence"),
  lookupCorrectionInput: document.querySelector("#lookupCorrectionInput"),
  applyCorrectionButton: document.querySelector("#applyCorrectionButton"),
  lookupMeaning: document.querySelector("#lookupMeaning"),
  translationBlock: document.querySelector("#translationBlock"),
  lookupTargetLanguage: document.querySelector("#lookupTargetLanguage"),
  lookupTranslation: document.querySelector("#lookupTranslation"),
  lookupExamplesSection: document.querySelector("#lookupExamplesSection"),
  lookupExamples: document.querySelector("#lookupExamples"),
  lookupArabicMorphologySection: document.querySelector("#lookupArabicMorphologySection"),
  arabicMorphologyGrid: document.querySelector("#arabicMorphologyGrid"),
  lookupVerbFormsSection: document.querySelector("#lookupVerbFormsSection"),
  verbBase: document.querySelector("#verbBase"),
  verbPast: document.querySelector("#verbPast"),
  verbPastParticiple: document.querySelector("#verbPastParticiple"),
  verbPresentParticiple: document.querySelector("#verbPresentParticiple"),
  verbThirdPerson: document.querySelector("#verbThirdPerson"),
  lookupSynonymsSection: document.querySelector("#lookupSynonymsSection"),
  lookupSynonyms: document.querySelector("#lookupSynonyms"),
  lookupContextSection: document.querySelector("#lookupContextSection"),
  lookupContext: document.querySelector("#lookupContext"),
  lookupLocation: document.querySelector("#lookupLocation"),
  lookupSource: document.querySelector("#lookupSource"),
  lookupRetryButton: document.querySelector("#lookupRetryButton"),
  lookupSaveButton: document.querySelector("#lookupSaveButton"),
  toast: document.querySelector("#toast"),
};

function storageGet(key, fallback = null) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable in private or embedded browsing contexts.
  }
}

function sessionGet(key, fallback = "") {
  try {
    return sessionStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function sessionSet(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Session storage is optional for the prototype.
  }
}


function textLanguageCode(value, explicitLanguage = "") {
  const language = explicitLanguage || detectTextLanguage(value);
  if (language === "Arabic") return "ar";
  if (language === "Urdu") return "ur";
  if (language === "Hindi") return "hi";
  return "en";
}

function configuredDirection(value) {
  return state.textDirection === "auto" ? getTextDirection(value) : state.textDirection;
}

function setDirectionalText(element, value, { useReaderPreference = false, language = "" } = {}) {
  if (!element) return;
  const text = String(value ?? "");
  element.textContent = text;
  const detectedLanguage = language || detectTextLanguage(text);
  const direction = useReaderPreference ? configuredDirection(text) : getTextDirection(text);
  element.dir = direction;
  element.lang = textLanguageCode(text, detectedLanguage);
  element.classList.toggle("arabic-text", detectedLanguage === "Arabic" || isArabicText(text));
}

function isArabicEntry(entry) {
  return entry?.language === "Arabic" || isArabicText(entry?.word || entry?.lemma || "");
}

function isVerbEntry(entry) {
  return String(entry?.partOfSpeech || "").toLowerCase() === "verb"
    || /فعل/u.test(String(entry?.grammarLabel || ""));
}

const ARABIC_MORPHOLOGY_FIELDS = [
  ["root", "Root", "الجذر"],
  ["pattern", "Pattern / wazn", "الوزن"],
  ["form", "Derived form", "الباب"],
  ["tense", "Tense / aspect", "الزمن"],
  ["mood", "Mood", "الحالة الإعرابية"],
  ["person", "Person", "الشخص"],
  ["gender", "Gender", "الجنس"],
  ["number", "Number", "العدد"],
  ["case", "Case", "الإعراب"],
  ["definiteness", "Definiteness", "التعريف"],
  ["past", "Past", "الماضي"],
  ["present", "Present", "المضارع"],
  ["imperative", "Imperative", "الأمر"],
  ["verbalNoun", "Verbal noun", "المصدر"],
  ["activeParticiple", "Active participle", "اسم الفاعل"],
  ["passiveParticiple", "Passive participle", "اسم المفعول"],
  ["singular", "Singular", "المفرد"],
  ["dual", "Dual", "المثنى"],
  ["plural", "Plural", "الجمع"],
  ["masculine", "Masculine", "المذكر"],
  ["feminine", "Feminine", "المؤنث"],
  ["definite", "Definite form", "المعرّف"],
];

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatTime(seconds, includeHours = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (includeHours || hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function showToast(message, options = {}) {
  const { duration = 2800, kind = "info", persistent = false } = options;
  clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.dataset.kind = kind;
  els.toast.classList.remove("is-hidden");
  if (!persistent) {
    state.toastTimer = window.setTimeout(() => els.toast.classList.add("is-hidden"), duration);
  }
}

function hideToast() {
  clearTimeout(state.toastTimer);
  els.toast.classList.add("is-hidden");
}

function findCueIndex(time) {
  let low = 0;
  let high = state.cues.length - 1;
  let candidate = -1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const cue = state.cues[mid];
    if (time < cue.start) {
      high = mid - 1;
    } else {
      candidate = mid;
      low = mid + 1;
    }
  }

  if (candidate >= 0 && time <= state.cues[candidate].end) return candidate;
  return -1;
}

function setFile(kind, file) {
  const config = {
    pdf: { picker: els.pdfPicker, meta: els.pdfMeta, state: els.pdfState },
    media: { picker: els.videoPicker, meta: els.videoMeta, state: els.videoState },
    srt: { picker: els.srtPicker, meta: els.srtMeta, state: els.srtState },
  }[kind];

  if (!file) {
    config.picker.classList.remove("has-file");
    config.state.textContent = "Select";
    validateSetup();
    return;
  }

  config.picker.classList.add("has-file");
  config.meta.textContent = `${file.name} · ${formatBytes(file.size)}`;
  config.state.textContent = "Ready";
  validateSetup();
}

function validateSetup() {
  const ready = Boolean(state.pdfFile && state.mediaFile && state.srtFile);
  els.startButton.disabled = !ready;
  els.setupMessage.classList.remove("error");
  els.setupMessage.textContent = ready
    ? "Everything is ready. Your files will be opened locally."
    : "Select all three files to begin.";
}

async function readSrtFile(file) {
  const text = await file.text();
  const cues = parseSrt(text);
  if (!cues.length) throw new Error("No valid subtitle cues were found in that SRT file.");
  return cues;
}

async function loadPdfJs({ allowRemote = true } = {}) {
  if (state.pdfjs) return state.pdfjs;

  const sources = [
    { module: PDFJS_LOCAL_URL, worker: PDFJS_LOCAL_WORKER_URL, name: "bundled" },
    ...(allowRemote ? PDFJS_REMOTE_SOURCES : []),
  ];

  const errors = [];
  for (const source of sources) {
    try {
      const pdfjs = await import(source.module);
      pdfjs.GlobalWorkerOptions.workerSrc = source.worker;
      state.pdfjs = pdfjs;
      state.pdfJsSource = source.name;
      return pdfjs;
    } catch (error) {
      errors.push(`${source.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  throw new Error(`PDF.js could not load${allowRemote ? " from the bundled files or CDNs" : " from the bundled files"}. ${errors.join(" | ")}`);
}

function getPdfPageCount() {
  if (state.pdfBackend === "pdfjs") return state.pdfDocument?.numPages || 0;
  if (state.pdfBackend === "server") return state.serverPageSizes.length;
  return 0;
}

function getPdfPageSize(pageNumber) {
  if (state.pdfBackend === "server") {
    return state.serverPageSizes[pageNumber - 1] || null;
  }
  return null;
}

async function closeServerPdfSession() {
  const sessionId = state.serverPdfSession;
  state.serverPdfSession = null;
  state.serverPdfHash = null;
  state.serverPageSizes = [];
  if (!sessionId) return;
  try {
    await fetch(`${PDF_SERVER_API}/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  } catch {
    // The local server clears temporary sessions when it shuts down.
  }
}

async function openPdfWithLocalServer() {
  const healthResponse = await fetch("/api/health", { cache: "no-store" });
  if (!healthResponse.ok) throw new Error(`Local PDF service returned ${healthResponse.status}.`);

  const formData = new FormData();
  formData.append("pdf", state.pdfFile, state.pdfFile.name);
  els.pdfStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Preparing PDF locally…';

  const response = await fetch(`${PDF_SERVER_API}/open`, {
    method: "POST",
    body: formData,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.detail || `Local PDF service returned ${response.status}.`);
  }
  if (!payload.sessionId || !Array.isArray(payload.pageSizes) || !payload.pageSizes.length) {
    throw new Error("The local PDF service returned an incomplete document response.");
  }

  state.pdfBackend = "server";
  state.serverPdfSession = payload.sessionId;
  state.serverPdfHash = payload.pdfHash || null;
  state.serverPageSizes = payload.pageSizes;
  state.pdfDocument = null;
  state.currentPage = 1;
  return payload;
}

async function openPdfWithPdfJs({ allowRemote = true } = {}) {
  const pdfjs = await loadPdfJs({ allowRemote });
  const pdfData = new Uint8Array(await state.pdfFile.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: pdfData });
  state.pdfDocument = await loadingTask.promise;
  state.pdfBackend = "pdfjs";
  state.serverPdfSession = null;
  state.serverPdfHash = null;
  state.serverPageSizes = [];
  state.currentPage = 1;
  return state.pdfDocument;
}

function releaseObjectUrls() {
  if (state.mediaUrl) URL.revokeObjectURL(state.mediaUrl);
  if (state.pdfUrl) URL.revokeObjectURL(state.pdfUrl);
  state.mediaUrl = null;
  state.pdfUrl = null;
}

async function startSession() {
  els.startButton.disabled = true;
  els.setupMessage.classList.remove("error");
  els.setupMessage.textContent = "Preparing the subtitles, document, and vocabulary tools…";

  try {
    state.cues = await readSrtFile(state.srtFile);
    state.activeCueIndex = -1;
    state.pageText.clear();
    state.ocrCache.clear();
    state.pageWordMaps.clear();
    state.pageWordMapRequests.clear();
    releaseObjectUrls();
    state.mediaUrl = URL.createObjectURL(state.mediaFile);
    state.pdfUrl = URL.createObjectURL(state.pdfFile);

    els.mediaElement.src = state.mediaUrl;
    els.documentName.textContent = state.pdfFile.name;
    els.mediaName.textContent = state.mediaFile.name;
    els.captionText.textContent = "Press play to begin.";
    els.cueTime.textContent = `${state.cues.length} subtitle cues loaded`;

    els.setupScreen.classList.add("is-hidden");
    els.readerScreen.classList.remove("is-hidden");
    await loadPdfDocument();
  } catch (error) {
    els.setupMessage.classList.add("error");
    els.setupMessage.textContent = error instanceof Error ? error.message : "Could not start the session.";
    els.startButton.disabled = false;
  }
}

function setLookupAvailability(available) {
  state.lookupAvailable = available;
  els.lookupModeButton.disabled = !available;
  if (!available) setLookupMode(false);
}

async function loadPdfDocument() {
  els.pdfPages.replaceChildren();
  els.zoomOutButton.disabled = false;
  els.zoomInButton.disabled = false;
  els.pdfStatus.classList.remove("is-hidden");
  els.pdfStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Loading document…';
  els.pageIndicator.textContent = "Loading PDF…";
  setLookupAvailability(true);

  state.pdfObserver?.disconnect();
  state.pageObserver?.disconnect();
  state.renderingPages.clear();
  state.pageText.clear();
  state.pdfDocument?.destroy?.();
  state.pdfDocument = null;
  state.pdfBackend = null;
  await closeServerPdfSession();

  const failures = [];

  // The local PyMuPDF service is the preferred renderer because page-level OCR, persistent
  // word-map caching, and exact-polygon rereading all require a backend PDF session.
  try {
    await openPdfWithLocalServer();
  } catch (error) {
    failures.push(`Local renderer: ${error instanceof Error ? error.message : String(error)}`);
  }

  // A bundled PDF.js copy remains a static-hosting fallback when the local launcher is not used.
  if (!state.pdfBackend) {
    try {
      await openPdfWithPdfJs({ allowRemote: false });
    } catch (error) {
      failures.push(`Bundled PDF.js: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Remote PDF.js is the final display-only fallback. Page word maps are unavailable in this mode.
  if (!state.pdfBackend) {
    try {
      els.pdfStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Loading browser PDF renderer…';
      await openPdfWithPdfJs({ allowRemote: true });
    } catch (error) {
      failures.push(`Remote PDF.js: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const pageCount = getPdfPageCount();
  if (state.pdfBackend && pageCount > 0) {
    els.pdfStatus.classList.add("is-hidden");
    els.pageIndicator.textContent = `Page 1 of ${pageCount}`;
    buildPagePlaceholders();
    const backendLabel = state.pdfBackend === "server" ? "local renderer" : `PDF.js (${state.pdfJsSource})`;
    showToast(`PDF opened with ${backendLabel}.`, { duration: 2600 });
    return;
  }

  setLookupAvailability(false);
  els.zoomOutButton.disabled = true;
  els.zoomInButton.disabled = true;
  els.pdfStatus.classList.add("is-hidden");
  els.pageIndicator.textContent = "PDF could not be rendered";
  const details = failures.join("\n");
  console.error("CaptionReader PDF loading failed", details);

  const errorCard = document.createElement("section");
  errorCard.className = "pdf-error-card";
  const title = document.createElement("h2");
  title.textContent = "The PDF renderer did not start";
  const message = document.createElement("p");
  message.textContent = "Run CaptionReader with start-windows.bat or start-mac-linux.sh. The new launcher starts the local PDF renderer and avoids the blank browser-PDF fallback.";
  const technical = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Technical details";
  const pre = document.createElement("pre");
  pre.textContent = details || "No renderer reported an error message.";
  technical.append(summary, pre);
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "secondary-action pdf-open-external";
  openButton.textContent = "Open the PDF in a new tab";
  openButton.addEventListener("click", () => window.open(state.pdfUrl, "_blank", "noopener"));
  errorCard.append(title, message, technical, openButton);
  els.pdfPages.replaceChildren(errorCard);
  showToast("The PDF could not be rendered. Open Technical details for the exact cause.", { duration: 7000, kind: "warning" });
}

function createPagePlaceholder(pageNumber) {
  const placeholder = document.createElement("div");
  placeholder.className = "page-placeholder";
  placeholder.textContent = `Page ${pageNumber}`;
  return placeholder;
}

function pruneRenderedPages(centerPage, keepRadius = 4) {
  for (const wrapper of els.pdfPages.querySelectorAll(".pdf-page[data-rendered='true']")) {
    const pageNumber = Number(wrapper.dataset.pageNumber);
    if (!Number.isFinite(pageNumber) || Math.abs(pageNumber - centerPage) <= keepRadius) continue;
    wrapper.replaceChildren(createPagePlaceholder(pageNumber));
    wrapper.dataset.rendered = "false";
    wrapper.dataset.hasText = "unknown";
    wrapper.classList.remove("has-native-text", "needs-ocr");
    state.pageText.delete(pageNumber);
    state.pdfObserver?.observe(wrapper);
  }
}

function buildPagePlaceholders() {
  const pageCount = getPdfPageCount();
  if (!state.pdfBackend || pageCount < 1) return;
  state.pdfObserver?.disconnect();
  state.pageObserver?.disconnect();
  state.renderingPages.clear();
  state.pageText.clear();
  els.pdfPages.replaceChildren();

  const fragment = document.createDocumentFragment();

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const wrapper = document.createElement("article");
    wrapper.className = "pdf-page";
    wrapper.dataset.pageNumber = String(pageNumber);
    wrapper.dataset.pageLabel = `Page ${pageNumber}`;
    wrapper.dataset.hasText = "unknown";
    wrapper.dataset.rendered = "false";

    const size = getPdfPageSize(pageNumber);
    const ratio = size?.width && size?.height ? size.width / size.height : 1 / 1.414;
    wrapper.style.aspectRatio = `${ratio}`;
    wrapper.addEventListener("click", handlePdfPageClick);
    wrapper.appendChild(createPagePlaceholder(pageNumber));
    fragment.appendChild(wrapper);
  }

  els.pdfPages.appendChild(fragment);

  const renderVisiblePage = (wrapper) => {
    const pageNumber = Number(wrapper.dataset.pageNumber);
    if (Number.isFinite(pageNumber)) void renderPdfPage(pageNumber, wrapper);
  };

  if ("IntersectionObserver" in window) {
    state.pdfObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) renderVisiblePage(entry.target);
        }
      },
      { root: els.pdfScroll, rootMargin: "1000px 0px", threshold: 0.01 },
    );

    state.pageObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (!visible.length) return;
        const page = Number(visible[0].target.dataset.pageNumber);
        if (!Number.isFinite(page)) return;
        state.currentPage = page;
        els.pageIndicator.textContent = `Page ${page} of ${pageCount}`;
        if (state.lookupMode && pageOcrModeEnabled()) void prefetchPageWordMaps(page);
        window.requestAnimationFrame(() => pruneRenderedPages(page));
      },
      { root: els.pdfScroll, threshold: [0.15, 0.4, 0.7] },
    );

    for (const page of els.pdfPages.children) {
      state.pdfObserver.observe(page);
      state.pageObserver.observe(page);
    }
  } else {
    for (const page of [...els.pdfPages.children].slice(0, 3)) renderVisiblePage(page);
  }

  // Render page 1 explicitly. This prevents a white document area in browsers that delay
  // IntersectionObserver callbacks while the reader screen is being revealed.
  const firstPage = els.pdfPages.querySelector(".pdf-page[data-page-number='1']");
  if (firstPage) renderVisiblePage(firstPage);

  refreshLookupLayerState();
}

function splitWordMatches(text) {
  const pattern = /[\p{L}\p{M}\p{N}]+(?:[’'\-][\p{L}\p{M}\p{N}]+)*/gu;
  return [...String(text || "").matchAll(pattern)];
}

function createNativeWordLayer(pageNumber, textContent, viewport, wrapper) {
  const layer = document.createElement("div");
  layer.className = "word-layer native-word-layer";
  layer.dataset.pageNumber = String(pageNumber);
  layer.setAttribute("aria-label", `Clickable words on page ${pageNumber}`);

  const textItems = textContent.items.filter((item) => typeof item?.str === "string" && item.str.trim());
  const pageText = textItems.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
  state.pageText.set(pageNumber, pageText);

  const measureCanvas = document.createElement("canvas");
  const measureContext = measureCanvas.getContext("2d");
  let wordCount = 0;

  for (const item of textItems) {
    const matches = splitWordMatches(item.str);
    if (!matches.length) continue;

    const transform = state.pdfjs.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.max(7, Math.hypot(transform[2], transform[3]));
    const angle = Math.atan2(transform[1], transform[0]);
    const itemWidth = Math.max(fontHeight * 0.45, Math.abs(item.width * viewport.scale));
    const left = transform[4];
    const top = transform[5] - fontHeight;
    const itemDirection = item.dir === "rtl" || isArabicText(item.str) ? "rtl" : "ltr";

    if (measureContext) {
      measureContext.font = `${fontHeight}px "Noto Naskh Arabic", "Noto Sans Arabic", sans-serif`;
      measureContext.direction = itemDirection;
    }
    const measuredTotal = measureContext?.measureText(item.str).width || Math.max(1, item.str.length);
    const widthScale = itemWidth / Math.max(1, measuredTotal);

    for (const match of matches) {
      const rawWord = match[0];
      const word = cleanWord(rawWord);
      if (!word) continue;
      const prefix = item.str.slice(0, match.index || 0);
      const prefixWidth = (measureContext?.measureText(prefix).width || prefix.length) * widthScale;
      const measuredWordWidth = (measureContext?.measureText(rawWord).width || rawWord.length) * widthScale;
      const wordLeft = itemDirection === "rtl"
        ? left + itemWidth - prefixWidth - measuredWordWidth
        : left + prefixWidth;
      const hit = document.createElement("button");
      hit.type = "button";
      hit.className = "word-hit";
      hit.dataset.word = word;
      hit.dataset.pageNumber = String(pageNumber);
      hit.dataset.direction = itemDirection;
      hit.dir = itemDirection;
      hit.lang = isArabicText(word) ? "ar" : "en";
      hit.setAttribute("aria-label", `Look up ${word}`);
      hit.style.left = `${wordLeft}px`;
      hit.style.top = `${top - fontHeight * 0.08}px`;
      hit.style.width = `${Math.max(5, measuredWordWidth)}px`;
      hit.style.height = `${fontHeight * 1.2}px`;
      if (Math.abs(angle) > 0.001) {
        hit.style.transform = `rotate(${angle}rad)`;
        hit.style.transformOrigin = "0 0";
      }
      hit.addEventListener("click", handleNativeWordClick);
      layer.appendChild(hit);
      wordCount += 1;
    }
  }

  wrapper.dataset.hasText = wordCount > 0 ? "true" : "false";
  wrapper.classList.toggle("has-native-text", wordCount > 0);
  wrapper.classList.toggle("needs-ocr", wordCount === 0);

  if (wordCount === 0) {
    const hint = document.createElement("div");
    hint.className = "page-ocr-hint";
    hint.innerHTML = '<span>OCR</span> Tap a printed word to scan this page';
    layer.appendChild(hint);
  }

  layer.classList.toggle("is-active", state.lookupMode && (state.extractionMode === "pdf_text" || state.extractionMode === "auto"));
  return layer;
}

function createServerWordLayer(pageNumber, textData, cssScale, wrapper) {
  const layer = document.createElement("div");
  layer.className = "word-layer native-word-layer";
  layer.dataset.pageNumber = String(pageNumber);
  layer.setAttribute("aria-label", `Clickable words on page ${pageNumber}`);

  const pageText = String(textData?.text || "").replace(/\s+/g, " ").trim();
  state.pageText.set(pageNumber, pageText);
  let wordCount = 0;

  for (const item of Array.isArray(textData?.words) ? textData.words : []) {
    const word = cleanWord(item.text);
    if (!word) continue;
    const x0 = Number(item.x0);
    const y0 = Number(item.y0);
    const x1 = Number(item.x1);
    const y1 = Number(item.y1);
    if (![x0, y0, x1, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) continue;

    const direction = isArabicText(word) ? "rtl" : "ltr";
    const hit = document.createElement("button");
    hit.type = "button";
    hit.className = "word-hit";
    hit.dataset.word = word;
    hit.dataset.pageNumber = String(pageNumber);
    hit.dataset.direction = direction;
    hit.dir = direction;
    hit.lang = direction === "rtl" ? "ar" : "en";
    hit.setAttribute("aria-label", `Look up ${word}`);
    hit.style.left = `${x0 * cssScale}px`;
    hit.style.top = `${y0 * cssScale}px`;
    hit.style.width = `${Math.max(5, (x1 - x0) * cssScale)}px`;
    hit.style.height = `${Math.max(8, (y1 - y0) * cssScale)}px`;
    hit.addEventListener("click", handleNativeWordClick);
    layer.appendChild(hit);
    wordCount += 1;
  }

  wrapper.dataset.hasText = wordCount > 0 ? "true" : "false";
  wrapper.classList.toggle("has-native-text", wordCount > 0);
  wrapper.classList.toggle("needs-ocr", wordCount === 0);

  if (wordCount === 0) {
    const hint = document.createElement("div");
    hint.className = "page-ocr-hint";
    hint.innerHTML = '<span>OCR</span> Tap a printed word to scan this page';
    layer.appendChild(hint);
  }

  layer.classList.toggle("is-active", state.lookupMode && (state.extractionMode === "pdf_text" || state.extractionMode === "auto"));
  return layer;
}

function getPageOcrLanguageHints() {
  const languageCodes = {
    Arabic: "ar",
    English: "en",
    Hindi: "hi",
    Urdu: "ur",
    Bengali: "bn",
    Tamil: "ta",
    Malayalam: "ml",
    Telugu: "te",
    Kannada: "kn",
    Marathi: "mr",
    Gujarati: "gu",
    Punjabi: "pa",
    Spanish: "es",
    French: "fr",
    German: "de",
    Portuguese: "pt",
  };
  const primary = languageCodes[state.documentLanguage] || "ar";
  return [...new Set([primary, "ar", "en"])];
}

function pageOcrModeEnabled() {
  return state.extractionMode === "page_ocr" || state.extractionMode === "auto";
}

function resetPageWordMaps() {
  state.pageWordMaps.clear();
  state.pageWordMapRequests.clear();
  document.querySelectorAll(".page-ocr-word-layer, .page-word-map-status").forEach((element) => element.remove());
  document.querySelectorAll(".pdf-page").forEach((page) => {
    delete page.dataset.pageOcr;
  });
  refreshLookupLayerState();
}

function getPageWrapper(pageNumber) {
  return els.pdfPages.querySelector(`.pdf-page[data-page-number="${pageNumber}"]`);
}

function setPageWordMapStatus(wrapper, kind, message) {
  if (!wrapper) return;
  let badge = wrapper.querySelector(".page-word-map-status");
  if (!badge) {
    badge = document.createElement("div");
    badge.className = "page-word-map-status";
    badge.setAttribute("role", "status");
    wrapper.appendChild(badge);
  }
  badge.dataset.kind = kind;
  badge.textContent = message;
  badge.classList.toggle("is-hidden", !message);
}

function normalizeMapPolygon(word) {
  const polygon = Array.isArray(word?.polygon) ? word.polygon : [];
  if (polygon.length >= 3) {
    return polygon.map((point) => ({
      x: clampNumber(Number(point?.x || 0), 0, 1),
      y: clampNumber(Number(point?.y || 0), 0, 1),
    }));
  }
  const box = word?.bboxRatio || {};
  const x0 = clampNumber(Number(box.x0 || 0), 0, 1);
  const y0 = clampNumber(Number(box.y0 || 0), 0, 1);
  const x1 = clampNumber(Number(box.x1 || x0), x0, 1);
  const y1 = clampNumber(Number(box.y1 || y0), y0, 1);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function polygonBounds(polygon) {
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const first = polygon[current];
    const second = polygon[previous];
    const deltaY = second.y - first.y;
    const safeDeltaY = Math.abs(deltaY) < 1e-9 ? (deltaY < 0 ? -1e-9 : 1e-9) : deltaY;
    const intersects = ((first.y > y) !== (second.y > y))
      && (x < ((second.x - first.x) * (y - first.y)) / safeDeltaY + first.x);
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToBounds(x, y, bounds) {
  const dx = x < bounds.x0 ? bounds.x0 - x : x > bounds.x1 ? x - bounds.x1 : 0;
  const dy = y < bounds.y0 ? bounds.y0 - y : y > bounds.y1 ? y - bounds.y1 : 0;
  return Math.hypot(dx, dy);
}

function findPageOcrWordAtPoint(wordMap, xRatio, yRatio) {
  const candidates = [];
  for (const word of wordMap?.words || []) {
    const polygon = normalizeMapPolygon(word);
    const bounds = polygonBounds(polygon);
    const area = Math.max(1e-9, (bounds.x1 - bounds.x0) * (bounds.y1 - bounds.y0));
    if (pointInPolygon(xRatio, yRatio, polygon)
      || (bounds.x0 <= xRatio && xRatio <= bounds.x1 && bounds.y0 <= yRatio && yRatio <= bounds.y1)) {
      candidates.push({ word, area, distance: 0 });
      continue;
    }
    candidates.push({ word, area, distance: distanceToBounds(xRatio, yRatio, bounds) });
  }
  const exact = candidates.filter((candidate) => candidate.distance === 0).sort((a, b) => a.area - b.area);
  if (exact.length) return exact[0].word;
  const nearest = candidates.sort((a, b) => a.distance - b.distance)[0];
  return nearest && nearest.distance <= 0.022 ? nearest.word : null;
}

function showOcrHighlightPolygon(wrapper, polygon) {
  state.activeOcrHighlight?.remove();
  const normalized = normalizeMapPolygon({ polygon });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("ocr-polygon-highlight");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  shape.setAttribute("points", normalized.map((point) => `${point.x * 1000},${point.y * 1000}`).join(" "));
  svg.appendChild(shape);
  wrapper.appendChild(svg);
  state.activeOcrHighlight = svg;
}

function handlePageOcrWordClick(event) {
  if (!state.lookupMode) return;
  event.preventDefault();
  event.stopPropagation();
  const hit = event.currentTarget;
  const wrapper = hit.closest(".pdf-page");
  const word = hit.pageOcrWord;
  if (!wrapper || !word) return;
  void selectPageOcrWord(wrapper, Number(wrapper.dataset.pageNumber), word);
}

function renderPageWordMapLayer(pageNumber, wordMap, wrapper = getPageWrapper(pageNumber)) {
  if (!wrapper || wrapper.dataset.rendered !== "true") return;
  if (wordMap?.text) state.pageText.set(pageNumber, String(wordMap.text).replace(/\s+/g, " ").trim());
  wrapper.querySelector(".page-ocr-word-layer")?.remove();

  const layer = document.createElement("div");
  layer.className = "word-layer page-ocr-word-layer";
  layer.dataset.pageNumber = String(pageNumber);
  layer.setAttribute("aria-label", `Cloud OCR word map on page ${pageNumber}`);

  for (const word of wordMap?.words || []) {
    const text = cleanWord(word.text);
    if (!text) continue;
    const polygon = normalizeMapPolygon(word);
    const bounds = polygonBounds(polygon);
    const hit = document.createElement("button");
    hit.type = "button";
    hit.className = "word-hit page-ocr-word-hit";
    hit.dataset.word = text;
    hit.dataset.pageNumber = String(pageNumber);
    hit.dataset.confidence = String(Number(word.confidence || 0));
    hit.lang = isArabicText(text) ? "ar" : "en";
    hit.dir = isArabicText(text) ? "rtl" : "ltr";
    hit.setAttribute("aria-label", `Look up ${text}`);
    hit.style.left = `${bounds.x0 * 100}%`;
    hit.style.top = `${bounds.y0 * 100}%`;
    hit.style.width = `${Math.max(0.35, (bounds.x1 - bounds.x0) * 100)}%`;
    hit.style.height = `${Math.max(0.55, (bounds.y1 - bounds.y0) * 100)}%`;
    hit.pageOcrWord = { ...word, text, polygon, bboxRatio: bounds };
    hit.addEventListener("click", handlePageOcrWordClick);
    layer.appendChild(hit);
  }

  wrapper.appendChild(layer);
  wrapper.dataset.pageOcr = "ready";
  setPageWordMapStatus(wrapper, "ready", `${wordMap.wordCount || wordMap.words?.length || 0} words mapped`);
  refreshLookupLayerState();
}

async function ensurePageWordMap(pageNumber, wrapper = getPageWrapper(pageNumber), { force = false, silent = false } = {}) {
  if (!state.serverPdfSession) throw new Error("Page OCR requires the local CaptionReader server.");
  if (!pageOcrModeEnabled()) return null;

  if (!force && state.pageWordMaps.has(pageNumber)) {
    const existing = state.pageWordMaps.get(pageNumber);
    renderPageWordMapLayer(pageNumber, existing, wrapper);
    return existing;
  }

  const requestKey = `${pageNumber}:${state.pageOcrProvider}:${getPageOcrLanguageHints().join(",")}`;
  if (!force && state.pageWordMapRequests.has(requestKey)) {
    return state.pageWordMapRequests.get(requestKey);
  }

  if (!silent) setPageWordMapStatus(wrapper, "loading", "Preparing word selection…");
  const task = (async () => {
    const response = await fetch(
      `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}/word-map`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: state.pageOcrProvider,
          language_hints: getPageOcrLanguageHints(),
          force,
          merge_arabic_fragments: true,
        }),
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(readApiError(payload, `Page OCR failed with status ${response.status}.`));
      error.kind = payload?.detail?.kind || "page-ocr";
      throw error;
    }
    state.pageOcrAvailable = true;
    state.pageWordMaps.set(pageNumber, payload);
    if (payload.text) state.pageText.set(pageNumber, String(payload.text).replace(/\s+/g, " ").trim());
    renderPageWordMapLayer(pageNumber, payload, getPageWrapper(pageNumber) || wrapper);
    return payload;
  })();

  state.pageWordMapRequests.set(requestKey, task);
  try {
    return await task;
  } catch (error) {
    state.pageOcrAvailable = false;
    const pageWrapper = getPageWrapper(pageNumber) || wrapper;
    if (pageWrapper) {
      pageWrapper.dataset.pageOcr = "error";
      setPageWordMapStatus(pageWrapper, "error", "Page OCR unavailable");
    }
    throw error;
  } finally {
    state.pageWordMapRequests.delete(requestKey);
  }
}

async function rereadPageOcrWordWithTesseract(pageNumber, word) {
  const wrapper = getPageWrapper(pageNumber);
  const canvas = wrapper?.querySelector("canvas");
  if (!canvas) return { text: cleanWord(word.text), provider: null };

  const bounds = word.bboxRatio || polygonBounds(normalizeMapPolygon(word));
  const sourceX0 = clampNumber(bounds.x0 * canvas.width, 0, canvas.width);
  const sourceY0 = clampNumber(bounds.y0 * canvas.height, 0, canvas.height);
  const sourceX1 = clampNumber(bounds.x1 * canvas.width, sourceX0, canvas.width);
  const sourceY1 = clampNumber(bounds.y1 * canvas.height, sourceY0, canvas.height);
  const sourceWidth = Math.max(1, sourceX1 - sourceX0);
  const sourceHeight = Math.max(1, sourceY1 - sourceY0);
  const padX = Math.max(14, Math.round(sourceWidth * 0.35));
  const padY = Math.max(14, Math.round(sourceHeight * 0.45));
  const x0 = Math.max(0, Math.floor(sourceX0 - padX));
  const y0 = Math.max(0, Math.floor(sourceY0 - padY));
  const x1 = Math.min(canvas.width, Math.ceil(sourceX1 + padX));
  const y1 = Math.min(canvas.height, Math.ceil(sourceY1 + padY));

  const crop = document.createElement("canvas");
  crop.width = Math.max(1, x1 - x0);
  crop.height = Math.max(1, y1 - y0);
  const context = crop.getContext("2d", { alpha: false });
  if (!context) return { text: cleanWord(word.text), provider: null };
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, crop.width, crop.height);
  context.drawImage(canvas, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);

  state.ocrStatusPage = pageNumber;
  const worker = await getOcrWorker(state.ocrLanguage);
  const singleWordMode = window.Tesseract?.PSM?.SINGLE_WORD ?? "8";
  const result = await recognizeWithOcrMode(worker, crop, singleWordMode);
  const text = cleanWord(result.data?.text || "");
  return {
    text: text || cleanWord(word.text),
    provider: text ? "Tesseract.js exact polygon reread" : null,
  };
}

async function rereadPageOcrWord(pageNumber, word) {
  const confidence = normalizeOcrConfidence(word?.confidence) ?? 0;
  if (confidence >= PAGE_OCR_CONFIDENCE_REREAD_THRESHOLD || state.ocrEngine === "none") {
    return { text: cleanWord(word.text), provider: null };
  }
  if (state.ocrEngine === "tesseract") {
    return rereadPageOcrWordWithTesseract(pageNumber, word);
  }
  if (state.ocrEngine === "gemini" && !state.geminiApiKey) {
    return { text: cleanWord(word.text), provider: null, skipped: "Gemini key not configured" };
  }

  const response = await fetch(
    `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}/reread-word`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bbox_ratio: word.bboxRatio || polygonBounds(normalizeMapPolygon(word)),
        provider: state.ocrEngine,
        gemini_api_key: ["smart", "gemini"].includes(state.ocrEngine) ? state.geminiApiKey : null,
        gemini_model: state.geminiModel,
        nuqta_model: state.nuqtaModel,
        padding_ratio: 0.32,
      }),
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(readApiError(payload, "The low-confidence word could not be reread."));
  return { text: cleanWord(payload.text) || cleanWord(word.text), provider: payload.provider || null };
}

async function selectPageOcrWord(wrapper, pageNumber, word) {
  clearActiveWordHighlight();
  showOcrHighlightPolygon(wrapper, normalizeMapPolygon(word));
  const wordMap = state.pageWordMaps.get(pageNumber) || {};
  let selectedText = cleanWord(word.text);
  let rereadProvider = null;

  let rereadFailed = false;
  if ((normalizeOcrConfidence(word.confidence) ?? 0) < PAGE_OCR_CONFIDENCE_REREAD_THRESHOLD) {
    showToast("The page OCR confidence is low. Rereading the exact word crop…", { persistent: true });
    try {
      const reread = await rereadPageOcrWord(pageNumber, word);
      selectedText = reread.text || selectedText;
      rereadProvider = reread.provider;
    } catch (error) {
      rereadFailed = true;
      showToast(`${error instanceof Error ? error.message : "Rereading failed."} Using the page OCR result.`, { duration: 5000, kind: "warning" });
    }
  }

  if (!rereadFailed) hideToast();
  const context = getSentenceContext(wordMap.text || state.pageText.get(pageNumber) || "", selectedText);
  const providerLabel = wordMap.providerLabel || wordMap.provider || "Page OCR";
  const confidence = normalizeOcrConfidence(word.confidence);
  beginWordLookup({
    word: selectedText,
    originalWord: cleanWord(word.text),
    pageNumber,
    context,
    extractionSource: rereadProvider ? `${providerLabel} → ${rereadProvider}` : providerLabel,
    ocrProvider: providerLabel,
    ocrConfidence: confidence,
    polygon: normalizeMapPolygon(word),
  });
}

async function prefetchPageWordMaps(centerPage) {
  if (!state.lookupMode || !pageOcrModeEnabled() || !state.serverPdfSession) return;
  const pageCount = getPdfPageCount();
  const pages = [centerPage, centerPage + 1].filter((page) => page >= 1 && page <= pageCount);
  for (const pageNumber of pages) {
    try {
      await ensurePageWordMap(pageNumber, getPageWrapper(pageNumber), { silent: pageNumber !== centerPage });
    } catch (error) {
      if (pageNumber === centerPage && state.extractionMode === "page_ocr") {
        showToast(error instanceof Error ? error.message : "Page OCR is unavailable.", { duration: 6500, kind: "warning" });
      }
      break;
    }
  }
}

async function decodeImageBlob(blob) {
  if ("createImageBitmap" in window) {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close?.(),
    };
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function renderServerPdfPage(pageNumber, wrapper) {
  const pageSize = getPdfPageSize(pageNumber);
  if (!state.serverPdfSession || !pageSize?.width || !pageSize?.height) {
    throw new Error("The local PDF page metadata is unavailable.");
  }

  const availableWidth = Math.max(280, Math.min(1100, els.pdfPages.clientWidth || 280));
  const cssScale = (availableWidth / pageSize.width) * state.zoom;
  const viewportWidth = pageSize.width * cssScale;
  const viewportHeight = pageSize.height * cssScale;
  const outputScale = Math.min(window.devicePixelRatio || 1, 1.75);
  const renderScale = Math.min(4, Math.max(0.25, cssScale * outputScale));
  const baseUrl = `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}`;

  wrapper.style.width = `${viewportWidth}px`;
  wrapper.style.height = `${viewportHeight}px`;
  wrapper.style.aspectRatio = "auto";
  wrapper.style.marginInline = "auto";

  const imagePromise = fetch(`${baseUrl}?scale=${encodeURIComponent(renderScale.toFixed(3))}`, { cache: "force-cache" });
  const textPromise = fetch(`${baseUrl}/text`, { cache: "force-cache" })
    .then(async (response) => (response.ok ? response.json() : { text: "", words: [] }))
    .catch(() => ({ text: "", words: [] }));

  const [imageResponse, textData] = await Promise.all([imagePromise, textPromise]);
  if (!imageResponse.ok) {
    const payload = await imageResponse.json().catch(() => ({}));
    throw new Error(payload.detail || `The local renderer returned ${imageResponse.status}.`);
  }

  const decoded = await decodeImageBlob(await imageResponse.blob());
  try {
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-canvas";
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    canvas.style.width = `${viewportWidth}px`;
    canvas.style.height = `${viewportHeight}px`;

    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas rendering is not supported in this browser.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);

    const wordLayer = createServerWordLayer(pageNumber, textData, cssScale, wrapper);
    wrapper.replaceChildren(canvas, wordLayer);
  } finally {
    decoded.release();
  }
}

async function renderPdfJsPage(pageNumber, wrapper) {
  if (!state.pdfDocument) throw new Error("PDF.js document is unavailable.");
  const page = await state.pdfDocument.getPage(pageNumber);
  const unscaled = page.getViewport({ scale: 1 });
  const availableWidth = Math.max(280, Math.min(1100, els.pdfPages.clientWidth || 280));
  const cssScale = (availableWidth / unscaled.width) * state.zoom;
  const viewport = page.getViewport({ scale: cssScale });
  const outputScale = Math.min(window.devicePixelRatio || 1, 1.75);

  wrapper.style.width = `${viewport.width}px`;
  wrapper.style.height = `${viewport.height}px`;
  wrapper.style.aspectRatio = "auto";
  wrapper.style.marginInline = "auto";

  const canvas = document.createElement("canvas");
  canvas.className = "pdf-canvas";
  canvas.width = Math.floor(viewport.width * outputScale);
  canvas.height = Math.floor(viewport.height * outputScale);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;

  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas rendering is not supported in this browser.");

  const textPromise = page.getTextContent().catch(() => ({ items: [] }));
  await page.render({
    canvasContext: context,
    viewport,
    transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0],
  }).promise;

  const textContent = await textPromise;
  const wordLayer = createNativeWordLayer(pageNumber, textContent, viewport, wrapper);
  wrapper.replaceChildren(canvas, wordLayer);
}

function showPageRenderError(wrapper, pageNumber, error) {
  const panel = document.createElement("div");
  panel.className = "page-render-error";
  const title = document.createElement("strong");
  title.textContent = `Page ${pageNumber} could not be rendered`;
  const detail = document.createElement("span");
  detail.textContent = error instanceof Error ? error.message : String(error);
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry page";
  retry.addEventListener("click", () => {
    wrapper.dataset.rendered = "false";
    wrapper.replaceChildren(createPagePlaceholder(pageNumber));
    void renderPdfPage(pageNumber, wrapper);
  });
  panel.append(title, detail, retry);
  wrapper.replaceChildren(panel);
  wrapper.dataset.hasText = "false";
}

async function renderPdfPage(pageNumber, wrapper) {
  if (!state.pdfBackend || wrapper.dataset.rendered === "true") return;
  if (state.renderingPages.has(pageNumber)) return state.renderingPages.get(pageNumber);

  const renderPromise = (async () => {
    try {
      if (state.pdfBackend === "server") await renderServerPdfPage(pageNumber, wrapper);
      else await renderPdfJsPage(pageNumber, wrapper);
      wrapper.dataset.rendered = "true";
      const cachedWordMap = state.pageWordMaps.get(pageNumber);
      if (cachedWordMap) renderPageWordMapLayer(pageNumber, cachedWordMap, wrapper);
      else if (state.lookupMode && pageOcrModeEnabled() && state.serverPdfSession) {
        void ensurePageWordMap(pageNumber, wrapper, { silent: true }).catch(() => {});
      }
      state.pdfObserver?.unobserve(wrapper);
    } catch (error) {
      console.error(`CaptionReader failed to render page ${pageNumber}`, error);
      showPageRenderError(wrapper, pageNumber, error);
      wrapper.dataset.rendered = "error";
    } finally {
      state.renderingPages.delete(pageNumber);
    }
  })();

  state.renderingPages.set(pageNumber, renderPromise);
  return renderPromise;
}

function rerenderPdfAtZoom() {
  if (!state.pdfBackend) return;
  const currentScrollRatio = els.pdfScroll.scrollTop / Math.max(1, els.pdfScroll.scrollHeight - els.pdfScroll.clientHeight);
  state.ocrCache.clear();
  buildPagePlaceholders();
  requestAnimationFrame(() => {
    els.pdfScroll.scrollTop = currentScrollRatio * Math.max(0, els.pdfScroll.scrollHeight - els.pdfScroll.clientHeight);
  });
}

function refreshLookupLayerState() {
  document.querySelectorAll(".pdf-page").forEach((page) => {
    const pageMapLayer = page.querySelector(".page-ocr-word-layer");
    const pageMapActive = state.lookupMode && pageOcrModeEnabled() && Boolean(pageMapLayer);
    const nativeLayerActive = state.lookupMode && (
      state.extractionMode === "pdf_text"
      || (state.extractionMode === "auto" && !pageMapLayer)
    );
    page.querySelectorAll(".page-ocr-word-layer").forEach((layer) => layer.classList.toggle("is-active", pageMapActive));
    page.querySelectorAll(".native-word-layer").forEach((layer) => layer.classList.toggle("is-active", nativeLayerActive));
    page.classList.toggle("lookup-enabled", state.lookupMode);
  });
}

function setLookupMode(enabled) {
  const next = Boolean(enabled && state.lookupAvailable);
  state.lookupMode = next;
  els.lookupModeButton.classList.toggle("is-active", next);
  els.lookupModeButton.setAttribute("aria-pressed", String(next));
  els.lookupModeBanner.classList.toggle("is-hidden", !next);
  refreshLookupLayerState();
  if (next) {
    els.settingsPanel.classList.add("is-hidden");
    els.dictionaryPanel.classList.add("is-hidden");
    if (pageOcrModeEnabled() && state.serverPdfSession) {
      showToast("Preparing a cached word map for this page. After it is ready, taps use exact OCR polygons.", { duration: 4200 });
      void prefetchPageWordMaps(state.currentPage);
    } else {
      showToast("Tap an Arabic or English word to look it up.", { duration: 3200 });
    }
  } else {
    clearActiveWordHighlight();
  }
}

function clearActiveWordHighlight() {
  state.activeWordElement?.classList.remove("is-selected");
  state.activeWordElement = null;
  state.activeOcrHighlight?.remove();
  state.activeOcrHighlight = null;
}

function handleNativeWordClick(event) {
  if (!state.lookupMode) return;
  event.preventDefault();
  event.stopPropagation();
  const hit = event.currentTarget;
  const wrapper = hit.closest(".pdf-page");
  if (state.extractionMode === "tap_ocr" && wrapper) {
    runOcrAtPoint(wrapper, event.clientX, event.clientY);
    return;
  }

  const word = cleanWord(hit.dataset.word);
  const pageNumber = Number(hit.dataset.pageNumber);
  if (!word) return;

  clearActiveWordHighlight();
  state.activeWordElement = hit;
  hit.classList.add("is-selected");
  const pageText = state.pageText.get(pageNumber) || "";
  const context = getSentenceContext(pageText, word);
  const directionLabel = hit.dataset.direction === "rtl" ? " · RTL" : "";
  beginWordLookup({ word, pageNumber, context, extractionSource: `PDF text layer${directionLabel}` });
}

async function loadTesseract() {
  if (window.Tesseract?.createWorker) return window.Tesseract;
  const existing = document.querySelector(`script[src="${TESSERACT_URL}"]`);
  if (existing) {
    await new Promise((resolve, reject) => {
      if (window.Tesseract?.createWorker) return resolve();
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("OCR library failed to load.")), { once: true });
    });
    return window.Tesseract;
  }

  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TESSERACT_URL;
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("OCR library failed to load. Check the internet connection."));
    document.head.appendChild(script);
  });

  if (!window.Tesseract?.createWorker) throw new Error("OCR is not available in this browser.");
  return window.Tesseract;
}

async function terminateOcrWorker() {
  const worker = state.ocrWorker;
  state.ocrWorker = null;
  state.ocrWorkerLanguage = null;
  state.ocrStatusPage = null;
  if (worker?.terminate) {
    try {
      await worker.terminate();
    } catch {
      // The worker may already have stopped while the page was closing.
    }
  }
}

async function getOcrWorker(language) {
  const Tesseract = await loadTesseract();
  if (state.ocrWorker && state.ocrWorkerLanguage === language) return state.ocrWorker;

  await terminateOcrWorker();
  showToast(`Loading ${language.includes("ara") ? "Arabic " : ""}OCR language data…`, { persistent: true });

  const worker = await Tesseract.createWorker(language, Tesseract.OEM?.LSTM_ONLY ?? 1, {
    logger(message) {
      const pageLabel = state.ocrStatusPage ? ` page ${state.ocrStatusPage}` : "";
      if (message.status === "recognizing text") {
        const percent = Math.round((message.progress || 0) * 100);
        showToast(`Scanning${pageLabel} with OCR · ${percent}%`, { persistent: true });
      } else if (message.status) {
        showToast(`OCR${pageLabel} · ${message.status}`, { persistent: true });
      }
    },
  });

  await worker.setParameters({
    tessedit_pageseg_mode: Tesseract.PSM?.AUTO ?? "3",
    preserve_interword_spaces: "1",
    user_defined_dpi: "300",
  });

  state.ocrWorker = worker;
  state.ocrWorkerLanguage = language;
  return worker;
}

function flattenOcrWords(data) {
  if (Array.isArray(data?.words)) return data.words;
  const words = [];
  for (const block of data?.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        words.push(...(line.words || []));
      }
    }
  }
  return words;
}

function getOcrBox(word) {
  const box = word?.bbox || word?.boundingBox || word?.box;
  if (!box) return null;
  const x0 = Number(box.x0 ?? box.left ?? box.x ?? 0);
  const y0 = Number(box.y0 ?? box.top ?? box.y ?? 0);
  const x1 = Number(box.x1 ?? box.right ?? x0 + (box.width || 0));
  const y1 = Number(box.y1 ?? box.bottom ?? y0 + (box.height || 0));
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return { x0, y0, x1, y1 };
}

function hasReadableOcrCharacters(value) {
  return /[\p{L}\p{N}]/u.test(String(value || ""));
}

function getOcrConfidence(word) {
  const confidence = Number(word?.confidence ?? word?.conf ?? word?.certainty ?? 0);
  return Number.isFinite(confidence) ? confidence : 0;
}

function normalizeOcrCandidates(words) {
  return (Array.isArray(words) ? words : [])
    .map((item) => {
      const rawText = item?.text || item?.symbols?.map((symbol) => symbol.text).join("") || "";
      const text = cleanWord(rawText);
      return { item, box: getOcrBox(item), text, confidence: getOcrConfidence(item) };
    })
    .filter((candidate) => candidate.box && candidate.text && hasReadableOcrCharacters(candidate.text))
    .filter((candidate) => {
      const letters = [...normalizeWord(candidate.text).replace(/[^\p{L}\p{N}]/gu, "")];
      return !(letters.length <= 2 && letters.length > 0 && new Set(letters).size === 1);
    });
}

function scoreOcrCandidate(candidate, x, y, surface, { preferArabic = false } = {}) {
  const width = Math.max(1, Number(surface?.width || 1));
  const height = Math.max(1, Number(surface?.height || 1));
  const centerX = (candidate.box.x0 + candidate.box.x1) / 2;
  const centerY = (candidate.box.y0 + candidate.box.y1) / 2;
  const distanceRatio = Math.hypot(centerX - x, centerY - y) / Math.hypot(width, height);
  const inside = x >= candidate.box.x0 && x <= candidate.box.x1 && y >= candidate.box.y0 && y <= candidate.box.y1;
  const letterCount = (candidate.text.match(/\p{L}/gu) || []).length;
  const normalizedLetters = normalizeWord(candidate.text).replace(/[^\p{L}\p{N}]/gu, "");
  const repeatedShortToken = normalizedLetters.length <= 2 && new Set([...normalizedLetters]).size <= 1;

  let score = candidate.confidence;
  score += Math.min(letterCount, 8) * 2;
  score -= distanceRatio * 80;
  if (inside) score += 24;
  if (preferArabic && isArabicText(candidate.text)) score += 18;
  if (preferArabic && !isArabicText(candidate.text)) score -= 12;
  if (letterCount <= 1) score -= 18;
  if (repeatedShortToken) score -= 14;
  return score;
}

function findOcrWordAtPoint(words, x, y, surface, { thresholdRatio = 0.055, preferArabic = false } = {}) {
  const normalized = normalizeOcrCandidates(words);
  if (!normalized.length) return null;

  const width = Math.max(1, Number(surface?.width || 1));
  const height = Math.max(1, Number(surface?.height || 1));
  const padding = Math.max(5, width * 0.004);
  const contained = normalized
    .filter(({ box }) => x >= box.x0 - padding && x <= box.x1 + padding && y >= box.y0 - padding && y <= box.y1 + padding)
    .map((candidate) => ({ ...candidate, score: scoreOcrCandidate(candidate, x, y, surface, { preferArabic }) }))
    .sort((a, b) => b.score - a.score);
  if (contained.length) return contained[0];

  const ranked = normalized
    .map((candidate) => {
      const centerX = (candidate.box.x0 + candidate.box.x1) / 2;
      const centerY = (candidate.box.y0 + candidate.box.y1) / 2;
      return {
        ...candidate,
        distance: Math.hypot(centerX - x, centerY - y),
        score: scoreOcrCandidate(candidate, x, y, surface, { preferArabic }),
      };
    })
    .sort((a, b) => b.score - a.score);

  const threshold = Math.max(width, height) * thresholdRatio;
  return ranked[0]?.distance <= threshold ? ranked[0] : null;
}

function expandOcrBox(box, canvas) {
  const width = Math.max(1, box.x1 - box.x0);
  const height = Math.max(1, box.y1 - box.y0);
  const padX = Math.max(4, width * 0.08);
  const padY = Math.max(4, height * 0.12);
  return {
    x0: Math.max(0, box.x0 - padX),
    y0: Math.max(0, box.y0 - padY),
    x1: Math.min(canvas.width, box.x1 + padX),
    y1: Math.min(canvas.height, box.y1 + padY),
  };
}

function showOcrHighlight(wrapper, canvas, box) {
  state.activeOcrHighlight?.remove();
  const paddedBox = expandOcrBox(box, canvas);
  const highlight = document.createElement("div");
  highlight.className = "ocr-highlight";
  highlight.style.left = `${(paddedBox.x0 / canvas.width) * 100}%`;
  highlight.style.top = `${(paddedBox.y0 / canvas.height) * 100}%`;
  highlight.style.width = `${((paddedBox.x1 - paddedBox.x0) / canvas.width) * 100}%`;
  highlight.style.height = `${((paddedBox.y1 - paddedBox.y0) / canvas.height) * 100}%`;
  wrapper.appendChild(highlight);
  state.activeOcrHighlight = highlight;
}

function clampNumber(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeOcrConfidence(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? clampNumber(numeric, 0, 1) : null;
}

function formatOcrConfidence(value) {
  const confidence = normalizeOcrConfidence(value);
  return confidence === null ? "" : `${Math.round(confidence * 100)}% confidence`;
}

function createFocusedOcrCrop(canvas, tapX, tapY, offsetX = 0, offsetY = 0) {
  const cropWidth = Math.round(Math.min(canvas.width, Math.max(160, Math.min(520, canvas.width * 0.18))));
  const cropHeight = Math.round(Math.min(canvas.height, Math.max(100, Math.min(280, canvas.height * 0.08))));
  const centerX = clampNumber(tapX + offsetX, cropWidth / 2, canvas.width - cropWidth / 2);
  const centerY = clampNumber(tapY + offsetY, cropHeight / 2, canvas.height - cropHeight / 2);
  const x0 = Math.round(centerX - cropWidth / 2);
  const y0 = Math.round(centerY - cropHeight / 2);

  // A white margin prevents nearby artwork or a crop edge from changing Tesseract's
  // segmentation of a short Arabic word. This is especially important for textbook
  // cards where the word sits directly below an illustration.
  const padding = Math.round(Math.max(12, Math.min(32, cropHeight * 0.1)));
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = cropWidth + padding * 2;
  cropCanvas.height = cropHeight + padding * 2;
  const context = cropCanvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new Error("The browser could not prepare the focused OCR region.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
  context.drawImage(canvas, x0, y0, cropWidth, cropHeight, padding, padding, cropWidth, cropHeight);

  return {
    canvas: cropCanvas,
    x0,
    y0,
    padding,
    sourceWidth: cropWidth,
    sourceHeight: cropHeight,
    tapX: tapX - x0 + padding,
    tapY: tapY - y0 + padding,
  };
}

function mapFocusedOcrCandidate(candidate, crop) {
  return {
    ...candidate,
    box: {
      x0: crop.x0 + candidate.box.x0 - crop.padding,
      y0: crop.y0 + candidate.box.y0 - crop.padding,
      x1: crop.x0 + candidate.box.x1 - crop.padding,
      y1: crop.y0 + candidate.box.y1 - crop.padding,
    },
  };
}

function selectBestFocusedCandidate(words, crop, originalX, originalY, canvas, preferArabic) {
  const direct = findOcrWordAtPoint(words, crop.tapX, crop.tapY, crop.canvas, {
    thresholdRatio: 0.22,
    preferArabic,
  });
  const candidates = normalizeOcrCandidates(words)
    .map((candidate) => mapFocusedOcrCandidate(candidate, crop))
    .map((candidate) => ({
      ...candidate,
      score: scoreOcrCandidate(candidate, originalX, originalY, canvas, { preferArabic }),
    }))
    .sort((a, b) => b.score - a.score);

  if (direct) {
    const mapped = mapFocusedOcrCandidate(direct, crop);
    mapped.score = scoreOcrCandidate(mapped, originalX, originalY, canvas, { preferArabic });
    return mapped;
  }
  return candidates[0] || null;
}

async function recognizeWithOcrMode(worker, image, pageSegmentationMode) {
  await worker.setParameters({
    tessedit_pageseg_mode: pageSegmentationMode,
    preserve_interword_spaces: "1",
    user_defined_dpi: "300",
  });
  return worker.recognize(image, {}, { text: true, blocks: true });
}

async function recognizeFocusedWord(worker, canvas, x, y, pageNumber) {
  const Tesseract = window.Tesseract;
  const sparseTextMode = Tesseract?.PSM?.SPARSE_TEXT ?? "11";
  const sparseTextOsdMode = Tesseract?.PSM?.SPARSE_TEXT_OSD ?? "12";
  const preferArabic = state.documentLanguage === "Arabic" || state.ocrLanguage.includes("ara");
  const probe = createFocusedOcrCrop(canvas, x, y);
  const offsetX = probe.sourceWidth * 0.1;
  const fineOffsetY = probe.sourceHeight * 0.15;
  const wideOffsetY = probe.sourceHeight * 0.185;
  const variants = [
    [0, 0],
    [0, -fineOffsetY],
    [0, fineOffsetY],
    [0, -wideOffsetY],
    [0, wideOffsetY],
    [-offsetX, 0],
    [offsetX, 0],
  ];
  let best = null;
  let combinedText = "";
  let finished = false;

  for (let index = 0; index < variants.length && !finished; index += 1) {
    const [dx, dy] = variants[index];
    const crop = index === 0 ? probe : createFocusedOcrCrop(canvas, x, y, dx, dy);
    const modes = [sparseTextMode, sparseTextOsdMode];

    for (let modeIndex = 0; modeIndex < modes.length; modeIndex += 1) {
      showToast(
        index === 0 && modeIndex === 0
          ? `Scanning around the selected word on page ${pageNumber}…`
          : "Refining the Arabic word boundary…",
        { persistent: true },
      );

      let result;
      try {
        result = await recognizeWithOcrMode(worker, crop.canvas, modes[modeIndex]);
      } catch (error) {
        // Some Tesseract builds omit OSD support. Sparse-text OCR still remains available.
        if (modeIndex === 0) throw error;
        continue;
      }

      const text = String(result.data?.text || "").replace(/\s+/g, " ").trim();
      if (text) combinedText = `${combinedText} ${text}`.trim();
      const candidate = selectBestFocusedCandidate(flattenOcrWords(result.data), crop, x, y, canvas, preferArabic);
      if (candidate && (!best || candidate.score > best.score)) best = candidate;

      const readableLetters = (candidate?.text.match(/\p{L}/gu) || []).length;
      if (candidate && candidate.confidence >= 88 && candidate.score >= 120 && readableLetters >= 3) {
        finished = true;
        break;
      }
    }
  }

  if (!best || best.confidence < 68 || best.score < 105) return null;
  return { match: best, text: combinedText };
}

async function runLegacyTesseractAtPoint(wrapper, clientX, clientY) {
  const pageNumber = Number(wrapper.dataset.pageNumber);
  const canvas = wrapper.querySelector("canvas");
  if (!canvas) {
    showToast("This page has not finished rendering yet.", { kind: "warning" });
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const x = clampNumber((clientX - rect.left) * (canvas.width / rect.width), 0, canvas.width);
  const y = clampNumber((clientY - rect.top) * (canvas.height / rect.height), 0, canvas.height);
  const tapSequence = ++state.ocrTapSequence;
  const preferArabic = state.documentLanguage === "Arabic" || state.ocrLanguage.includes("ara");
  const focusCellX = Math.round(x / Math.max(12, canvas.width * 0.015));
  const focusCellY = Math.round(y / Math.max(12, canvas.height * 0.015));
  const focusCacheKey = `focus-v2:${pageNumber}:${state.ocrLanguage}:${canvas.width}x${canvas.height}:${focusCellX}:${focusCellY}`;
  const pageCacheKey = `page-v2:${pageNumber}:${state.ocrLanguage}:${canvas.width}x${canvas.height}`;

  clearActiveWordHighlight();
  state.ocrStatusPage = pageNumber;
  showToast("Preparing focused OCR for the selected word…", { persistent: true });

  try {
    const worker = await getOcrWorker(state.ocrLanguage);
    if (tapSequence !== state.ocrTapSequence) return;

    let focused = state.ocrCache.get(focusCacheKey);
    if (!focused) {
      focused = await recognizeFocusedWord(worker, canvas, x, y, pageNumber);
      if (focused) state.ocrCache.set(focusCacheKey, focused);
    }

    if (tapSequence !== state.ocrTapSequence) return;
    if (focused?.match) {
      showOcrHighlight(wrapper, canvas, focused.match.box);
      const context = getSentenceContext(focused.text, focused.match.text);
      hideToast();
      beginWordLookup({
        word: focused.match.text,
        pageNumber,
        context,
        extractionSource: isArabicText(focused.match.text) ? "Focused on-device Arabic OCR" : "Focused on-device OCR",
      });
      return;
    }

    showToast("The focused scan missed the word. Checking the full page…", { persistent: true });
    let cached = state.ocrCache.get(pageCacheKey);
    if (!cached) {
      const autoMode = window.Tesseract?.PSM?.AUTO ?? "3";
      const result = await recognizeWithOcrMode(worker, canvas, autoMode);
      cached = {
        words: flattenOcrWords(result.data),
        text: String(result.data?.text || "").replace(/\s+/g, " ").trim(),
      };
      state.ocrCache.set(pageCacheKey, cached);
    }

    if (tapSequence !== state.ocrTapSequence) return;
    const match = findOcrWordAtPoint(cached.words, x, y, canvas, { thresholdRatio: 0.075, preferArabic });
    if (!match) {
      showToast("The scan could not isolate that word. Tap directly on the middle of the Arabic letters; the app will rescan only that small area.", { duration: 6200, kind: "warning" });
      return;
    }

    showOcrHighlight(wrapper, canvas, match.box);
    const context = getSentenceContext(cached.text, match.text);
    hideToast();
    beginWordLookup({
      word: match.text,
      pageNumber,
      context,
      extractionSource: isArabicText(match.text) ? "On-device Arabic OCR" : "On-device OCR",
    });
  } catch (error) {
    if (tapSequence !== state.ocrTapSequence) return;
    showToast(error instanceof Error ? error.message : "OCR could not read this page.", { duration: 6000, kind: "error" });
  }
}


function showOcrHighlightRatio(wrapper, bboxRatio) {
  state.activeOcrHighlight?.remove();
  const x0 = clampNumber(Number(bboxRatio?.x0 || 0), 0, 1);
  const y0 = clampNumber(Number(bboxRatio?.y0 || 0), 0, 1);
  const x1 = clampNumber(Number(bboxRatio?.x1 || 0), x0, 1);
  const y1 = clampNumber(Number(bboxRatio?.y1 || 0), y0, 1);
  const highlight = document.createElement("div");
  highlight.className = "ocr-highlight";
  highlight.style.left = `${x0 * 100}%`;
  highlight.style.top = `${y0 * 100}%`;
  highlight.style.width = `${Math.max(0.5, (x1 - x0) * 100)}%`;
  highlight.style.height = `${Math.max(0.5, (y1 - y0) * 100)}%`;
  wrapper.appendChild(highlight);
  state.activeOcrHighlight = highlight;
}

function readApiError(payload, fallbackMessage) {
  const detail = payload?.detail;
  if (typeof detail === "string" && detail) return detail;
  if (detail && typeof detail === "object") {
    return detail.message || detail.setup || fallbackMessage;
  }
  return payload?.message || fallbackMessage;
}

async function runServerArabicOcrAtPoint(wrapper, clientX, clientY) {
  const pageNumber = Number(wrapper.dataset.pageNumber);
  const canvas = wrapper.querySelector("canvas");
  if (!canvas) throw new Error("This page has not finished rendering yet.");
  if (!state.serverPdfSession) throw new Error("The local PDF service is not active for this document.");

  const rect = canvas.getBoundingClientRect();
  const xRatio = clampNumber((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  const yRatio = clampNumber((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
  const cellX = Math.round(xRatio * 200);
  const cellY = Math.round(yRatio * 250);
  const cacheKey = `arabic-vlm-v2:${pageNumber}:${state.ocrEngine}:${state.nuqtaModel}:${state.geminiModel}:${cellX}:${cellY}`;
  const tapSequence = ++state.ocrTapSequence;

  clearActiveWordHighlight();
  showToast(
    state.ocrEngine === "gemini"
      ? "Isolating the complete Arabic word for Gemini Vision…"
      : "Grouping all Arabic letter parts, then reading the complete word…",
    { persistent: true },
  );

  let result = state.ocrCache.get(cacheKey);
  if (!result) {
    const response = await fetch(
      `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}/ocr-word`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          x_ratio: xRatio,
          y_ratio: yRatio,
          provider: state.ocrEngine,
          gemini_api_key: ["smart", "gemini"].includes(state.ocrEngine) ? state.geminiApiKey : null,
          gemini_model: state.geminiModel,
          nuqta_model: state.nuqtaModel,
        }),
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(readApiError(payload, `Arabic OCR failed with status ${response.status}.`));
      error.allowLegacyFallback = payload?.detail?.fallback === "tesseract";
      error.setupMessage = payload?.detail?.setup || "";
      throw error;
    }
    result = payload;
    state.ocrCache.set(cacheKey, result);
  }

  if (tapSequence !== state.ocrTapSequence) return true;
  const word = cleanWord(result?.text || "");
  if (!word) throw new Error("The Arabic OCR provider returned an empty word.");
  showOcrHighlightRatio(wrapper, result.bboxRatio);
  const pageText = state.pageText.get(pageNumber) || "";
  const context = getSentenceContext(pageText, word);
  hideToast();
  beginWordLookup({
    word,
    pageNumber,
    context,
    extractionSource: `${result.provider || "Arabic OCR"} · grouped word crop`,
  });
  return true;
}

async function runOcrAtPoint(wrapper, clientX, clientY) {
  if (["tesseract", "none"].includes(state.ocrEngine) || !state.serverPdfSession) {
    await runLegacyTesseractAtPoint(wrapper, clientX, clientY);
    return;
  }

  try {
    await runServerArabicOcrAtPoint(wrapper, clientX, clientY);
  } catch (error) {
    if (state.ocrEngine === "smart") {
      const reason = error instanceof Error ? error.message : "Nuqta/Gemini was unavailable.";
      showToast(`${reason} Falling back to legacy browser OCR…`, { persistent: true, kind: "warning" });
      await runLegacyTesseractAtPoint(wrapper, clientX, clientY);
      return;
    }
    const message = error instanceof Error ? error.message : "Arabic OCR could not read the selected word.";
    showToast(message, { duration: 7000, kind: "error" });
  }
}

async function handlePdfPageClick(event) {
  if (!state.lookupMode) return;
  if (event.target instanceof Element && event.target.closest(".word-hit")) return;
  const wrapper = event.currentTarget;
  const pageNumber = Number(wrapper.dataset.pageNumber);
  const canvas = wrapper.querySelector("canvas");
  if (!Number.isFinite(pageNumber) || !canvas) {
    showToast("This page is still rendering.", { kind: "warning" });
    return;
  }

  if (pageOcrModeEnabled() && state.serverPdfSession) {
    try {
      const wordMap = await ensurePageWordMap(pageNumber, wrapper);
      const rect = canvas.getBoundingClientRect();
      const xRatio = clampNumber((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const yRatio = clampNumber((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      const match = findPageOcrWordAtPoint(wordMap, xRatio, yRatio);
      if (match) {
        await selectPageOcrWord(wrapper, pageNumber, match);
        return;
      }
      if (state.extractionMode === "page_ocr") {
        showToast("No mapped word was found at that point. Tap closer to the printed word or rescan the page from settings.", { duration: 5200, kind: "warning" });
        return;
      }
    } catch (error) {
      if (state.extractionMode === "page_ocr") {
        showToast(error instanceof Error ? error.message : "Page OCR is unavailable.", { duration: 6500, kind: "error" });
        return;
      }
      showToast("Page OCR is unavailable. Trying the next configured selection method…", { duration: 3400, kind: "warning" });
    }
  }

  if (state.extractionMode === "pdf_text") {
    showToast("No embedded PDF word hitbox was found at that point.", { kind: "warning" });
    return;
  }

  if (wrapper.dataset.hasText === "unknown") {
    showToast("The page is still preparing its text layer. Try again in a moment.", { kind: "warning" });
    return;
  }

  await runOcrAtPoint(wrapper, event.clientX, event.clientY);
}

function updateCaption() {
  const mediaTime = els.mediaElement.currentTime || 0;
  const subtitleTime = mediaTime - state.subtitleOffset;
  const cueIndex = findCueIndex(subtitleTime);

  if (cueIndex !== state.activeCueIndex) {
    state.activeCueIndex = cueIndex;
    if (cueIndex >= 0) {
      const cue = state.cues[cueIndex];
      const language = detectTextLanguage(cue.text);
      setDirectionalText(els.captionText, cue.text, { useReaderPreference: true, language });
      els.captionLanguage.textContent = language === "Arabic" ? "AR · RTL" : language === "English" ? "SRT · EN" : "SRT";
      els.captionOverlay.dataset.direction = configuredDirection(cue.text);
      els.cueTime.textContent = `${formatTime(cue.start, true)} → ${formatTime(cue.end, true)}`;
    } else {
      setDirectionalText(els.captionText, els.mediaElement.paused ? "Press play to continue." : "…");
      els.captionLanguage.textContent = "SRT";
      els.captionOverlay.dataset.direction = "ltr";
      els.cueTime.textContent = `${state.cues.length} subtitle cues`;
    }
  }

  const duration = els.mediaElement.duration;
  els.currentTimeLabel.textContent = formatTime(mediaTime, duration >= 3600);
  if (Number.isFinite(duration) && duration > 0) {
    els.seekInput.max = String(duration);
    if (!els.seekInput.matches(":active")) els.seekInput.value = String(mediaTime);
  }
}

function animationLoop() {
  updateCaption();
  if (!els.mediaElement.paused && !els.mediaElement.ended) {
    state.animationFrame = requestAnimationFrame(animationLoop);
  }
}

async function togglePlayback() {
  if (els.mediaElement.paused || els.mediaElement.ended) {
    try {
      await els.mediaElement.play();
    } catch {
      els.captionText.textContent = "Playback was blocked. Tap play again.";
    }
  } else {
    els.mediaElement.pause();
  }
}

function syncPlayButton() {
  const playing = !els.mediaElement.paused && !els.mediaElement.ended;
  els.playIcon.classList.toggle("is-hidden", playing);
  els.pauseIcon.classList.toggle("is-hidden", !playing);
  els.playPauseButton.setAttribute("aria-label", playing ? "Pause" : "Play");
  cancelAnimationFrame(state.animationFrame);
  if (playing) state.animationFrame = requestAnimationFrame(animationLoop);
  else updateCaption();
}

function seekBy(seconds) {
  const duration = Number.isFinite(els.mediaElement.duration) ? els.mediaElement.duration : Infinity;
  els.mediaElement.currentTime = Math.max(0, Math.min(duration, els.mediaElement.currentTime + seconds));
  updateCaption();
}

function seekToCue(direction) {
  if (!state.cues.length) return;
  const time = els.mediaElement.currentTime - state.subtitleOffset;
  let index;

  if (direction < 0) {
    index = state.cues.findLastIndex((cue) => cue.start < time - 0.15);
    if (index < 0) index = 0;
  } else {
    index = state.cues.findIndex((cue) => cue.start > time + 0.15);
    if (index < 0) index = state.cues.length - 1;
  }

  els.mediaElement.currentTime = Math.max(0, state.cues[index].start + state.subtitleOffset);
  updateCaption();
}

function updateOffset(delta) {
  state.subtitleOffset = Math.round((state.subtitleOffset + delta) * 100) / 100;
  state.subtitleOffset = Math.max(-30, Math.min(30, state.subtitleOffset));
  els.offsetOutput.textContent = `${state.subtitleOffset >= 0 ? "+" : ""}${state.subtitleOffset.toFixed(2)} s`;
  storageSet("captionReader.subtitleOffset", String(state.subtitleOffset));
  state.activeCueIndex = -2;
  updateCaption();
}

function applyFontSize(value) {
  const safe = Math.max(16, Math.min(42, Number(value)));
  document.documentElement.style.setProperty("--caption-font-size", `${safe}px`);
  els.fontSizeOutput.textContent = `${safe} px`;
  storageSet("captionReader.fontSize", String(safe));
}

function applyOpacity(value) {
  const safe = Math.max(25, Math.min(100, Number(value)));
  document.documentElement.style.setProperty("--caption-opacity", String(safe / 100));
  els.opacityOutput.textContent = `${safe}%`;
  storageSet("captionReader.opacity", String(safe));
}

function applyCaptionWidth(value) {
  const safe = Math.max(320, Math.min(1100, Number(value)));
  document.documentElement.style.setProperty("--caption-width", `${safe}px`);
  els.widthOutput.textContent = `${safe} px`;
  storageSet("captionReader.width", String(safe));
}

function populatePreferenceSelects() {
  els.sourceLanguageSelect.replaceChildren();
  for (const language of DOCUMENT_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language.value;
    option.textContent = language.label;
    els.sourceLanguageSelect.appendChild(option);
  }

  els.translationLanguageSelect.replaceChildren();
  for (const language of TRANSLATION_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language;
    option.textContent = language;
    els.translationLanguageSelect.appendChild(option);
  }

  els.ocrLanguageSelect.replaceChildren();
  for (const language of OCR_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language.value;
    option.textContent = language.label;
    els.ocrLanguageSelect.appendChild(option);
  }
}

function applySettingsFromStorage() {
  const fontSize = Number(storageGet("captionReader.fontSize", "24"));
  const opacity = Number(storageGet("captionReader.opacity", "82"));
  const width = Number(storageGet("captionReader.width", "820"));
  const offset = Number(storageGet("captionReader.subtitleOffset", "0"));

  state.lookupProvider = storageGet("captionReader.lookupProvider", "smart");
  state.documentLanguage = storageGet("captionReader.documentLanguage", "Arabic");
  state.translationLanguage = storageGet("captionReader.translationLanguage", "English");
  state.textDirection = storageGet("captionReader.textDirection", "auto");
  state.extractionMode = storageGet("captionReader.extractionMode", "page_ocr");
  if (state.extractionMode === "ocr") state.extractionMode = "tap_ocr";
  state.pageOcrProvider = storageGet("captionReader.pageOcrProvider", "auto");
  const ocrArchitectureVersion = storageGet("captionReader.ocrArchitectureVersion", "");
  state.ocrEngine = storageGet("captionReader.ocrEngine", "nuqta");
  if (ocrArchitectureVersion !== "page-word-map-v1") {
    state.extractionMode = "page_ocr";
    state.pageOcrProvider = "auto";
    state.ocrEngine = "nuqta";
    storageSet("captionReader.extractionMode", state.extractionMode);
    storageSet("captionReader.pageOcrProvider", state.pageOcrProvider);
    storageSet("captionReader.ocrEngine", state.ocrEngine);
    storageSet("captionReader.ocrArchitectureVersion", "page-word-map-v1");
  }
  state.ocrLanguage = storageGet("captionReader.ocrLanguage", "ara+eng");
  state.nuqtaModel = storageGet("captionReader.nuqtaModel", DEFAULT_NUQTA_MODEL);
  state.pauseOnLookup = storageGet("captionReader.pauseOnLookup", "true") !== "false";
  state.geminiModel = storageGet("captionReader.geminiModel", DEFAULT_GEMINI_MODEL);
  state.geminiApiKey = sessionGet("captionReader.geminiApiKey", "");

  els.fontSizeInput.value = String(fontSize);
  els.opacityInput.value = String(opacity);
  els.widthInput.value = String(width);
  state.subtitleOffset = Number.isFinite(offset) ? offset : 0;

  els.lookupProviderSelect.value = state.lookupProvider;
  els.sourceLanguageSelect.value = state.documentLanguage;
  els.translationLanguageSelect.value = state.translationLanguage;
  els.textDirectionSelect.value = state.textDirection;
  els.extractionModeSelect.value = state.extractionMode;
  els.pageOcrProviderSelect.value = state.pageOcrProvider;
  els.ocrEngineSelect.value = state.ocrEngine;
  els.ocrLanguageSelect.value = state.ocrLanguage;
  els.nuqtaModelInput.value = state.nuqtaModel;
  els.pauseOnLookupToggle.checked = state.pauseOnLookup;
  els.geminiModelInput.value = state.geminiModel;
  els.geminiApiKeyInput.value = state.geminiApiKey;
  updateGeminiOptionState();

  applyFontSize(fontSize);
  applyOpacity(opacity);
  applyCaptionWidth(width);
  els.offsetOutput.textContent = `${state.subtitleOffset >= 0 ? "+" : ""}${state.subtitleOffset.toFixed(2)} s`;
}

function updateGeminiOptionState() {
  const hasKey = Boolean(state.geminiApiKey);
  const lookupOption = els.lookupProviderSelect.querySelector('option[value="gemini"]');
  const rereadOption = els.ocrEngineSelect.querySelector('option[value="gemini"]');
  if (lookupOption) lookupOption.disabled = !hasKey;
  if (rereadOption) rereadOption.disabled = !hasKey;

  if (!hasKey && state.lookupProvider === "gemini") {
    state.lookupProvider = "smart";
    els.lookupProviderSelect.value = state.lookupProvider;
    storageSet("captionReader.lookupProvider", state.lookupProvider);
  }
  if (!hasKey && state.ocrEngine === "gemini") {
    state.ocrEngine = "nuqta";
    els.ocrEngineSelect.value = state.ocrEngine;
    storageSet("captionReader.ocrEngine", state.ocrEngine);
  }
}

function applyLookupCorrection() {
  if (!state.currentLookupContext) return;
  const corrected = cleanWord(els.lookupCorrectionInput.value);
  if (!corrected) {
    showToast("Enter a readable corrected word first.", { kind: "warning" });
    return;
  }
  if (normalizeWord(corrected) === normalizeWord(state.currentLookupContext.word)) {
    els.applyCorrectionButton.disabled = true;
    return;
  }
  const previousSource = state.currentLookupContext.extractionSource || "OCR";
  void beginWordLookup({
    ...state.currentLookupContext,
    word: corrected,
    originalWord: state.currentLookupContext.originalWord || state.currentLookupContext.word,
    extractionSource: `${previousSource} · manually corrected`,
    ocrConfidence: null,
  });
}

function loadDictionary() {
  try {
    const parsed = JSON.parse(storageGet(DICTIONARY_STORAGE_KEY, "[]"));
    state.dictionary = Array.isArray(parsed)
      ? parsed.map((item) => ({ ...item, ...normalizeEntry(item, item.word, item.targetLanguage || "English") }))
      : [];
  } catch {
    state.dictionary = [];
  }
  renderDictionary();
}

function persistDictionary() {
  storageSet(DICTIONARY_STORAGE_KEY, JSON.stringify(state.dictionary));
  renderDictionary();
}

function findSavedEntry(word) {
  const normalized = normalizeWord(word);
  return state.dictionary.find((entry) => normalizeWord(entry.word) === normalized || normalizeWord(entry.lemma) === normalized) || null;
}

function setLookupLoading(word, detail = "Checking the local dictionary.") {
  setDirectionalText(els.lookupWord, word || "Word", { useReaderPreference: true });
  els.lookupVocalized.textContent = "";
  els.lookupVocalized.classList.add("is-hidden");
  els.lookupPronunciation.textContent = "";
  els.lookupLemma.textContent = "";
  els.lookupPartOfSpeech.textContent = "";
  els.lookupPartOfSpeech.classList.add("is-hidden");
  els.lookupGrammarLabel.textContent = "";
  els.lookupGrammarLabel.classList.add("is-hidden");
  els.lookupLoading.classList.remove("is-hidden");
  els.lookupLoadingTitle.textContent = `Looking up “${word}”…`;
  els.lookupLoadingDetail.textContent = detail;
  els.lookupContent.classList.add("is-hidden");
  els.lookupError.classList.add("is-hidden");
  els.lookupRetryButton.classList.add("is-hidden");
  els.lookupSaveButton.disabled = true;
  els.lookupStarButton.classList.remove("is-active");
}

function openLookupPanel() {
  hideToast();
  els.lookupBackdrop.classList.remove("is-hidden");
  els.lookupBackdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => els.lookupPanel.classList.add("is-open"));
}

function closeLookupPanel() {
  state.currentLookupRequest?.abort();
  state.currentLookupRequest = null;
  els.lookupPanel.classList.remove("is-open");
  window.setTimeout(() => {
    els.lookupBackdrop.classList.add("is-hidden");
    els.lookupBackdrop.setAttribute("aria-hidden", "true");
  }, 180);
  clearActiveWordHighlight();
}

async function resolveWordLookup(word, context, signal) {
  const provider = state.lookupProvider;
  const localEntry = lookupLocalEntry(word, state.translationLanguage);
  const arabicWord = isArabicText(word);

  if (provider === "local") {
    return localEntry || createFallbackEntry(word, state.translationLanguage);
  }

  if (provider === "gemini") {
    if (!state.geminiApiKey) {
      return localEntry || createFallbackEntry(word, state.translationLanguage);
    }
    return lookupWithGemini({
      word,
      context,
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
      signal,
    });
  }

  if (localEntry && (localEntry.translation || !state.geminiApiKey)) return localEntry;

  if (state.geminiApiKey) {
    try {
      els.lookupLoadingDetail.textContent = arabicWord
        ? "Asking Gemini for the Arabic lemma, root, contextual meaning, and morphology."
        : "Asking Gemini for a contextual definition and translation.";
      return await lookupWithGemini({
        word,
        context,
        sourceLanguage: state.documentLanguage,
        targetLanguage: state.translationLanguage,
        apiKey: state.geminiApiKey,
        model: state.geminiModel,
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (localEntry) return localEntry;
      if (arabicWord) {
        const fallback = createFallbackEntry(word, state.translationLanguage);
        fallback.meaning = error instanceof Error ? `${fallback.meaning} (${error.message})` : fallback.meaning;
        return fallback;
      }
      els.lookupLoadingDetail.textContent = "Gemini was unavailable. Trying the free English dictionary.";
    }
  }

  if (arabicWord) return createFallbackEntry(word, state.translationLanguage);

  try {
    els.lookupLoadingDetail.textContent = "Checking the free English dictionary.";
    return await lookupFreeDictionary(word, state.translationLanguage, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    const fallback = createFallbackEntry(word, state.translationLanguage);
    fallback.meaning = error instanceof Error ? `${fallback.meaning} (${error.message})` : fallback.meaning;
    return fallback;
  }
}

async function beginWordLookup({
  word,
  originalWord = word,
  pageNumber = null,
  context = "",
  extractionSource = "PDF",
  ocrProvider = "",
  ocrConfidence = null,
  polygon = null,
}) {
  const clean = cleanWord(word);
  if (!clean) {
    showToast("No readable word was found.", { kind: "warning" });
    return;
  }

  if (state.pauseOnLookup && !els.mediaElement.paused) els.mediaElement.pause();
  els.settingsPanel.classList.add("is-hidden");
  els.dictionaryPanel.classList.add("is-hidden");
  openLookupPanel();
  setLookupLoading(clean);
  els.lookupRecognitionProvider.textContent = ocrProvider || extractionSource || "Word source";
  els.lookupRecognitionConfidence.textContent = formatOcrConfidence(ocrConfidence);
  els.lookupCorrectionInput.value = clean;
  els.applyCorrectionButton.disabled = true;

  state.currentLookupRequest?.abort();
  const controller = new AbortController();
  state.currentLookupRequest = controller;
  const sequence = ++state.lookupSequence;
  state.currentLookupContext = {
    word: clean,
    originalWord: cleanWord(originalWord) || clean,
    pageNumber,
    context,
    extractionSource,
    ocrProvider,
    ocrConfidence: normalizeOcrConfidence(ocrConfidence),
    polygon,
    documentName: state.pdfFile?.name || "",
  };
  state.currentLookupEntry = null;

  try {
    const entry = await resolveWordLookup(clean, context, controller.signal);
    if (sequence !== state.lookupSequence || controller.signal.aborted) return;
    state.currentLookupEntry = normalizeEntry(entry, clean, state.translationLanguage);
    renderLookupEntry(state.currentLookupEntry, state.currentLookupContext);
  } catch (error) {
    if (controller.signal.aborted) return;
    renderLookupError(error instanceof Error ? error.message : "The word could not be looked up.");
  }
}

function renderLookupError(message) {
  els.lookupLoading.classList.add("is-hidden");
  els.lookupContent.classList.add("is-hidden");
  els.lookupError.textContent = message;
  els.lookupError.classList.remove("is-hidden");
  els.lookupRetryButton.classList.remove("is-hidden");
  els.lookupSaveButton.disabled = true;
}

function renderLookupEntry(entry, contextInfo = {}) {
  const normalizedEntry = normalizeEntry(entry, entry.word, entry.targetLanguage || state.translationLanguage);
  const saved = findSavedEntry(normalizedEntry.word);
  const starred = saved?.starred || false;
  const arabic = isArabicEntry(normalizedEntry);

  state.currentLookupEntry = normalizedEntry;
  els.lookupRecognitionProvider.textContent = contextInfo.ocrProvider || contextInfo.extractionSource || "Word source";
  els.lookupRecognitionConfidence.textContent = formatOcrConfidence(contextInfo.ocrConfidence);
  els.lookupCorrectionInput.value = normalizedEntry.word;
  els.applyCorrectionButton.disabled = true;
  els.lookupLoading.classList.add("is-hidden");
  els.lookupError.classList.add("is-hidden");
  els.lookupRetryButton.classList.add("is-hidden");
  els.lookupContent.classList.remove("is-hidden");

  setDirectionalText(els.lookupWord, normalizedEntry.word, { useReaderPreference: true, language: normalizedEntry.language });
  setDirectionalText(els.lookupVocalized, normalizedEntry.vocalizedForm || "", { useReaderPreference: true, language: normalizedEntry.language });
  els.lookupVocalized.classList.toggle("is-hidden", !normalizedEntry.vocalizedForm || normalizedEntry.vocalizedForm === normalizedEntry.word);
  els.lookupPronunciation.textContent = normalizedEntry.pronunciation || "";
  setDirectionalText(els.lookupLemma, normalizedEntry.lemma ? `Lemma: ${normalizedEntry.lemma}` : "", { useReaderPreference: true });
  els.lookupLemma.classList.toggle("is-hidden", !normalizedEntry.lemma || normalizeWord(normalizedEntry.lemma) === normalizeWord(normalizedEntry.word));
  els.lookupPartOfSpeech.textContent = normalizedEntry.partOfSpeech || "unknown";
  els.lookupPartOfSpeech.classList.remove("is-hidden");
  setDirectionalText(els.lookupGrammarLabel, normalizedEntry.grammarLabel || "", { useReaderPreference: true, language: normalizedEntry.language });
  els.lookupGrammarLabel.classList.toggle("is-hidden", !normalizedEntry.grammarLabel);

  setDirectionalText(els.lookupMeaning, normalizedEntry.meaning);
  els.lookupTargetLanguage.textContent = normalizedEntry.targetLanguage || state.translationLanguage;
  setDirectionalText(els.lookupTranslation, normalizedEntry.translation || "Translation unavailable in the current lookup mode.");
  els.lookupStarButton.classList.toggle("is-active", starred);
  els.lookupStarButton.setAttribute("aria-label", starred ? "Remove star" : "Star word");

  els.lookupExamples.replaceChildren();
  for (const example of normalizedEntry.examples || []) {
    const item = document.createElement("li");
    setDirectionalText(item, example, { useReaderPreference: true });
    els.lookupExamples.appendChild(item);
  }
  els.lookupExamplesSection.classList.toggle("is-hidden", !normalizedEntry.examples?.length);

  const morphology = normalizedEntry.arabicMorphology || null;
  els.arabicMorphologyGrid.replaceChildren();
  if (morphology) {
    for (const [key, englishLabel, arabicLabel] of ARABIC_MORPHOLOGY_FIELDS) {
      const value = morphology[key];
      if (!value) continue;
      const row = document.createElement("div");
      const term = document.createElement("dt");
      term.innerHTML = `<span>${englishLabel}</span><small lang="ar" dir="rtl">${arabicLabel}</small>`;
      const description = document.createElement("dd");
      setDirectionalText(description, value, { useReaderPreference: true, language: "Arabic" });
      row.append(term, description);
      els.arabicMorphologyGrid.appendChild(row);
    }
  }
  els.lookupArabicMorphologySection.classList.toggle("is-hidden", !morphology || !els.arabicMorphologyGrid.children.length);

  const forms = normalizedEntry.verbForms;
  els.lookupVerbFormsSection.classList.toggle("is-hidden", arabic || !forms);
  if (forms && !arabic) {
    els.verbBase.textContent = forms.base || "—";
    els.verbPast.textContent = forms.past || "—";
    els.verbPastParticiple.textContent = forms.pastParticiple || "—";
    els.verbPresentParticiple.textContent = forms.presentParticiple || "—";
    els.verbThirdPerson.textContent = forms.thirdPerson || "—";
  }

  els.lookupSynonyms.replaceChildren();
  for (const synonym of normalizedEntry.synonyms || []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "word-chip";
    setDirectionalText(chip, synonym, { useReaderPreference: true });
    chip.addEventListener("click", () => beginWordLookup({ ...contextInfo, word: synonym }));
    els.lookupSynonyms.appendChild(chip);
  }
  els.lookupSynonymsSection.classList.toggle("is-hidden", !normalizedEntry.synonyms?.length);

  const hasContext = Boolean(contextInfo.context);
  els.lookupContextSection.classList.toggle("is-hidden", !hasContext && !contextInfo.documentName);
  setDirectionalText(els.lookupContext, contextInfo.context || "No sentence context was available.", { useReaderPreference: true });
  const locationParts = [];
  if (contextInfo.documentName) locationParts.push(contextInfo.documentName);
  if (contextInfo.pageNumber) locationParts.push(`page ${contextInfo.pageNumber}`);
  if (contextInfo.extractionSource) locationParts.push(contextInfo.extractionSource);
  els.lookupLocation.textContent = locationParts.join(" · ");
  els.lookupSource.textContent = normalizedEntry.source || "Lookup";

  els.lookupSaveButton.disabled = false;
  els.lookupSaveButton.classList.toggle("is-saved", Boolean(saved));
  els.lookupSaveButton.innerHTML = saved
    ? '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg> Saved in Dictionary'
    : '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg> Add to Dictionary';
}

function saveCurrentLookup() {
  if (!state.currentLookupEntry) return;
  const existing = findSavedEntry(state.currentLookupEntry.word);
  const entry = {
    ...state.currentLookupEntry,
    id: existing?.id || makeDictionaryId(state.currentLookupEntry.word),
    starred: existing?.starred || els.lookupStarButton.classList.contains("is-active"),
    context: state.currentLookupContext?.context || existing?.context || "",
    pageNumber: state.currentLookupContext?.pageNumber || existing?.pageNumber || null,
    documentName: state.currentLookupContext?.documentName || existing?.documentName || "",
    extractionSource: state.currentLookupContext?.extractionSource || existing?.extractionSource || "",
    originalWord: state.currentLookupContext?.originalWord || existing?.originalWord || state.currentLookupEntry.word,
    ocrProvider: state.currentLookupContext?.ocrProvider || existing?.ocrProvider || "",
    ocrConfidence: state.currentLookupContext?.ocrConfidence ?? existing?.ocrConfidence ?? null,
    savedAt: existing?.savedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (existing) {
    state.dictionary = state.dictionary.map((item) => (item.id === existing.id ? entry : item));
  } else {
    state.dictionary.unshift(entry);
  }
  persistDictionary();
  renderLookupEntry(entry, state.currentLookupContext || entry);
  showToast(existing ? `Updated “${entry.word}” in your dictionary.` : `Added “${entry.word}” to your dictionary.`, { kind: "success" });
}

function toggleCurrentLookupStar() {
  if (!state.currentLookupEntry) return;
  const saved = findSavedEntry(state.currentLookupEntry.word);
  const next = !els.lookupStarButton.classList.contains("is-active");
  els.lookupStarButton.classList.toggle("is-active", next);
  if (saved) {
    saved.starred = next;
    saved.updatedAt = new Date().toISOString();
    persistDictionary();
  }
}

function createDictionaryCard(entry) {
  const normalizedEntry = { ...entry, ...normalizeEntry(entry, entry.word, entry.targetLanguage || "English") };
  const card = document.createElement("article");
  card.className = "dictionary-card";
  card.tabIndex = 0;
  card.dataset.language = isArabicEntry(normalizedEntry) ? "Arabic" : normalizedEntry.language;

  const header = document.createElement("div");
  header.className = "dictionary-card-header";
  const wordGroup = document.createElement("div");
  wordGroup.className = "dictionary-word-group";
  const word = document.createElement("strong");
  setDirectionalText(word, normalizedEntry.vocalizedForm || normalizedEntry.word, { useReaderPreference: true, language: normalizedEntry.language });
  const meta = document.createElement("span");
  const metaParts = [normalizedEntry.grammarLabel || normalizedEntry.partOfSpeech, normalizedEntry.lemma && normalizeWord(normalizedEntry.lemma) !== normalizeWord(normalizedEntry.word) ? normalizedEntry.lemma : ""].filter(Boolean);
  setDirectionalText(meta, metaParts.join(" · "), { useReaderPreference: true });
  wordGroup.append(word, meta);

  const actions = document.createElement("div");
  actions.className = "dictionary-card-actions";
  const sound = document.createElement("button");
  sound.type = "button";
  sound.className = "card-icon-button";
  sound.title = "Pronounce word";
  sound.setAttribute("aria-label", `Pronounce ${normalizedEntry.word}`);
  sound.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 10v4h3l4 4V6L8 10z"/><path d="M16 9a4 4 0 0 1 0 6"/></svg>';
  sound.addEventListener("click", (event) => {
    event.stopPropagation();
    speakWord(normalizedEntry.vocalizedForm || normalizedEntry.word, isArabicEntry(normalizedEntry) ? "ar-SA" : "auto");
  });

  const star = document.createElement("button");
  star.type = "button";
  star.className = `card-icon-button${normalizedEntry.starred ? " is-active" : ""}`;
  star.title = normalizedEntry.starred ? "Remove star" : "Star word";
  star.setAttribute("aria-label", star.title);
  star.innerHTML = '<svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>';
  star.addEventListener("click", (event) => {
    event.stopPropagation();
    entry.starred = !entry.starred;
    entry.updatedAt = new Date().toISOString();
    persistDictionary();
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "card-icon-button danger-icon";
  remove.title = "Delete word";
  remove.setAttribute("aria-label", `Delete ${normalizedEntry.word}`);
  remove.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>';
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    state.dictionary = state.dictionary.filter((item) => item.id !== entry.id);
    persistDictionary();
    showToast(`Removed “${normalizedEntry.word}”.`);
  });

  actions.append(sound, star, remove);
  header.append(wordGroup, actions);

  const meaning = document.createElement("p");
  setDirectionalText(meaning, normalizedEntry.meaning);
  const translation = document.createElement("div");
  translation.className = "dictionary-translation";
  setDirectionalText(translation, normalizedEntry.translation ? `${normalizedEntry.targetLanguage}: ${normalizedEntry.translation}` : "No translation saved");

  card.append(header, meaning, translation);

  const compactValues = [];
  if (isArabicEntry(normalizedEntry) && normalizedEntry.arabicMorphology) {
    const morphology = normalizedEntry.arabicMorphology;
    for (const [label, value] of [
      ["الجذر", morphology.root],
      ["الماضي", morphology.past],
      ["المضارع", morphology.present],
      ["الجمع", morphology.plural],
    ]) {
      if (value) compactValues.push([label, value]);
    }
  } else if (normalizedEntry.verbForms) {
    compactValues.push(
      ["V1", normalizedEntry.verbForms.base],
      ["V2", normalizedEntry.verbForms.past],
      ["V3", normalizedEntry.verbForms.pastParticiple],
    );
  }

  if (compactValues.some(([, value]) => value)) {
    const forms = document.createElement("div");
    forms.className = "compact-forms";
    for (const [label, value] of compactValues) {
      if (!value) continue;
      const chip = document.createElement("span");
      setDirectionalText(chip, `${label} ${value}`, { useReaderPreference: isArabicText(value) });
      forms.appendChild(chip);
    }
    card.appendChild(forms);
  }

  const open = () => {
    state.currentLookupEntry = normalizeEntry(normalizedEntry, normalizedEntry.word, normalizedEntry.targetLanguage);
    state.currentLookupContext = normalizedEntry;
    els.dictionaryPanel.classList.add("is-hidden");
    openLookupPanel();
    renderLookupEntry(state.currentLookupEntry, normalizedEntry);
  };
  card.addEventListener("click", open);
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    }
  });

  return card;
}

function renderDictionary() {
  const count = state.dictionary.length;
  els.dictionaryCountBadge.textContent = count > 99 ? "99+" : String(count);
  els.dictionaryCountBadge.classList.toggle("is-hidden", count === 0);
  els.dictionarySummary.textContent = `${count} saved ${count === 1 ? "word" : "words"}`;

  const query = normalizeWord(els.dictionarySearchInput?.value || "");
  const filter = els.dictionaryFilterSelect?.value || "all";
  const filtered = state.dictionary.filter((entry) => {
    const matchesQuery = !query || [entry.word, entry.lemma, entry.meaning, entry.translation]
      .some((value) => normalizeWord(value).includes(query));
    const matchesFilter = filter === "all"
      || (filter === "starred" && entry.starred)
      || (filter === "verbs" && isVerbEntry(entry))
      || (filter === "arabic" && isArabicEntry(entry));
    return matchesQuery && matchesFilter;
  });

  els.dictionaryList.replaceChildren();
  for (const entry of filtered) els.dictionaryList.appendChild(createDictionaryCard(entry));
  els.dictionaryEmpty.classList.toggle("is-hidden", filtered.length > 0);
  if (!filtered.length && count > 0) {
    els.dictionaryEmpty.querySelector("strong").textContent = "No matching words";
    els.dictionaryEmpty.querySelector("p").textContent = "Try a different search or filter.";
  } else {
    els.dictionaryEmpty.querySelector("strong").textContent = "No saved words yet";
    els.dictionaryEmpty.querySelector("p").textContent = "Turn on Word lookup, tap a word in the PDF, and add it to your dictionary.";
  }
}

function openDictionary() {
  hideToast();
  els.settingsPanel.classList.add("is-hidden");
  els.dictionaryPanel.classList.remove("is-hidden");
  renderDictionary();
  window.setTimeout(() => els.dictionarySearchInput.focus(), 60);
}

function downloadBlob(filename, type, content) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportDictionaryJson() {
  downloadBlob("captionreader-dictionary.json", "application/json;charset=utf-8", JSON.stringify(state.dictionary, null, 2));
}

function exportDictionaryCsv() {
  const header = [
    "word", "vocalized_form", "lemma", "language", "direction", "part_of_speech", "grammar_label", "pronunciation",
    "meaning", "translation", "translation_language", "arabic_root", "arabic_pattern", "arabic_form", "arabic_tense",
    "arabic_mood", "arabic_person", "arabic_gender", "arabic_number", "arabic_past", "arabic_present", "arabic_imperative",
    "arabic_verbal_noun", "arabic_active_participle", "arabic_passive_participle", "singular", "dual", "plural", "masculine",
    "feminine", "definite_form", "base_verb", "past_tense", "past_participle", "present_participle", "third_person",
    "examples", "synonyms", "context", "document", "page", "extraction_source", "lookup_source", "saved_at",
  ].join(",");
  const rows = state.dictionary.map(dictionaryEntryToCsvRow);
  downloadBlob("captionreader-dictionary.csv", "text/csv;charset=utf-8", `\uFEFF${[header, ...rows].join("\n")}`);
}

async function testPageOcrProvider() {
  els.testPageOcrButton.disabled = true;
  els.pageOcrStatus.textContent = "Checking page OCR…";
  els.pageOcrStatus.dataset.kind = "info";
  try {
    const response = await fetch(OCR_PROVIDERS_STATUS_API, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(readApiError(payload, `Page OCR status failed with ${response.status}.`));
    state.pageOcrStatus = payload;
    const selected = state.pageOcrProvider === "auto" ? payload.defaultProvider : state.pageOcrProvider;
    const provider = payload.providers?.[selected];
    if (!provider?.packageInstalled) {
      throw new Error("The Google OCR Python package is not installed. Delete the .venv dependency marker and restart CaptionReader.");
    }
    if (!provider?.configured) {
      throw new Error("Google OCR credentials were not detected. Copy captionreader.env.example to captionreader.env and configure the credential path.");
    }
    const used = Object.values(payload.usage || {}).reduce((sum, value) => sum + Number(value || 0), 0);
    const limit = Number(payload.monthlyPageLimit || 0);
    const usageLabel = limit > 0 ? `${used}/${limit} cloud pages this month` : `${used} cloud pages this month`;
    state.pageOcrAvailable = true;
    els.pageOcrStatus.textContent = `Ready · ${provider.label} · ${usageLabel}`;
    els.pageOcrStatus.dataset.kind = "success";
  } catch (error) {
    state.pageOcrAvailable = false;
    els.pageOcrStatus.textContent = error instanceof Error ? error.message : "Page OCR is not configured.";
    els.pageOcrStatus.dataset.kind = "error";
  } finally {
    els.testPageOcrButton.disabled = false;
  }
}

async function testNuqtaConnection() {
  els.testNuqtaButton.disabled = true;
  els.nuqtaStatus.textContent = "Checking local Nuqta…";
  els.nuqtaStatus.dataset.kind = "info";
  try {
    const response = await fetch(OCR_STATUS_API, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(readApiError(payload, `Nuqta status failed with ${response.status}.`));

    if (!payload.ollamaReachable) {
      throw new Error("Ollama is not running. Run setup-nuqta-windows.bat, then start CaptionReader again.");
    }

    const selected = (els.nuqtaModelInput.value.trim() || DEFAULT_NUQTA_MODEL).toLocaleLowerCase();
    const models = Array.isArray(payload.models) ? payload.models : [];
    const installed = models.some((model) => {
      const name = String(model || "").toLocaleLowerCase();
      return name === selected || name.includes("nuqta-arabic-ocr-0.8b");
    });
    if (!installed) {
      throw new Error("Ollama is connected, but the Nuqta 0.8B model is not downloaded yet. Run setup-nuqta-windows.bat once.");
    }

    els.nuqtaStatus.textContent = "Ready · Nuqta 0.8B is installed locally";
    els.nuqtaStatus.dataset.kind = "success";
  } catch (error) {
    els.nuqtaStatus.textContent = error instanceof Error ? error.message : "Nuqta is not available.";
    els.nuqtaStatus.dataset.kind = "error";
  } finally {
    els.testNuqtaButton.disabled = false;
  }
}

async function testGeminiConnection() {
  const key = els.geminiApiKeyInput.value.trim();
  if (!key) {
    els.geminiStatus.textContent = "Enter an API key first.";
    els.geminiStatus.dataset.kind = "error";
    return;
  }

  els.testGeminiButton.disabled = true;
  els.geminiStatus.textContent = "Testing…";
  els.geminiStatus.dataset.kind = "info";
  try {
    const useArabicTest = state.documentLanguage === "Arabic";
    const result = await lookupWithGemini({
      word: useArabicTest ? "يَتَعَلَّمُ" : "learn",
      context: useArabicTest ? "يَتَعَلَّمُ الطَّالِبُ كَلِمَاتٍ جَدِيدَةً مِنَ الْكِتَابِ." : "People learn new words while reading.",
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      apiKey: key,
      model: els.geminiModelInput.value.trim() || DEFAULT_GEMINI_MODEL,
    });
    els.geminiStatus.textContent = `Connected · ${result.word}`;
    els.geminiStatus.dataset.kind = "success";
  } catch (error) {
    els.geminiStatus.textContent = error instanceof Error ? error.message : "Connection failed.";
    els.geminiStatus.dataset.kind = "error";
  } finally {
    els.testGeminiButton.disabled = false;
  }
}

function returnToSetup() {
  els.mediaElement.pause();
  els.mediaElement.removeAttribute("src");
  els.mediaElement.load();
  state.pdfObserver?.disconnect();
  state.pageObserver?.disconnect();
  state.pdfDocument?.destroy?.();
  state.pdfDocument = null;
  state.pdfBackend = null;
  void closeServerPdfSession();
  state.cues = [];
  state.activeCueIndex = -1;
  state.pageText.clear();
  state.ocrCache.clear();
  resetPageWordMaps();
  void terminateOcrWorker();
  setLookupMode(false);
  closeLookupPanel();
  els.settingsPanel.classList.add("is-hidden");
  els.dictionaryPanel.classList.add("is-hidden");
  releaseObjectUrls();
  els.readerScreen.classList.add("is-hidden");
  els.setupScreen.classList.remove("is-hidden");
  els.startButton.disabled = false;
  validateSetup();
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await els.readerScreen.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast("Fullscreen is not available in this browser.", { kind: "warning" });
  }
}

els.pdfInput.addEventListener("change", (event) => {
  state.pdfFile = event.target.files?.[0] || null;
  setFile("pdf", state.pdfFile);
});

els.videoInput.addEventListener("change", (event) => {
  state.mediaFile = event.target.files?.[0] || null;
  setFile("media", state.mediaFile);
});

els.srtInput.addEventListener("change", (event) => {
  state.srtFile = event.target.files?.[0] || null;
  setFile("srt", state.srtFile);
});

els.startButton.addEventListener("click", startSession);
els.backButton.addEventListener("click", returnToSetup);
els.playPauseButton.addEventListener("click", togglePlayback);
els.backTenButton.addEventListener("click", () => seekBy(-10));
els.forwardTenButton.addEventListener("click", () => seekBy(10));
els.previousCueButton.addEventListener("click", () => seekToCue(-1));
els.nextCueButton.addEventListener("click", () => seekToCue(1));

els.seekInput.addEventListener("input", () => {
  els.mediaElement.currentTime = Number(els.seekInput.value);
  updateCaption();
});

els.speedSelect.addEventListener("change", () => {
  els.mediaElement.playbackRate = Number(els.speedSelect.value);
});

els.mediaElement.addEventListener("loadedmetadata", () => {
  const duration = els.mediaElement.duration;
  els.durationLabel.textContent = formatTime(duration, duration >= 3600);
  els.seekInput.max = Number.isFinite(duration) ? String(duration) : "100";
  updateCaption();
});

els.mediaElement.addEventListener("error", () => {
  setDirectionalText(els.captionText, "This browser could not play the selected media format. Try MP4 (H.264/AAC), WebM, MP3, or M4A.");
  els.cueTime.textContent = "Media format not supported";
  syncPlayButton();
});

els.mediaElement.addEventListener("timeupdate", updateCaption);
els.mediaElement.addEventListener("play", syncPlayButton);
els.mediaElement.addEventListener("pause", syncPlayButton);
els.mediaElement.addEventListener("ended", syncPlayButton);
els.mediaElement.addEventListener("ratechange", () => {
  const matching = [...els.speedSelect.options].find((option) => Number(option.value) === els.mediaElement.playbackRate);
  if (matching) els.speedSelect.value = matching.value;
});

els.zoomOutButton.addEventListener("click", () => {
  state.zoom = Math.max(0.6, Math.round((state.zoom - 0.1) * 10) / 10);
  els.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
  rerenderPdfAtZoom();
});

els.zoomInButton.addEventListener("click", () => {
  state.zoom = Math.min(2.2, Math.round((state.zoom + 0.1) * 10) / 10);
  els.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
  rerenderPdfAtZoom();
});

els.settingsButton.addEventListener("click", () => {
  hideToast();
  els.dictionaryPanel.classList.add("is-hidden");
  els.settingsPanel.classList.toggle("is-hidden");
});
els.closeSettingsButton.addEventListener("click", () => els.settingsPanel.classList.add("is-hidden"));
els.fontSizeInput.addEventListener("input", () => applyFontSize(els.fontSizeInput.value));
els.opacityInput.addEventListener("input", () => applyOpacity(els.opacityInput.value));
els.widthInput.addEventListener("input", () => applyCaptionWidth(els.widthInput.value));
els.offsetMinusButton.addEventListener("click", () => updateOffset(-0.25));
els.offsetPlusButton.addEventListener("click", () => updateOffset(0.25));
els.cueTimingToggle.addEventListener("change", () => {
  els.cueTime.classList.toggle("is-hidden", !els.cueTimingToggle.checked);
});
els.fullscreenButton.addEventListener("click", toggleFullscreen);

els.lookupModeButton.addEventListener("click", () => setLookupMode(!state.lookupMode));
els.closeLookupModeButton.addEventListener("click", () => setLookupMode(false));
els.dictionaryButton.addEventListener("click", openDictionary);
els.closeDictionaryButton.addEventListener("click", () => els.dictionaryPanel.classList.add("is-hidden"));
els.dictionarySearchInput.addEventListener("input", renderDictionary);
els.dictionaryFilterSelect.addEventListener("change", renderDictionary);
els.exportJsonButton.addEventListener("click", exportDictionaryJson);
els.exportCsvButton.addEventListener("click", exportDictionaryCsv);
els.clearDictionaryButton.addEventListener("click", () => {
  if (!state.dictionary.length) return;
  if (window.confirm("Delete every saved vocabulary word? This cannot be undone.")) {
    state.dictionary = [];
    persistDictionary();
    showToast("Dictionary cleared.");
  }
});

els.closeLookupButton.addEventListener("click", closeLookupPanel);
els.lookupBackdrop.addEventListener("click", (event) => {
  if (event.target === els.lookupBackdrop) closeLookupPanel();
});
els.lookupSaveButton.addEventListener("click", saveCurrentLookup);
els.lookupStarButton.addEventListener("click", toggleCurrentLookupStar);
els.speakLookupButton.addEventListener("click", () => {
  const word = state.currentLookupEntry?.word || state.currentLookupContext?.word;
  const language = isArabicEntry(state.currentLookupEntry) ? "ar-SA" : "auto";
  if (word && !speakWord(state.currentLookupEntry?.vocalizedForm || word, language)) showToast("Speech playback is not supported in this browser.", { kind: "warning" });
});
els.lookupRetryButton.addEventListener("click", () => {
  if (state.currentLookupContext) beginWordLookup(state.currentLookupContext);
});
els.lookupCorrectionInput.addEventListener("input", () => {
  const current = state.currentLookupContext?.word || "";
  els.applyCorrectionButton.disabled = !cleanWord(els.lookupCorrectionInput.value)
    || normalizeWord(els.lookupCorrectionInput.value) === normalizeWord(current);
});
els.lookupCorrectionInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    applyLookupCorrection();
  }
});
els.applyCorrectionButton.addEventListener("click", applyLookupCorrection);

els.lookupProviderSelect.addEventListener("change", () => {
  state.lookupProvider = els.lookupProviderSelect.value;
  storageSet("captionReader.lookupProvider", state.lookupProvider);
});
els.sourceLanguageSelect.addEventListener("change", () => {
  state.documentLanguage = els.sourceLanguageSelect.value;
  storageSet("captionReader.documentLanguage", state.documentLanguage);
  resetPageWordMaps();
  if (state.documentLanguage === "Arabic" && state.ocrLanguage === "eng") {
    state.ocrLanguage = "ara+eng";
    els.ocrLanguageSelect.value = state.ocrLanguage;
    storageSet("captionReader.ocrLanguage", state.ocrLanguage);
    state.ocrCache.clear();
  }
});
els.textDirectionSelect.addEventListener("change", () => {
  state.textDirection = els.textDirectionSelect.value;
  storageSet("captionReader.textDirection", state.textDirection);
  updateCaption();
});
els.extractionModeSelect.addEventListener("change", () => {
  state.extractionMode = els.extractionModeSelect.value;
  storageSet("captionReader.extractionMode", state.extractionMode);
  refreshLookupLayerState();
  if (state.lookupMode && pageOcrModeEnabled()) void prefetchPageWordMaps(state.currentPage);
});
els.pageOcrProviderSelect.addEventListener("change", () => {
  state.pageOcrProvider = els.pageOcrProviderSelect.value;
  storageSet("captionReader.pageOcrProvider", state.pageOcrProvider);
  resetPageWordMaps();
  els.pageOcrStatus.textContent = "";
  delete els.pageOcrStatus.dataset.kind;
  void testPageOcrProvider();
  if (state.lookupMode && pageOcrModeEnabled()) void prefetchPageWordMaps(state.currentPage);
});
els.testPageOcrButton.addEventListener("click", testPageOcrProvider);
els.rescanCurrentPageButton.addEventListener("click", async () => {
  if (!state.serverPdfSession) {
    showToast("Open the PDF through the local CaptionReader server first.", { kind: "warning" });
    return;
  }
  els.rescanCurrentPageButton.disabled = true;
  state.pageWordMaps.delete(state.currentPage);
  try {
    await ensurePageWordMap(state.currentPage, getPageWrapper(state.currentPage), { force: true });
    showToast(`Page ${state.currentPage} word map was refreshed.`, { duration: 3200 });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "The page could not be rescanned.", { duration: 6500, kind: "error" });
  } finally {
    els.rescanCurrentPageButton.disabled = false;
  }
});
els.translationLanguageSelect.addEventListener("change", () => {
  state.translationLanguage = els.translationLanguageSelect.value;
  storageSet("captionReader.translationLanguage", state.translationLanguage);
});
els.ocrLanguageSelect.addEventListener("change", () => {
  state.ocrLanguage = els.ocrLanguageSelect.value;
  state.ocrCache.clear();
  void terminateOcrWorker();
  storageSet("captionReader.ocrLanguage", state.ocrLanguage);
});
els.ocrEngineSelect.addEventListener("change", () => {
  state.ocrEngine = els.ocrEngineSelect.value;
  state.ocrCache.clear();
  storageSet("captionReader.ocrEngine", state.ocrEngine);
  els.nuqtaStatus.textContent = "";
  delete els.nuqtaStatus.dataset.kind;
  if (["smart", "nuqta"].includes(state.ocrEngine)) void testNuqtaConnection();
});
els.nuqtaModelInput.addEventListener("change", () => {
  state.nuqtaModel = els.nuqtaModelInput.value.trim() || DEFAULT_NUQTA_MODEL;
  els.nuqtaModelInput.value = state.nuqtaModel;
  state.ocrCache.clear();
  storageSet("captionReader.nuqtaModel", state.nuqtaModel);
  els.nuqtaStatus.textContent = "";
  delete els.nuqtaStatus.dataset.kind;
});
els.testNuqtaButton.addEventListener("click", testNuqtaConnection);
els.pauseOnLookupToggle.addEventListener("change", () => {
  state.pauseOnLookup = els.pauseOnLookupToggle.checked;
  storageSet("captionReader.pauseOnLookup", String(state.pauseOnLookup));
});
els.geminiApiKeyInput.addEventListener("input", () => {
  state.geminiApiKey = els.geminiApiKeyInput.value.trim();
  sessionSet("captionReader.geminiApiKey", state.geminiApiKey);
  updateGeminiOptionState();
});
els.geminiModelInput.addEventListener("change", () => {
  state.geminiModel = els.geminiModelInput.value.trim() || DEFAULT_GEMINI_MODEL;
  els.geminiModelInput.value = state.geminiModel;
  storageSet("captionReader.geminiModel", state.geminiModel);
});
els.toggleApiKeyButton.addEventListener("click", () => {
  const showing = els.geminiApiKeyInput.type === "text";
  els.geminiApiKeyInput.type = showing ? "password" : "text";
  els.toggleApiKeyButton.textContent = showing ? "Show" : "Hide";
});
els.testGeminiButton.addEventListener("click", testGeminiConnection);

window.addEventListener("keydown", (event) => {
  if (els.readerScreen.classList.contains("is-hidden")) return;
  const activeTag = document.activeElement?.tagName;
  const isTyping = ["INPUT", "SELECT", "TEXTAREA"].includes(activeTag);

  if (event.key === "Escape") {
    if (!els.lookupBackdrop.classList.contains("is-hidden")) closeLookupPanel();
    else if (!els.settingsPanel.classList.contains("is-hidden")) els.settingsPanel.classList.add("is-hidden");
    else if (!els.dictionaryPanel.classList.contains("is-hidden")) els.dictionaryPanel.classList.add("is-hidden");
    else if (state.lookupMode) setLookupMode(false);
    return;
  }
  if (isTyping || !els.lookupBackdrop.classList.contains("is-hidden")) return;

  if (event.code === "Space") {
    event.preventDefault();
    togglePlayback();
  } else if (event.code === "ArrowLeft") {
    seekBy(-5);
  } else if (event.code === "ArrowRight") {
    seekBy(5);
  } else if (event.key.toLowerCase() === "l") {
    setLookupMode(!state.lookupMode);
  } else if (event.key.toLowerCase() === "d") {
    openDictionary();
  }
});

window.addEventListener("beforeunload", () => {
  releaseObjectUrls();
  void terminateOcrWorker();
  void closeServerPdfSession();
});
window.addEventListener("resize", () => {
  clearTimeout(window.__captionReaderResizeTimer);
  window.__captionReaderResizeTimer = setTimeout(rerenderPdfAtZoom, 220);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && !els.mediaElement.paused) updateCaption();
});

populatePreferenceSelects();
applySettingsFromStorage();
loadDictionary();
validateSetup();
void testPageOcrProvider();
