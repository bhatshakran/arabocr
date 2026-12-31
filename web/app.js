import {
  apiFetch,
  publicProviderLabel,
  publicServiceMessage,
  getOverlayCapability,
  getRuntimeKind,
  isPublicWeb,
  cloudWebEnabled,
  publicCloudActive,
  initCloudUi,
  pickOverlayMedia,
  requestOverlayPermission,
  saveBlobCrossPlatform,
  sha256File,
  shouldUseLocalPdfServer,
  startAndroidOverlay,
  stopAndroidOverlay,
} from "./platform.js";
import {
  deleteBook,
  getBook,
  getPreparedBook,
  savePreparedBook,
  savePreparedCorrection,
  removePreparedDownload,
  listBooks,
  makeBookId,
  saveBook,
  updateBookProgress,
  getPageBundle,
  savePageBundle,
  deletePageBundle,
  listPageBundlesForPage,
} from "./library.js";
import {
  clearCloudOnlyBooksOnSignOut,
  deleteCloudBook,
  downloadCloudPdfForBook,
  getSignedInUserIdSync,
  isBookVisibleForCurrentAccount,
  scheduleCloudBookPatch,
  syncCloudLibrary,
  uploadBookToCloud,
} from "./cloud-sync.js";
import { parseSrt } from "./srt.js";
import { applyPreparedCorrections, MAX_PACK_BYTES } from "./book-pack.js";
import { renderPreparedLibrary } from "./book-catalogue.js";
import {
  getDueEntries,
  getPracticeEntries,
  getReviewStats,
  filterReviewEntries,
  shuffleEntries,
  gradeReview,
  previewIntervals,
  checkTypedRecall,
  buildQuizChoices,
  getDailyReviewStats,
  recordReviewActivity,
} from "./review.js";
import { createHomeDashboard } from "./home-dashboard.js";
import {
  AI_MODELS,
  ARABIC_DIALECTS,
  DEFAULT_GEMINI_MODEL,
  DOCUMENT_LANGUAGES,
  OCR_LANGUAGES,
  TRANSLATION_LANGUAGES,
  normalizeAiModel,
  cleanWord,
  createFallbackEntry,
  detectTextLanguage,
  dictionaryEntryToCsvRow,
  getSentenceContext,
  getTextDirection,
  isArabicText,
  lookupFreeDictionary,
  lookupLocalEntry,
  lookupWithAI,
  lookupSentenceWithGemini,
  recognizeArabicWordWithGemini,
  explainBoxWithGemini,
  transcribeHandwritingWithGemini,
  tashkeelPageLinesWithAI,
  translatePageWordsWithAI,
  extractUniquePageWords,
  isCommonArabicStopword,
  normalizeBundleWordEntry,
  makeDictionaryId,
  isValidMeaningEntry,
  normalizeEntry,
  normalizeWord,
  arabicLooseKey,
  speakWord,
} from "./vocabulary.js";

// Resolve from the application document, never from Vite's hashed /assets chunks.
const PDFJS_ASSET_ROOT = new URL("./vendor/pdfjs/", document.baseURI);
const PDFJS_LOCAL_URL = new URL("pdf.min.mjs", PDFJS_ASSET_ROOT).href;
const PDFJS_LOCAL_WORKER_URL = new URL("pdf.worker.min.mjs", PDFJS_ASSET_ROOT).href;
let pdfJsLoadPromise = null;
const PDF_SERVER_API = "/api/pdf";
const TESSERACT_URL = new URL("./vendor/tesseract/tesseract.min.js", document.baseURI).href;
const DICTIONARY_STORAGE_KEY = "captionReader.dictionary.v2";
const BOOKMARKS_STORAGE_KEY = "captionReader.bookmarks.v1";
const FAWAID_STORAGE_KEY = "captionReader.fawaid.v1";
const MEDIA_TIMESTAMPS_KEY = "captionReader.mediaTimestamps.v1";
const DRAWINGS_STORAGE_KEY = "captionReader.drawings.v1";
const BLANK_PAGES_STORAGE_KEY = "captionReader.blankPages.v1";
const TEXT_NOTES_STORAGE_KEY = "captionReader.textNotes.v1";
const DRAW_SIZES_STORAGE_KEY = "captionReader.drawSizes.v1";
const TASHKIL_STORAGE_KEY = "mutalaah.pageTashkil.v2";
const BOOK_DIALECTS_STORAGE_KEY = "mutalaah.bookDialects.v1";
const OCR_STATUS_API = "/api/ocr/status";
const OCR_PROVIDERS_STATUS_API = "/api/ocr/providers/status";
const PAGE_OCR_CONFIDENCE_REREAD_THRESHOLD = 0.78;
const DEFAULT_NUQTA_MODEL = "hf.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF:Q4_K_M";

const state = {
  preparedBook: null,
  wordMapGeneration: 0,
  pdfFile: null,
  pendingCoverStyle: "",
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
  currentBookId: null,
  sessionMediaFiles: new Map(),
  expectedMediaName: "",
  pendingMediaHandle: null,
  pendingRestorePage: 1,
  pendingRestoreScrollRatio: 0,
  pendingRestoreMediaTime: 0,
  mediaRestorePending: false,
  progressSaveTimer: null,
  lastMediaSaveAt: 0,
  currentPage: 1,
  outlineItems: [],
  outlineOpen: false,
  zoomAnchorPage: null,
  activePageRaf: null,
  prefetchOcrTimer: null,
  prefetchOcrTargetPage: null,
  pdfObserver: null,
  pageObserver: null,
  renderingPages: new Map(),
  animationFrame: null,
  pdfjs: null,
  pdfJsSource: null,
  lookupMode: false,
  lookupAvailable: true,
  showSavedAnnotations: false,
  showWordHeatmap: false,
  tashkilMode: false,
  pageTashkilMaps: new Map(),
  pageTashkilRequests: new Map(),
  pageBundles: new Map(),
  pageBundleRequests: new Map(),
  inFlightWordLookups: new Map(),
  tashkilTimer: null,
  tashkilTargetPage: null,
  lookupProvider: "smart",
  documentLanguage: "Arabic",
  arabicDialect: "auto",
  translationLanguage: "English",
  textDirection: "auto",
  extractionMode: "page_ocr",
  pageOcrProvider: "auto",
  pageOcrAvailable: false,
  pageOcrStatus: null,
  pageWordMaps: new Map(),
  pageWordMapRequests: new Map(),
  ocrEngine: "none",
  ocrLanguage: "ara+eng",
  nuqtaModel: DEFAULT_NUQTA_MODEL,
  pauseOnLookup: true,
  autoPrefetchNextPages: false,
  nextPagesPrefetchTimer: null,
  nextPagesPrefetchRunning: false,
  nextPagesPrefetchController: null,
  nextPagesPrefetchAttempted: new Set(),
  geminiModel: DEFAULT_GEMINI_MODEL,
  geminiApiKey: "",
  geminiConfigured: false,
  geminiConfigLoaded: false,
  pageText: new Map(),
  ocrCache: new Map(),
  lookupCache: new Map(),
  ocrWorker: null,
  ocrWorkerLanguage: null,
  ocrStatusPage: null,
  ocrTapSequence: 0,
  activeWordElement: null,
  activeOcrHighlight: null,
  activeSentenceHoverOverlay: null,
  activeSentenceSelectedOverlay: null,
  currentLookupRequest: null,
  currentLookupEntry: null,
  currentLookupContext: null,
  lookupSequence: 0,
  dictionary: [],
  bookmarks: [],
  fawaid: [],
  themeMode: "light",
  darkMode: false,
  transcriptHovered: false,
  userIsAdmin: !isPublicWeb(),
  userPlan: isPublicWeb() ? "free" : "pro",
  canChangeModel: !isPublicWeb(),
  canUseProFeatures: !isPublicWeb(),
  boxMode: false,
  drawMode: false,
  drawInteractMode: true,
  drawTool: "highlight",
  drawColor: "#facc15",
  drawStraight: false,
  drawFillShapes: false,
  drawDashedShapes: false,
  drawFontFamily: "Noto Naskh Arabic",
  drawFontSize: 18,
  drawFontWeight: 600,
  qalamAngle: 38,
  calligraphyGuides: false,
  tashkeelOpen: false,
  studioOpen: false,
  lastFocusedEditable: null,
  editingTextNoteId: null,
  redoStacks: {},
  drawSizes: { highlight: "md", pen: "md", eraser: "md", shape: "md" },
  lastDrawnPageId: null,
  textNotes: {},
  drawings: {},
  blankPages: {},
  activeDrawStroke: null,
  spreadMode: false,
  viewMode: "single",
  sentenceMode: false,
  currentSentenceResult: null,
  currentSentencePage: null,
  loopA: null,
  loopB: null,
  boxDrag: null,
  currentBoxResult: null,
  currentBoxPage: null,
  holdSubtitle: true,
  autoPauseCue: false,
  lastDisplayedCueIndex: -1,
  lastAutoPausedCueIndex: -1,
  toastTimer: null,
};

const els = {
  setupScreen: document.querySelector("#setupScreen"),
  librarySection: document.querySelector("#librarySection"),
  libraryCount: document.querySelector("#libraryCount"),
  libraryList: document.querySelector("#libraryList"),
  libraryEmpty: document.querySelector("#libraryEmpty"),
  addBookButton: document.querySelector("#addBookButton"),
  emptyAddBookButton: document.querySelector("#emptyAddBookButton"),
  playbackDock: document.querySelector("#playbackDock"),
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
  attachedMediaName: document.querySelector("#attachedMediaName"),
  attachMediaInput: document.querySelector("#attachMediaInput"),
  attachMediaButton: document.querySelector("#attachMediaButton"),
  removeMediaButton: document.querySelector("#removeMediaButton"),
  attachedSrtName: document.querySelector("#attachedSrtName"),
  attachSrtInput: document.querySelector("#attachSrtInput"),
  attachSrtButton: document.querySelector("#attachSrtButton"),
  removeSrtButton: document.querySelector("#removeSrtButton"),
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
  tashkilToggleButton: document.querySelector("#tashkilToggleButton"),
  annotationsToggleButton: document.querySelector("#annotationsToggleButton"),
  heatmapToggleButton: document.querySelector("#heatmapToggleButton"),
  railHeatmapBtn: document.querySelector("#railHeatmapBtn"),
  outlineToggleButton: document.querySelector("#outlineToggleButton"),
  outlineSidebar: document.querySelector("#outlineSidebar"),
  closeOutlineButton: document.querySelector("#closeOutlineButton"),
  outlineList: document.querySelector("#outlineList"),
  outlineEmpty: document.querySelector("#outlineEmpty"),
  jumpPageForm: document.querySelector("#jumpPageForm"),
  jumpPageInput: document.querySelector("#jumpPageInput"),
  dictionaryButton: document.querySelector("#dictionaryButton"),
  dictionaryCountBadge: document.querySelector("#dictionaryCountBadge"),
  lookupProviderSelect: document.querySelector("#lookupProviderSelect"),
  sourceLanguageSelect: document.querySelector("#sourceLanguageSelect"),
  arabicDialectSelect: document.querySelector("#arabicDialectSelect"),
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
  prefetchNext5Toggle: document.querySelector("#prefetchNext5Toggle"),
  prefetchNext5Status: document.querySelector("#prefetchNext5Status"),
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
  lookupRegisterLabel: document.querySelector("#lookupRegisterLabel"),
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
  rereadLookupWordButton: document.querySelector("#rereadLookupWordButton"),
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
  reconnectMediaBanner: document.querySelector("#reconnectMediaBanner"),
  reconnectMediaLabel: document.querySelector("#reconnectMediaLabel"),
  reconnectMediaBtn: document.querySelector("#reconnectMediaBtn"),
  dismissReconnectBtn: document.querySelector("#dismissReconnectBtn"),
  homeDarkModeButton: document.querySelector("#homeDarkModeButton"),
  darkModeButton: document.querySelector("#darkModeButton"),
  boxModeButton: document.querySelector("#boxModeButton"),
  drawModeButton: document.querySelector("#drawModeButton"),
  addBlankPageButton: document.querySelector("#addBlankPageButton"),
  spreadModeButton: document.querySelector("#spreadModeButton"),
  drawToolbar: document.querySelector("#drawToolbar"),
  drawNavGroup: document.querySelector("#drawNavGroup"),
  drawExportPdfButton: document.querySelector("#drawExportPdfButton"),
  exportPdfButton: document.querySelector("#exportPdfButton"),
  drawStraightToggle: document.querySelector("#drawStraightToggle"),
  drawSizeGroup: document.querySelector("#drawSizeGroup"),
  drawToolLasso: document.querySelector("#drawToolLasso"),
  drawUndoButton: document.querySelector("#drawUndoButton"),
  drawRedoButton: document.querySelector("#drawRedoButton"),
  drawFillToggle: document.querySelector("#drawFillToggle"),
  drawDashedToggle: document.querySelector("#drawDashedToggle"),
  drawCustomColorInput: document.querySelector("#drawCustomColorInput"),
  drawFontFamilySelect: document.querySelector("#drawFontFamilySelect"),
  drawFontSizeSelect: document.querySelector("#drawFontSizeSelect"),
  drawFontWeightSelect: document.querySelector("#drawFontWeightSelect"),
  qalamAngleSelect: document.querySelector("#qalamAngleSelect"),
  calligraphyGuidesToggle: document.querySelector("#calligraphyGuidesToggle"),
  tashkeelBarToggle: document.querySelector("#tashkeelBarToggle"),
  tashkeelRow: document.querySelector("#tashkeelRow"),
  drawClearPageButton: document.querySelector("#drawClearPageButton"),
  drawInsertPageButton: document.querySelector("#drawInsertPageButton"),
  closeDrawToolbarButton: document.querySelector("#closeDrawToolbarButton"),
  exportObsidianButton: document.querySelector("#exportObsidianButton"),
  exportBackupButton: document.querySelector("#exportBackupButton"),
  restoreBackupButton: document.querySelector("#restoreBackupButton"),
  restoreBackupInput: document.querySelector("#restoreBackupInput"),
  loopAButton: document.querySelector("#loopAButton"),
  loopBButton: document.querySelector("#loopBButton"),
  loopRangeLabel: document.querySelector("#loopRangeLabel"),
  loopClearButton: document.querySelector("#loopClearButton"),
  fawaidButton: document.querySelector("#fawaidButton"),
  fawaidCountBadge: document.querySelector("#fawaidCountBadge"),
  bookmarksButton: document.querySelector("#bookmarksButton"),
  bookmarksCountBadge: document.querySelector("#bookmarksCountBadge"),
  transcriptButton: document.querySelector("#transcriptButton"),
  holdSubtitleToggle: document.querySelector("#holdSubtitleToggle"),
  autoPauseCueToggle: document.querySelector("#autoPauseCueToggle"),
  bookmarksPanel: document.querySelector("#bookmarksPanel"),
  closeBookmarksButton: document.querySelector("#closeBookmarksButton"),
  bookmarksSummary: document.querySelector("#bookmarksSummary"),
  addBookmarkForm: document.querySelector("#addBookmarkForm"),
  bookmarkTitleInput: document.querySelector("#bookmarkTitleInput"),
  bookmarksEmpty: document.querySelector("#bookmarksEmpty"),
  bookmarksList: document.querySelector("#bookmarksList"),
  transcriptPanel: document.querySelector("#transcriptPanel"),
  closeTranscriptButton: document.querySelector("#closeTranscriptButton"),
  transcriptSummary: document.querySelector("#transcriptSummary"),
  transcriptSearchInput: document.querySelector("#transcriptSearchInput"),
  transcriptEmpty: document.querySelector("#transcriptEmpty"),
  transcriptList: document.querySelector("#transcriptList"),
  transcriptFlowHint: document.querySelector("#transcriptFlowHint"),
  fawaidPanel: document.querySelector("#fawaidPanel"),
  closeFawaidButton: document.querySelector("#closeFawaidButton"),
  fawaidSummary: document.querySelector("#fawaidSummary"),
  fawaidSearchInput: document.querySelector("#fawaidSearchInput"),
  fawaidFilterSelect: document.querySelector("#fawaidFilterSelect"),
  fawaidEmpty: document.querySelector("#fawaidEmpty"),
  fawaidList: document.querySelector("#fawaidList"),
  exportFawaidMdButton: document.querySelector("#exportFawaidMdButton"),
  exportFawaidJsonButton: document.querySelector("#exportFawaidJsonButton"),
  clearFawaidButton: document.querySelector("#clearFawaidButton"),
  boxLookupBackdrop: document.querySelector("#boxLookupBackdrop"),
  boxLookupPanel: document.querySelector("#boxLookupPanel"),
  boxModalHeading: document.querySelector("#boxModalHeading"),
  closeBoxLookupButton: document.querySelector("#closeBoxLookupButton"),
  boxLookupLoading: document.querySelector("#boxLookupLoading"),
  boxLookupError: document.querySelector("#boxLookupError"),
  boxLookupContent: document.querySelector("#boxLookupContent"),
  boxExtractedText: document.querySelector("#boxExtractedText"),
  boxMeaningText: document.querySelector("#boxMeaningText"),
  boxTranslationText: document.querySelector("#boxTranslationText"),
  boxNotesSection: document.querySelector("#boxNotesSection"),
  boxNotesText: document.querySelector("#boxNotesText"),
  fawaidTitleInput: document.querySelector("#fawaidTitleInput"),
  fawaidPersonalNoteInput: document.querySelector("#fawaidPersonalNoteInput"),
  boxSaveFawaidButton: document.querySelector("#boxSaveFawaidButton"),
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


function makeMediaKey(fileOrName, size = 0) {
  const name = typeof fileOrName === "string"
    ? fileOrName.trim().toLowerCase()
    : String(fileOrName?.name || "").trim().toLowerCase();
  const bytes = typeof fileOrName === "string" ? Number(size || 0) : Number(fileOrName?.size || 0);
  if (!name) return "";
  return bytes > 0 ? `${name}::${bytes}` : name;
}

function readTimestampStore() {
  try {
    const parsed = JSON.parse(storageGet(MEDIA_TIMESTAMPS_KEY, "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeTimestampStore(store) {
  storageSet(MEDIA_TIMESTAMPS_KEY, JSON.stringify(store));
}

function saveMediaTimestampPersistent({ bookId = "", mediaFile = null, mediaName = "", time = 0, allowZero = false }) {
  const numeric = Number(time);
  if (!Number.isFinite(numeric) || numeric < 0) return;
  if (numeric < 1 && !allowZero) return;

  const store = readTimestampStore();
  const fileKey = mediaFile ? makeMediaKey(mediaFile) : "";
  const nameKey = makeMediaKey(mediaFile?.name || mediaName, 0);
  const now = Date.now();

  if (bookId && fileKey) store[`bm:${bookId}::${fileKey}`] = { time: numeric, updatedAt: now };
  if (bookId && nameKey) store[`bn:${bookId}::${nameKey}`] = { time: numeric, updatedAt: now };
  if (fileKey) store[`m:${fileKey}`] = { time: numeric, updatedAt: now };
  if (nameKey) store[`n:${nameKey}`] = { time: numeric, updatedAt: now };
  if (bookId) store[`b:${bookId}`] = { time: numeric, mediaName: mediaFile?.name || mediaName || "", updatedAt: now };
  writeTimestampStore(store);
}

function loadMediaTimestampPersistent({ bookId = "", mediaFile = null, mediaName = "" }) {
  const store = readTimestampStore();
  const fileKey = mediaFile ? makeMediaKey(mediaFile) : "";
  const nameKey = makeMediaKey(mediaFile?.name || mediaName, 0);
  const keys = [
    bookId && fileKey ? `bm:${bookId}::${fileKey}` : "",
    bookId && nameKey ? `bn:${bookId}::${nameKey}` : "",
    fileKey ? `m:${fileKey}` : "",
    nameKey ? `n:${nameKey}` : "",
    bookId ? `b:${bookId}` : "",
  ].filter(Boolean);

  for (const key of keys) {
    const t = Number(store[key]?.time || 0);
    if (Number.isFinite(t) && t > 0) return t;
  }
  return 0;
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
  ["root", "Root", "الجذر", "مادہ"],
  ["pattern", "Pattern / wazn", "الوزن", "وزن"],
  ["form", "Derived form", "الباب", "باب"],
  ["tense", "Tense / aspect", "الزمن", "زمانہ"],
  ["mood", "Mood", "الحالة الإعرابية", "اعرابی حالت"],
  ["person", "Person", "الشخص", "صیغہ"],
  ["gender", "Gender", "الجنس", "جنس"],
  ["number", "Number", "العدد", "عدد"],
  ["case", "Case", "الإعراب", "اعراب"],
  ["definiteness", "Definiteness", "التعريف", "معرفہ / نکرہ"],
  ["past", "Past", "الماضي", "ماضی"],
  ["present", "Present", "المضارع", "مضارع"],
  ["imperative", "Imperative", "الأمر", "امر"],
  ["verbalNoun", "Verbal noun", "المصدر", "مصدر"],
  ["activeParticiple", "Active participle", "اسم الفاعل", "اسم فاعل"],
  ["passiveParticiple", "Passive participle", "اسم المفعول", "اسم مفعول"],
  ["singular", "Singular", "المفرد", "واحد"],
  ["dual", "Dual", "المثنى", "تثنیہ"],
  ["plural", "Plural", "الجمع", "جمع"],
  ["masculine", "Masculine", "المذكر", "مذکر"],
  ["feminine", "Feminine", "المؤنث", "مؤنث"],
  ["definite", "Definite form", "المعرّف", "معرفہ"],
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
  els.toast.textContent = publicServiceMessage(message);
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

function setFile() {
  validateSetup();
}

function validateSetup() {
  if (els.startButton) els.startButton.disabled = !state.pdfFile;
}

async function readSrtFile(file) {
  const text = await file.text();
  const cues = parseSrt(text);
  if (!cues.length) throw new Error("No valid subtitle cues were found in that SRT file.");
  return cues;
}

async function loadPdfJs() {
  if (state.pdfjs) return state.pdfjs;
  if (!pdfJsLoadPromise) {
    pdfJsLoadPromise = (async () => {
      // Vite copies the exact, matched legacy module and worker from public/vendor.
      const pdfjs = await import(/* @vite-ignore */ PDFJS_LOCAL_URL);
      if (typeof pdfjs.getDocument !== "function") throw new Error("Bundled PDF reader is invalid.");
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_LOCAL_WORKER_URL;
      state.pdfjs = pdfjs;
      state.pdfJsSource = "bundled";
      return pdfjs;
    })().catch((error) => {
      pdfJsLoadPromise = null;
      throw error;
    });
  }
  return pdfJsLoadPromise;
}

function timeoutSignal(ms) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function localPdfServerReady(timeoutMs = 800) {
  try {
    const response = await apiFetch("/api/health", { cache: "no-store", signal: timeoutSignal(timeoutMs) });
    if (!response.ok) return false;
    const health = await response.json();
    return health.ok === true && Boolean(health.renderer);
  } catch { return false; }
}

async function waitForLocalPdfServer(maxMs = 25000) {
  const deadline = Date.now() + maxMs;
  do {
    if (await localPdfServerReady(700)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 350));
  } while (Date.now() < deadline);
  return false;
}

function getPdfPageCount() {
  if (state.pdfBackend === "pdfjs") return state.pdfDocument?.numPages || 0;
  if (state.pdfBackend === "server") return state.serverPageSizes.length;
  return 0;
}

function getTotalStudyPageCount() {
  const baseCount = getPdfPageCount();
  if (baseCount <= 0) return 0;
  return baseCount + getBookBlankPages().length;
}

function updatePageIndicatorDisplay(pageNumber = state.currentPage || 1, activeEl = null) {
  if (!els.pageIndicator) return;
  const totalSheets = getTotalStudyPageCount();
  if (totalSheets <= 0) return;

  let currentSheet = clampNumber(Number(pageNumber || 1), 1, totalSheets);
  const allSheets = els.pdfPages ? [...els.pdfPages.querySelectorAll(".pdf-page")] : [];
  if (allSheets.length) {
    const targetEl = activeEl && allSheets.includes(activeEl)
      ? activeEl
      : getPageWrapper(pageNumber);
    const idx = targetEl ? allSheets.indexOf(targetEl) : -1;
    if (idx >= 0) {
      currentSheet = idx + 1;
    }
  }
  els.pageIndicator.textContent = `${currentSheet} / ${totalSheets}`;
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
    await apiFetch(`${PDF_SERVER_API}/${encodeURIComponent(sessionId)}`, { method: "DELETE", signal: timeoutSignal(1500) });
  } catch {
    // The local server clears temporary sessions when it shuts down.
  }
}

async function openPdfWithLocalServer() {
  if (!await localPdfServerReady()) throw new Error("The local document service is not ready.");

  const formData = new FormData();
  formData.append("pdf", state.pdfFile, state.pdfFile.name);
  els.pdfStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Preparing PDF locally…';

  const response = await apiFetch(`${PDF_SERVER_API}/open`, {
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

let serverPdfReopenPromise = null;
async function reopenExpiredServerPdfSession(staleSessionId) {
  if (!state.pdfFile || state.pdfBackend !== "server") return false;
  if (state.serverPdfSession && state.serverPdfSession !== staleSessionId) return true;
  if (serverPdfReopenPromise) return serverPdfReopenPromise;

  serverPdfReopenPromise = (async () => {
    try {
      if (!await localPdfServerReady(1500)) return false;
      const formData = new FormData();
      formData.append("pdf", state.pdfFile, state.pdfFile.name);
      const response = await apiFetch(`${PDF_SERVER_API}/open`, {
        method: "POST",
        body: formData,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.sessionId || !Array.isArray(payload.pageSizes) || !payload.pageSizes.length) {
        return false;
      }
      state.serverPdfSession = payload.sessionId;
      state.serverPdfHash = payload.pdfHash || state.serverPdfHash;
      state.serverPageSizes = payload.pageSizes;
      return true;
    } catch {
      return false;
    } finally {
      serverPdfReopenPromise = null;
    }
  })();

  return serverPdfReopenPromise;
}

async function openPdfWithPdfJs() {
  const pdfjs = await loadPdfJs();
  const pdfData = new Uint8Array(await state.pdfFile.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data: pdfData,
    cMapUrl: new URL("cmaps/", PDFJS_ASSET_ROOT).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", PDFJS_ASSET_ROOT).href,
    wasmUrl: new URL("wasm/", PDFJS_ASSET_ROOT).href,
    iccUrl: new URL("iccs/", PDFJS_ASSET_ROOT).href,
    isEvalSupported: false,
    disableWorkerRendering: true,
    enableWebGPU: false,
    useSystemFonts: true,
    useWorkerFetch: false,
  });
  try {
    const document = await loadingTask.promise;
    if (!document.numPages) throw new Error("The document has no pages.");
    state.pdfDocument = document;
    state.pdfBackend = "pdfjs";
    state.serverPdfSession = null;
    // Hash lazily only if OCR is requested; rendering works even without Web Crypto.
    state.serverPdfHash = null;
    state.serverPageSizes = [];
    state.currentPage = 1;
    return document;
  } catch (error) {
    await loadingTask.destroy().catch(() => {});
    throw error;
  }
}

function releaseObjectUrls() {
  if (state.mediaUrl) URL.revokeObjectURL(state.mediaUrl);
  if (state.pdfUrl) URL.revokeObjectURL(state.pdfUrl);
  state.mediaUrl = null;
  state.pdfUrl = null;
}


function scheduleProgressSave() {
  if (!state.currentBookId || els.readerScreen.classList.contains("is-hidden")) return;
  clearTimeout(state.progressSaveTimer);
  state.progressSaveTimer = window.setTimeout(() => {
    void saveCurrentReadingProgress();
  }, 500);
}

async function saveCurrentReadingProgress() {
  if (!state.currentBookId || els.readerScreen.classList.contains("is-hidden") || !getPdfPageCount()) return;
  const maxScroll = Math.max(1, els.pdfScroll.scrollHeight - els.pdfScroll.clientHeight);
  const scrollRatio = clampNumber(els.pdfScroll.scrollTop / maxScroll, 0, 1);
  const patch = {
    lastPage: state.currentPage || 1,
    pageCount: getTotalStudyPageCount() || 0,
    lastScrollRatio: scrollRatio,
  };
  if (state.mediaFile) {
    const current = Number.isFinite(els.mediaElement.currentTime) ? els.mediaElement.currentTime : 0;
    const effectiveTime = state.mediaRestorePending ? state.pendingRestoreMediaTime : current;
    if (effectiveTime > 0 || !state.mediaRestorePending) {
      patch.lastMediaTime = effectiveTime;
      saveMediaTimestampPersistent({
        bookId: state.currentBookId,
        mediaFile: state.mediaFile,
        mediaName: state.mediaFile.name,
        time: effectiveTime,
        allowZero: false,
      });
    }
  }
  try {
    await updateBookProgress(state.currentBookId, patch);
    scheduleCloudBookPatch(state.currentBookId, patch);
  } catch {
    // IndexedDB may be unavailable in private browsing.
  }
}


function canUseProFeatures() {
  return !isPublicWeb() || Boolean(state.canUseProFeatures || state.userIsAdmin || state.userPlan === "pro");
}

function canChangeAiModel() {
  return !isPublicWeb() || Boolean(state.canChangeModel || state.userIsAdmin);
}

function showProLockedNotice() {
  const msg = state.uiLang === "ar"
    ? "هذه الميزة متاحة للخطة الاحترافية (Pro) أو المشرف فقط حالياً."
    : state.uiLang === "ur"
      ? "یہ فیچر فی الحال صرف Pro پلان یا ایڈمن کے لیے دستیاب ہے۔"
      : "This feature is currently disabled for standard accounts (Pro / Admin only).";
  showToast(msg, { kind: "warning", duration: 2800 });
}

function ensureEntitlementStyles() {
  if (document.getElementById("mutalaahEntitlementCss")) return;
  const style = document.createElement("style");
  style.id = "mutalaahEntitlementCss";
  style.textContent = `
    .is-pro-locked { opacity: .45 !important; cursor: not-allowed !important; }
    button.is-pro-locked::after {
      content: "PRO";
      margin-inline-start: 6px;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: .62rem;
      font-weight: 800;
      letter-spacing: .04em;
      background: rgba(148, 163, 184, .22);
      color: inherit;
      vertical-align: middle;
    }
    .setting-pro-locked { opacity: .55; }
    .setting-pro-locked input { pointer-events: none; }
  `;
  document.head.appendChild(style);
}

function applyUserEntitlements() {
  ensureEntitlementStyles();
  const allowModel = canChangeAiModel();
  const allowPro = canUseProFeatures();
  document.body.dataset.allowTransfer = allowModel ? "1" : "0";
  const allowHeatmap = !isPublicWeb() && allowModel;
  document.body.dataset.allowHeatmap = allowHeatmap ? "1" : "0";
  if (els.heatmapToggleButton) els.heatmapToggleButton.hidden = !allowHeatmap;
  if (els.railHeatmapBtn) els.railHeatmapBtn.hidden = !allowHeatmap;
  document.querySelectorAll('a[href*="study-transfer.html"]').forEach((el) => {
    el.hidden = !allowModel;
  });

  const logsBtn = document.getElementById("openAdminLogsBtn");
  if (logsBtn) {
    logsBtn.hidden = !allowModel;
    if (allowModel && !logsBtn.dataset.boundLogs) {
      logsBtn.dataset.boundLogs = "1";
      logsBtn.addEventListener("click", () => {
        import("./admin-logs.js").then((m) => m.openAdminLogs()).catch((err) => showToast(err.message, { kind: "error" }));
      });
    }
    if (allowModel && window.location.hash === "#logs" && !window.__mutalaahAutoOpenedLogs) {
      window.__mutalaahAutoOpenedLogs = true;
      import("./admin-logs.js").then((m) => m.openAdminLogs()).catch(() => {});
    }
  }

  // 1. Lock / hide LLM model selector for non-admins
  if (els.geminiModelInput) {
    els.geminiModelInput.disabled = !allowModel;
    const modelRow = els.geminiModelInput.closest("label, .setting-row, .settings-row, .setting-item");
    if (modelRow) modelRow.hidden = !allowModel;
  }

  // 2. Disable Sentence, Box, Lasso, and Auto-preload next 5 pages for general users
  const proBtns = [
    document.querySelector("#sentenceModeButton"),
    els.boxModeButton || document.querySelector("#boxModeButton"),
    els.drawToolLasso || document.querySelector("#drawToolLasso"),
  ].filter(Boolean);
  for (const btn of proBtns) {
    btn.disabled = !allowPro;
    btn.setAttribute("aria-disabled", String(!allowPro));
    btn.classList.toggle("is-pro-locked", !allowPro);
  }

  if (els.prefetchNext5Toggle) {
    els.prefetchNext5Toggle.disabled = !allowPro;
    const row = els.prefetchNext5Toggle.closest("label, .setting-row, .settings-row, .setting-item");
    if (row) row.classList.toggle("setting-pro-locked", !allowPro);
    if (!allowPro) {
      els.prefetchNext5Toggle.checked = false;
      state.autoPrefetchNextPages = false;
      if (typeof stopNextPagesPrefetch === "function") {
        try { stopNextPagesPrefetch({ clearAttempted: false }); } catch {}
      }
    }
  }

  // Force-exit any gated mode if user lost Pro/Admin entitlement
  if (!allowPro) {
    if (state.boxMode && typeof setBoxMode === "function") {
      try { setBoxMode(false); } catch { state.boxMode = false; }
    }
    if (state.sentenceMode) {
      state.sentenceMode = false;
      document.querySelector("#sentenceModeButton")?.classList.remove("is-active");
      document.querySelector("#sentenceModeButton")?.setAttribute("aria-pressed", "false");
    }
    if (state.drawTool === "lasso") {
      state.drawTool = "highlight";
    }
  }
}

// Capture-phase guard so clicks & Q/B shortcuts cannot bypass Pro-gated controls
document.addEventListener("click", (event) => {
  if (canUseProFeatures()) return;
  const locked = event.target?.closest?.("#sentenceModeButton, #boxModeButton, #drawToolLasso, #prefetchNext5Toggle");
  if (!locked) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (locked.id === "prefetchNext5Toggle") locked.checked = false;
  showProLockedNotice();
}, true);

window.addEventListener("keydown", (event) => {
  if (canUseProFeatures()) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (els.readerScreen?.classList.contains("is-hidden")) return;
  const tag = (event.target?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || event.target?.isContentEditable) return;
  const key = String(event.key || "").toLowerCase();
  if (key === "q" || key === "b") {
    event.preventDefault();
    event.stopImmediatePropagation();
    showProLockedNotice();
  }
}, true);

async function loadServerConfig() {
  if (isPublicWeb() && !publicCloudActive()) {
    state.userIsAdmin = false;
    state.userPlan = "free";
    state.canChangeModel = false;
    state.canUseProFeatures = false;
    state.geminiConfigured = false;
    state.geminiConfigLoaded = true;
    applyUserEntitlements();
    updateGeminiOptionState();
    return;
  }
  try {
    const response = await apiFetch("/api/config", { cache: "no-store" });
    if (!response.ok) {
      state.geminiConfigLoaded = true;
      if (isPublicWeb()) state.geminiConfigured = false;
      updateGeminiOptionState();
      return;
    }
    const config = await response.json().catch(() => ({}));
    state.userIsAdmin = config.isAdmin === true || !isPublicWeb();
    state.userPlan = String(config.plan || (state.userIsAdmin ? "pro" : "free"));
    state.canChangeModel = config.canChangeModel !== undefined ? Boolean(config.canChangeModel) : state.userIsAdmin;
    state.canUseProFeatures = config.canUseProFeatures !== undefined ? Boolean(config.canUseProFeatures) : (state.userIsAdmin || state.userPlan === "pro");
    state.geminiConfigured = config.aiConfigured === true || config.geminiConfigured === true || config.openaiConfigured === true;
    state.geminiConfigLoaded = true;
    const configuredProviders = Array.isArray(config.configuredProviders) ? config.configuredProviders : [];
    const serverDefault = normalizeAiModel(config.aiModel || config.geminiModel || config.openaiModel || DEFAULT_GEMINI_MODEL);
    const storedRaw = storageGet("captionReader.geminiModel", "");
    const storedNorm = storedRaw ? normalizeAiModel(storedRaw) : "";
    const lastServerDefault = storageGet("captionReader.lastServerModel", "");
    const storedProv = storedNorm.includes("/") ? storedNorm.split("/")[0].toLowerCase() : "";

    // Automatically adopt the new backend default when:
    //  1) no model is stored yet, OR
    //  2) the stored model's provider is no longer configured on the backend (e.g. switched OpenAI -> Gemini), OR
    //  3) the user changed LLM_MODEL / provider in .env since last load.
    const storedProviderMissing = Boolean(
      storedNorm && !state.geminiApiKey && configuredProviders.length > 0 && storedProv && !configuredProviders.includes(storedProv)
    );
    const serverDefaultChanged = Boolean(lastServerDefault && lastServerDefault !== serverDefault);
    if (!canChangeAiModel() || !storedNorm || storedProviderMissing || serverDefaultChanged) {
      state.geminiModel = serverDefault;
      storageSet("captionReader.geminiModel", state.geminiModel);
    } else {
      state.geminiModel = storedNorm;
    }
    storageSet("captionReader.lastServerModel", serverDefault);

    if (els.geminiModelInput) {
      if (![...els.geminiModelInput.options].some((o) => o.value === state.geminiModel)) {
        const customOpt = document.createElement("option");
        customOpt.value = state.geminiModel;
        customOpt.textContent = state.geminiModel;
        els.geminiModelInput.appendChild(customOpt);
      }
      els.geminiModelInput.value = state.geminiModel;
    }
    applyUserEntitlements();
    updateGeminiOptionState();
    if (state.geminiConfigured && !state.geminiApiKey && els.geminiStatus) {
      const provList = configuredProviders.length ? configuredProviders.join(", ") : (config.aiProvider || "ready");
      const routerTag = config.litellmInstalled ? " · LiteLLM" : "";
      els.geminiStatus.textContent = `Mutalaah AI ready (${provList}${routerTag})`;
      els.geminiStatus.dataset.kind = "success";
    }
  } catch {
    // /api/config is optional when the frontend is opened without the local server.
    state.geminiConfigLoaded = true;
    updateGeminiOptionState();
  }
}

function getCurrentBookTitleForAi() {
  const raw = state.preparedBook?.manifest?.title || state.pdfFile?.name || "";
  return String(raw).replace(/\.pdf$/i, "").trim();
}

function readBookDialectStore() {
  try {
    const parsed = JSON.parse(storageGet(BOOK_DIALECTS_STORAGE_KEY, "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function loadDialectForCurrentBook() {
  const store = readBookDialectStore();
  const key = getCurrentBookKey();
  const saved = store[key] || storageGet("captionReader.arabicDialect", "auto") || "auto";
  state.arabicDialect = saved;
  if (els.arabicDialectSelect) els.arabicDialectSelect.value = saved;
  return saved;
}

function saveDialectForCurrentBook(dialect) {
  const clean = String(dialect || "auto").trim() || "auto";
  state.arabicDialect = clean;
  storageSet("captionReader.arabicDialect", clean);
  if (state.currentBookId || state.pdfFile) {
    const store = readBookDialectStore();
    store[getCurrentBookKey()] = clean;
    storageSet(BOOK_DIALECTS_STORAGE_KEY, JSON.stringify(store));
  }
  if (els.arabicDialectSelect) els.arabicDialectSelect.value = clean;
}

function captureBookCover(pageNumber, wrapper) {
  if (pageNumber !== 1 || !state.currentBookId) return;
  const canvas = wrapper?.querySelector("canvas");
  if (!canvas || !canvas.width || !canvas.height) return;
  try {
    const thumbWidth = 240;
    const thumbHeight = Math.round((canvas.height / canvas.width) * thumbWidth);
    const thumb = document.createElement("canvas");
    thumb.width = thumbWidth;
    thumb.height = thumbHeight;
    const ctx = thumb.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, thumbWidth, thumbHeight);
    ctx.drawImage(canvas, 0, 0, thumbWidth, thumbHeight);
    const coverDataUrl = thumb.toDataURL("image/jpeg", 0.72);
    void updateBookProgress(state.currentBookId, { coverDataUrl });
  } catch {
    // Ignore canvas export errors.
  }
}

let homeDashboard = null;
let libraryRenderSequence = 0;
async function renderLibrary() {
  if (!els.libraryList) return;
  const sequence = ++libraryRenderSequence;
  try {
    const allBooks = await listBooks();
    if (sequence !== libraryRenderSequence) return;
    const webLibrary = getRuntimeKind() === "web";
    document.querySelector("#personalLibraryTitle")?.classList.remove("is-hidden");
    if (webLibrary) void renderPreparedLibrary({lang:state.uiLang,books:allBooks,openBook:openSavedBook,toast:showToast,onLibraryChanged:renderLibrary}).catch(error=>console.warn("Prepared library:",error));
    const books = allBooks.filter(book => (!book.prepared || book.hasPdfBlob) && isBookVisibleForCurrentAccount(book));
    const hasBooks = books.length > 0;
    if (els.libraryCount) {
      els.libraryCount.textContent = formatBookCount(books.length);
    }
    const shelfMetaRow = document.querySelector("#shelfMetaRow");
    shelfMetaRow?.classList.toggle("is-hidden", !hasBooks);
    const homeFabDock = document.querySelector("#homeFabDock");
    homeFabDock?.classList.remove("is-hidden");
    els.libraryEmpty?.classList.toggle("is-hidden", hasBooks);
    els.libraryList.classList.toggle("is-hidden", !hasBooks);
    els.libraryList.replaceChildren();

    const dict = getUiDict();
    for (const book of books) {
      const tile = document.createElement("article");
      tile.className = "book-tile";
      tile.dataset.bookId = book.id;
      tile.tabIndex = 0;
      tile.setAttribute("aria-label", book.title || book.pdfName || "Book");

      const cover = document.createElement("div");
      cover.className = "book-cover" + (book.coverStyle ? " has-gilaf" : "");
      if (book.coverStyle) {
        cover.appendChild(buildGilafCoverElement(book.coverStyle, book.title || book.pdfName));
      } else if (book.coverDataUrl) {
        const img = document.createElement("img");
        img.src = book.coverDataUrl;
        img.alt = book.title || book.pdfName;
        img.loading = "lazy";
        cover.appendChild(img);
      } else {
        cover.appendChild(buildGilafCoverElement("ivory-minimal", book.title || book.pdfName));
      }

      const coverBtn = document.createElement("button");
      coverBtn.type = "button";
      coverBtn.className = "book-tile-cover-btn";
      coverBtn.title = dict.coverHeading || "Change cover / Gilaf";
      coverBtn.setAttribute("aria-label", `Change cover for ${book.title}`);
      coverBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 5.5A3.5 3.5 0 0 1 7.5 2H19v18H7.5A3.5 3.5 0 0 0 4 22z"/><path d="M8 7h7M8 11h5"/></svg>';
      coverBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openCoverPickerModal(book);
      });
      cover.appendChild(coverBtn);

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "book-tile-delete";
      deleteBtn.title = "Remove from library";
      deleteBtn.setAttribute("aria-label", `Remove ${book.title}`);
      deleteBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>';
      deleteBtn.addEventListener("click", async (event) => {
        event.stopPropagation();
        const confirmText = state.uiLang === "ar" ? "هل تريد إزالة هذا الكتاب من الجهاز؟" : state.uiLang === "ur" ? "کیا یہ کتاب آلے سے ہٹانی ہے؟" : "Remove this book from this device?";
        if (!window.confirm(confirmText)) return;
        try {
          if (book.prepared) await removePreparedDownload(book.id);
          else { await deleteCloudBook(book); await deleteBook(book.id); }
          await renderLibrary();
        } catch (error) { showToast(publicServiceMessage(error.message), { kind: "error" }); }
      });
      cover.appendChild(deleteBtn);

      if (book.pageCount > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((book.lastPage / book.pageCount) * 100)));
        const progressTrack = document.createElement("div");
        progressTrack.className = "book-progress-track";
        const progressFill = document.createElement("div");
        progressFill.className = "book-progress-fill";
        progressFill.style.width = `${pct}%`;
        progressTrack.appendChild(progressFill);
        cover.appendChild(progressTrack);
      }

      const body = document.createElement("div");
      body.className = "book-tile-body";
      const title = document.createElement("strong");
      title.className = "book-tile-title";
      setDirectionalText(title, book.title || book.pdfName);
      title.title = book.title || book.pdfName;

      const meta = document.createElement("div");
      meta.className = "book-tile-meta";
      const isAr = state.uiLang === "ar" || state.uiLang === "ur";
      const pageLabel = document.createElement("span");
      pageLabel.className = "book-page-quiet";
      pageLabel.textContent = book.pageCount
        ? (isAr ? `ص ${book.lastPage} من ${book.pageCount}` : `p. ${book.lastPage} / ${book.pageCount}`)
        : (isAr ? `ص ${book.lastPage}` : `p. ${book.lastPage}`);
      meta.appendChild(pageLabel);

      if (book.hasMedia) {
        const mediaDot = document.createElement("span");
        mediaDot.className = "book-media-quiet";
        mediaDot.textContent = book.lastMediaTime > 0
          ? `· ▶ ${formatTime(book.lastMediaTime, book.lastMediaTime >= 3600)}`
          : "· ▶";
        meta.appendChild(mediaDot);
      }

      body.append(title, meta);
      tile.append(cover, body);
      tile.addEventListener("click", () => void openSavedBook(book.id));
      tile.addEventListener("keydown", event => {
        if (event.target === tile && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault(); void openSavedBook(book.id);
        }
      });
      els.libraryList.appendChild(tile);
    }
    homeDashboard?.update(allBooks, state.uiLang);
  } catch (err) {
    console.error("Mutalaah renderLibrary error:", err);
    homeDashboard?.showError();
  }
}

async function resolveFileFromHandle(handle) {
  if (!handle || typeof handle.getFile !== "function") return null;
  try {
    if (typeof handle.queryPermission === "function") {
      let perm = await handle.queryPermission({ mode: "read" });
      if (perm !== "granted" && typeof handle.requestPermission === "function") {
        perm = await handle.requestPermission({ mode: "read" });
      }
      if (perm !== "granted") return null;
    }
    return await handle.getFile();
  } catch {
    return null;
  }
}

let openingSavedBook = false;
async function openSavedBook(bookId, { pageNumber, mediaTime } = {}) {
  if (openingSavedBook) return;
  openingSavedBook = true;
  try {
    let record = await getBook(bookId);
    if (!record) {
      showToast("That book could not be loaded from storage.", { kind: "warning" });
      await renderLibrary();
      return;
    }
    if (!record.pdfBlob && record.pdfHash && publicCloudActive()) {
      showToast(state.uiLang === "ar" ? "جارٍ تنزيل الكتاب من مكتبتك السحابية…" : "Downloading book from your cloud library…", { duration: 4000 });
      const downloaded = await downloadCloudPdfForBook(record);
      if (downloaded) record = { ...record, pdfBlob: downloaded };
    }
    if (!record.pdfBlob) {
      showToast("That book could not be loaded from local storage.", { kind: "warning" });
      await renderLibrary();
      return;
    }
    const prepared = record.prepared ? await getPreparedBook(record.id) : null;
    if (record.prepared && (!prepared || prepared.packSha256 !== record.prepared.packSha256)) {
      throw new Error("The prepared word maps are missing. Remove the download and download the complete book again.");
    }
    state.preparedBook = prepared;
    state.pdfFile = record.pdfBlob instanceof File
      ? record.pdfBlob
      : new File([record.pdfBlob], record.pdfName || "document.pdf", { type: "application/pdf" });

    let restoredMedia = state.sessionMediaFiles.get(record.id) || null;
    if (!restoredMedia && record.mediaBlob) {
      restoredMedia = record.mediaBlob instanceof File
        ? record.mediaBlob
        : new File([record.mediaBlob], record.mediaName || "media");
    }
    if (!restoredMedia && record.mediaHandle) {
      restoredMedia = await resolveFileFromHandle(record.mediaHandle);
    }
    if (restoredMedia) {
      state.sessionMediaFiles.set(record.id, restoredMedia);
    }

    state.mediaFile = restoredMedia;
    state.expectedMediaName = record.mediaName || "";
    state.pendingMediaHandle = !restoredMedia && record.mediaHandle ? record.mediaHandle : null;
    state.srtFile = record.srtBlob
      ? (record.srtBlob instanceof File ? record.srtBlob : new File([record.srtBlob], record.srtName || "subtitles.srt"))
      : null;
    state.currentBookId = record.id;
    const explicitPage = Number.isInteger(Number(pageNumber)) && Number(pageNumber) > 0;
    state.pendingRestorePage = explicitPage ? Number(pageNumber) : Number(record.lastPage || 1);
    state.pendingRestoreScrollRatio = explicitPage ? 0 : Number(record.lastScrollRatio || 0);
    const persistentTime = loadMediaTimestampPersistent({
      bookId: record.id,
      mediaFile: restoredMedia,
      mediaName: state.expectedMediaName,
    });
    const explicitMediaTime = mediaTime != null && Number.isFinite(Number(mediaTime)) && Number(mediaTime) >= 0;
    state.pendingRestoreMediaTime = explicitMediaTime ? Number(mediaTime) : Math.max(Number(record.lastMediaTime || 0), persistentTime);
    state.mediaRestorePending = (explicitMediaTime || state.pendingRestoreMediaTime > 0) && Boolean(state.mediaFile);
    await startSession({ fromLibrary: true });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not open saved book.", { kind: "error" });
  } finally { openingSavedBook = false; }
}

function restoreLastReadingPosition() {
  const pageCount = getPdfPageCount();
  const targetPage = clampNumber(Number(state.pendingRestorePage || 1), 1, Math.max(1, pageCount));
  const targetRatio = Number(state.pendingRestoreScrollRatio || 0);

  if (targetPage <= 1 && targetRatio <= 0.005) return;

  requestAnimationFrame(() => {
    const targetWrapper = getPageWrapper(targetPage);
    if (targetRatio > 0.005) {
      const maxScroll = Math.max(0, els.pdfScroll.scrollHeight - els.pdfScroll.clientHeight);
      els.pdfScroll.scrollTop = targetRatio * maxScroll;
    } else if (targetWrapper) {
      targetWrapper.scrollIntoView({ behavior: "auto", block: "start" });
    }
    if (targetWrapper) {
      void renderPdfPage(targetPage, targetWrapper);
    }
    state.zoomAnchorPage = null;
    state.currentPage = targetPage;
    updatePageIndicatorDisplay(targetPage, targetWrapper);
    if ((state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) {
      void prefetchPageWordMaps(targetPage);
    }
    state.pendingRestorePage = 1;
    state.pendingRestoreScrollRatio = 0;
  });
}


function syncAttachedMediaUi() {
  const hasMedia = Boolean(state.mediaFile);
  const hasCaptions = Boolean(state.srtFile && state.cues.length > 0);

  els.readerScreen.classList.toggle("no-media", !hasMedia);
  els.readerScreen.classList.toggle("no-captions", !hasCaptions);

  const d = typeof getUiDict === "function" ? getUiDict() : {};
  if (els.attachedMediaName) {
    els.attachedMediaName.textContent = hasMedia
      ? `${state.mediaFile.name} · ${formatBytes(state.mediaFile.size)}`
      : (state.expectedMediaName ? `${state.expectedMediaName} (${d.clickReconnect || "click Reconnect"})` : (d.noneAttached || "None attached"));
  }
  if (els.attachMediaButton) {
    els.attachMediaButton.textContent = hasMedia ? (d.replaceBtn || "Replace") : (state.expectedMediaName ? (d.reconnectBtn || "Reconnect") : (d.attachBtn || "Attach"));
  }
  if (els.removeMediaButton) {
    els.removeMediaButton.classList.toggle("is-hidden", !hasMedia);
  }

  if (els.attachedSrtName) {
    els.attachedSrtName.textContent = state.srtFile
      ? `${state.srtFile.name} · ${state.cues.length} ${d.cuesUnit || "cues"}`
      : (d.noneAttached || "None attached");
  }
  if (els.attachSrtButton) {
    els.attachSrtButton.textContent = state.srtFile ? (d.replaceBtn || "Replace") : (d.attachBtn || "Attach");
  }
  if (els.removeSrtButton) {
    els.removeSrtButton.classList.toggle("is-hidden", !state.srtFile);
  }
  if (els.reconnectMediaBanner) {
    const showReconnect = !hasMedia && Boolean(state.expectedMediaName);
    els.reconnectMediaBanner.classList.toggle("is-hidden", !showReconnect);
    if (showReconnect && els.reconnectMediaLabel) {
      const timeStr = state.pendingRestoreMediaTime > 0
        ? ` · ${formatTime(state.pendingRestoreMediaTime, state.pendingRestoreMediaTime >= 3600)}`
        : "";
      els.reconnectMediaLabel.textContent = `${state.expectedMediaName}${timeStr}`;
    }
  }
}

async function attachMediaToCurrentBook(file, mediaHandle = null) {
  if (!file) return;
  if (state.mediaUrl) URL.revokeObjectURL(state.mediaUrl);
  const rememberedTime = loadMediaTimestampPersistent({
    bookId: state.currentBookId || "",
    mediaFile: file,
    mediaName: file.name,
  });
  const restoreTime = Math.max(
    state.expectedMediaName === file.name ? Number(state.pendingRestoreMediaTime || 0) : 0,
    rememberedTime,
  );
  state.mediaFile = file;
  state.expectedMediaName = file.name;
  state.pendingMediaHandle = null;
  if (state.currentBookId) {
    state.sessionMediaFiles.set(state.currentBookId, file);
  }
  state.mediaUrl = URL.createObjectURL(file);
  if (restoreTime > 0) {
    state.pendingRestoreMediaTime = restoreTime;
    state.mediaRestorePending = true;
  } else {
    state.pendingRestoreMediaTime = 0;
    state.mediaRestorePending = false;
  }
  els.mediaElement.src = state.mediaUrl;
  els.mediaName.textContent = file.name;
  syncAttachedMediaUi();
  updateCaption();
  if (state.currentBookId) {
    await updateBookProgress(state.currentBookId, {
      mediaBlob: file,
      mediaHandle: mediaHandle || null,
      mediaName: file.name,
      lastMediaTime: restoreTime,
    }).catch(() => {});
  }
  showToast(
    restoreTime > 0
      ? `Resumed ${file.name} at ${formatTime(restoreTime, restoreTime >= 3600)}.`
      : `Attached ${file.name} to this book.`,
    { kind: "success" },
  );
}

async function removeMediaFromCurrentBook() {
  els.mediaElement.pause();
  els.mediaElement.removeAttribute("src");
  els.mediaElement.load();
  if (state.mediaUrl) URL.revokeObjectURL(state.mediaUrl);
  state.mediaUrl = null;
  state.mediaFile = null;
  state.expectedMediaName = "";
  state.pendingRestoreMediaTime = 0;
  state.mediaRestorePending = false;
  if (state.currentBookId) {
    state.sessionMediaFiles.delete(state.currentBookId);
  }
  els.mediaName.textContent = "";
  syncAttachedMediaUi();
  if (state.currentBookId) {
    await updateBookProgress(state.currentBookId, {
      mediaBlob: null,
      mediaHandle: null,
      mediaName: "",
      lastMediaTime: 0,
    }).catch(() => {});
  }
  clearAbLoop();
  showToast("Removed media from this book.");
}

async function attachSrtToCurrentBook(file) {
  if (!file) return;
  try {
    const cues = await readSrtFile(file);
    state.srtFile = file;
    state.cues = cues;
    state.activeCueIndex = -1;
    if (els.cueTime) els.cueTime.textContent = `${cues.length} subtitle cues loaded`;
    syncAttachedMediaUi();
    updateCaption();
    renderTranscript();
    if (state.currentBookId) {
      await updateBookProgress(state.currentBookId, {
        srtBlob: file,
        srtName: file.name,
      }).catch(() => {});
    }
    showToast(`Attached ${file.name} (${cues.length} cues).`, { kind: "success" });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not read SRT file.", { kind: "error" });
  }
}

async function removeSrtFromCurrentBook() {
  state.srtFile = null;
  state.cues = [];
  state.activeCueIndex = -1;
  if (els.captionText) els.captionText.textContent = "";
  if (els.cueTime) els.cueTime.textContent = "";
  syncAttachedMediaUi();
  renderTranscript();
  if (state.currentBookId) {
    await updateBookProgress(state.currentBookId, {
      srtBlob: null,
      srtName: "",
    }).catch(() => {});
  }
  showToast("Removed subtitles from this book.");
}

async function startSession({ fromLibrary = false, autoScanFirstPage = !fromLibrary } = {}) {
  if (els.startButton) els.startButton.disabled = true;
  if (els.setupMessage) { els.setupMessage.classList.add("is-hidden"); }

  try {
    state.wordMapGeneration++;
    state.lookupCache.clear();
    if (!fromLibrary) {
      state.preparedBook = null;
      const saved = await saveBook({
        pdfFile: state.pdfFile,
        mediaFile: state.mediaFile,
        srtFile: state.srtFile,
        coverStyle: state.pendingCoverStyle || "",
      }).catch(() => null);
      state.pendingCoverStyle = "";
      state.currentBookId = saved?.id || makeBookId(state.pdfFile);
      state.expectedMediaName = saved?.mediaName || "";
      state.pendingMediaHandle = saved?.mediaHandle || null;
      if (!state.mediaFile && state.sessionMediaFiles.has(state.currentBookId)) {
        state.mediaFile = state.sessionMediaFiles.get(state.currentBookId);
      }
      if (!state.mediaFile && saved?.mediaBlob) {
        state.mediaFile = saved.mediaBlob instanceof File
          ? saved.mediaBlob
          : new File([saved.mediaBlob], saved.mediaName || "media");
      }
      state.pendingRestorePage = Number(saved?.lastPage || 1);
      state.pendingRestoreScrollRatio = Number(saved?.lastScrollRatio || 0);
      const persistentTime = loadMediaTimestampPersistent({
        bookId: state.currentBookId,
        mediaFile: state.mediaFile,
        mediaName: state.expectedMediaName,
      });
      if (saved && publicCloudActive()) {
        const uid = getSignedInUserIdSync();
        if (uid) await updateBookProgress(saved.id, { cloudUserId: uid }).catch(() => {});
        void uploadBookToCloud({ ...saved, cloudUserId: uid }, state.pdfFile);
      }
      state.pendingRestoreMediaTime = Math.max(Number(saved?.lastMediaTime || 0), persistentTime);
      state.mediaRestorePending = state.pendingRestoreMediaTime > 0 && Boolean(state.mediaFile);
    }

    state.cues = state.srtFile ? await readSrtFile(state.srtFile) : [];
    state.activeCueIndex = -1;
    state.pageText.clear();
    state.ocrCache.clear();
    state.pageWordMaps.clear();
    state.pageWordMapRequests.clear();
    state.pageTashkilMaps.clear();
    state.pageTashkilRequests.clear();
    state.pageBundles.clear();
    state.pageBundleRequests.clear();
    state.inFlightWordLookups.clear();
    stopNextPagesPrefetch({ clearAttempted: true });
    releaseObjectUrls();

    state.pdfUrl = URL.createObjectURL(state.pdfFile);
    const hasMedia = Boolean(state.mediaFile);
    const hasCaptions = Boolean(state.srtFile && state.cues.length > 0);

    syncAttachedMediaUi();

    if (hasMedia) {
      state.mediaUrl = URL.createObjectURL(state.mediaFile);
      els.mediaElement.src = state.mediaUrl;
      els.mediaName.textContent = state.mediaFile.name;
    } else {
      els.mediaElement.pause();
      els.mediaElement.removeAttribute("src");
      els.mediaElement.load();
      els.mediaName.textContent = "";
    }

    els.documentName.textContent = state.preparedBook?.manifest.title || state.pdfFile.name;
    loadDialectForCurrentBook();
    syncPreparedReaderSettings();
    if (els.captionText) els.captionText.textContent = hasMedia ? "Press play to begin." : "";
    if (els.cueTime) els.cueTime.textContent = hasCaptions ? `${state.cues.length} subtitle cues loaded` : "";

    els.setupScreen.classList.add("is-hidden");
    els.readerScreen.classList.remove("is-hidden");
    await loadPdfDocument({ autoScanFirstPage });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not open the PDF.", { kind: "error" });
    if (els.startButton) els.startButton.disabled = false;
  }
}


function goToPdfPage(pageNumber) {
  const pageCount = getPdfPageCount();
  const target = clampNumber(Number(pageNumber || 1), 1, Math.max(1, pageCount));
  state.zoomAnchorPage = null;
  const wrapper = getPageWrapper(target);
  if (wrapper) {
    wrapper.scrollIntoView({ behavior: "smooth", block: "start" });
    void renderPdfPage(target, wrapper);
  }
  state.currentPage = target;
  updatePageIndicatorDisplay(target, wrapper);
  highlightActiveOutlineItem();
  scheduleProgressSave();
  if ((state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) {
    clearTimeout(state.prefetchOcrTimer);
    state.prefetchOcrTimer = null;
    state.prefetchOcrTargetPage = target;
    void prefetchPageWordMaps(target);
  }
  if (state.tashkilMode) {
    clearTimeout(state.tashkilTimer);
    state.tashkilTimer = null;
    state.tashkilTargetPage = target;
    void ensurePageTashkil(target, wrapper);
  }
  if (state.autoPrefetchNextPages) {
    scheduleNextPagesPrefetch(target);
  }
}

function highlightActiveOutlineItem() {
  if (!els.outlineList || !state.outlineItems.length) return;
  let activeIndex = -1;
  for (let i = 0; i < state.outlineItems.length; i += 1) {
    if (state.outlineItems[i].page <= state.currentPage) activeIndex = i;
    else break;
  }
  els.outlineList.querySelectorAll(".outline-item").forEach((btn, idx) => {
    btn.classList.toggle("is-active", idx === activeIndex);
  });
}

function renderOutlineSidebar() {
  if (!els.outlineList || !els.outlineEmpty) return;
  els.outlineList.replaceChildren();
  const items = state.outlineItems || [];
  els.outlineEmpty.classList.toggle("is-hidden", items.length > 0);
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "outline-item";
    btn.style.paddingLeft = `${10 + Math.max(0, (item.level - 1) * 12)}px`;

    const titleSpan = document.createElement("span");
    titleSpan.className = "outline-item-title";
    setDirectionalText(titleSpan, item.title);

    const pageSpan = document.createElement("span");
    pageSpan.className = "outline-item-page";
    pageSpan.textContent = `p. ${item.page}`;

    btn.append(titleSpan, pageSpan);
    btn.addEventListener("click", () => goToPdfPage(item.page));
    els.outlineList.appendChild(btn);
  }
  highlightActiveOutlineItem();
}

async function loadPdfOutline() {
  const pageCount = getPdfPageCount();
  if (els.jumpPageInput && pageCount > 0) {
    els.jumpPageInput.max = String(pageCount);
    els.jumpPageInput.placeholder = `1–${pageCount}`;
  }
}

function setOutlineOpen(open) {
  state.outlineOpen = Boolean(open);
  els.outlineSidebar?.classList.toggle("is-hidden", !state.outlineOpen);
  els.outlineToggleButton?.classList.toggle("is-active", state.outlineOpen);
  els.outlineToggleButton?.setAttribute("aria-pressed", String(state.outlineOpen));
  if (state.outlineOpen) {
    void loadPdfOutline();
    window.setTimeout(() => els.jumpPageInput?.focus(), 40);
  }
}

function setLookupAvailability(available) {
  state.lookupAvailable = available;
  els.lookupModeButton.disabled = !available;
  if (!available) setLookupMode(false);
}

async function loadPdfDocument({ autoScanFirstPage = false } = {}) {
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
  await state.pdfDocument?.destroy?.().catch(() => {});
  state.pdfDocument = null;
  state.pdfBackend = null;
  await closeServerPdfSession();

  const failures = [];

  // Keep the established local renderer (including server-side word rereading) when ready.
  // A slow PyInstaller startup or an unavailable API must not block offline reading.
  if (!state.preparedBook && shouldUseLocalPdfServer() && await localPdfServerReady(500)) {
    try { await openPdfWithLocalServer(); }
    catch (error) { failures.push(`Local renderer: ${error.message || error}`); }
  }
  if (!state.pdfBackend) {
    try { await openPdfWithPdfJs(); }
    catch (error) { failures.push(`Bundled reader: ${error.message || error}`); }
  }
  // Prepared books prefer browser-only rendering. Allow a local development renderer
  // as a fallback, never upload a prepared PDF to a hosted API just to read it.
  if (!isPublicWeb() && !state.pdfBackend && state.preparedBook && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && await localPdfServerReady(500)) {
    try { await openPdfWithLocalServer(); }
    catch (error) { failures.push(`Local renderer: ${error.message || error}`); }
  }
  if (!state.pdfBackend && getRuntimeKind() === "tauri") {
    els.pdfStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Starting local document service…';
    if (await waitForLocalPdfServer()) {
      try { await openPdfWithLocalServer(); }
      catch (error) { failures.push(`Local renderer: ${error.message || error}`); }
    } else { failures.push("Local document service did not become ready."); }
  }

  const pageCount = getPdfPageCount();
  if (state.preparedBook && state.pdfBackend && pageCount !== state.preparedBook.manifest.pageCount) {
    failures.push("The PDF page count does not match its prepared word maps.");
    await state.pdfDocument?.destroy?.().catch(()=>{});
    state.pdfDocument = null; state.pdfBackend = null;
    await closeServerPdfSession();
  }
  if (state.pdfBackend && pageCount > 0) {
    els.pdfStatus.classList.add("is-hidden");
    const initialTargetPage = clampNumber(Number(state.pendingRestorePage || 1), 1, Math.max(1, pageCount));
    buildPagePlaceholders();
    updatePageIndicatorDisplay(1);
    void loadPdfOutline();
    restoreLastReadingPosition();
    scheduleProgressSave();
    if (autoScanFirstPage && !state.preparedBook && pageOcrModeEnabled()) {
      const scanPage = initialTargetPage || 1;
      void ensurePageWordMap(scanPage, getPageWrapper(scanPage), { silent: false }).catch(() => {});
    } else if (initialTargetPage <= 1 && (state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) {
      void prefetchPageWordMaps(1);
    }
    if (state.autoPrefetchNextPages) {
      scheduleNextPagesPrefetch(initialTargetPage || 1, { delayMs: 600 });
    }
    showToast(state.preparedBook ? "Prepared book ready · word selection is available offline." : "Document ready.", { duration: 2200 });
    return;
  }

  setLookupAvailability(false);
  els.zoomOutButton.disabled = true;
  els.zoomInButton.disabled = true;
  els.pdfStatus.classList.add("is-hidden");
  els.pageIndicator.textContent = "PDF could not be rendered";
  const details = failures.join("\n");
  console.error("Mutalaah PDF loading failed", details);

  const errorCard = document.createElement("section");
  errorCard.className = "pdf-error-card";
  const title = document.createElement("h2");
  title.textContent = "The PDF renderer did not start";
  const message = document.createElement("p");
  message.textContent = "The local document reader could not open this file. Retry, or check that the file is a valid PDF and the application was installed completely.";
  const technical = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Technical details";
  const pre = document.createElement("pre");
  pre.textContent = details || "No renderer reported an error message.";
  technical.append(summary, pre);
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "secondary-action pdf-open-external";
  openButton.textContent = "Retry opening PDF";
  openButton.addEventListener("click", () => { openButton.disabled = true; void loadPdfDocument(); });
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

function isLowEndMobileDevice() {
  const narrow = typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 768px)")?.matches);
  const lowMem = typeof navigator !== "undefined" && Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 4;
  return narrow || lowMem;
}

function getOptimalCanvasOutputScale() {
  const dpr = window.devicePixelRatio || 1;
  return Math.min(dpr, isLowEndMobileDevice() ? 1.25 : 1.75);
}

function pruneRenderedPages(centerPage, keepRadius = isLowEndMobileDevice() ? 2 : 4) {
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

function computeActivePageFromViewport() {
  if (!els.pdfScroll || !els.pdfPages) return null;
  const scrollRect = els.pdfScroll.getBoundingClientRect();
  if (!scrollRect.width || !scrollRect.height) return null;

  const sheets = els.pdfPages.children;
  if (!sheets.length) return null;

  const focusX = scrollRect.left + scrollRect.width * 0.5;
  const focusY = scrollRect.top + scrollRect.height * 0.42;
  let best = null;
  let bestScore = -1;

  for (let i = 0; i < sheets.length; i += 1) {
    const el = sheets[i];
    if (!el.classList.contains("pdf-page")) continue;
    const rect = el.getBoundingClientRect();
    const overlapX = Math.max(0, Math.min(rect.right, scrollRect.right) - Math.max(rect.left, scrollRect.left));
    const overlapY = Math.max(0, Math.min(rect.bottom, scrollRect.bottom) - Math.max(rect.top, scrollRect.top));
    const visibleArea = overlapX * overlapY;
    if (visibleArea <= 0) continue;

    // Primary metric: actual visible pixel area inside the scroll viewport.
    // Small 12% bonus for the page covering the upper-center reading focal point so
    // an exact 50/50 split doesn't jitter between two adjacent pages.
    const coversFocus = focusY >= rect.top && focusY <= rect.bottom && focusX >= rect.left && focusX <= rect.right;
    const score = visibleArea * (coversFocus ? 1.12 : 1.0);
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function syncActivePageFromViewport({ triggerPrefetch = true, immediatePrefetch = false } = {}) {
  const bestEl = computeActivePageFromViewport();
  if (!bestEl) return;
  const isBlank = bestEl.classList.contains("blank-note-page");
  let page = isBlank
    ? Number(bestEl.dataset.afterPage)
    : Number(bestEl.dataset.pageNumber);
  if (!Number.isFinite(page)) return;

  if (state.zoomAnchorPage) {
    const anchorWrapper = getPageWrapper(state.zoomAnchorPage);
    const anchorRect = anchorWrapper?.getBoundingClientRect();
    const scrollRect = els.pdfScroll.getBoundingClientRect();
    const anchorStillVisible = anchorRect
      && anchorRect.bottom > scrollRect.top + 8
      && anchorRect.top < scrollRect.bottom - 8;
    if (anchorStillVisible) page = state.zoomAnchorPage;
    else state.zoomAnchorPage = null;
  }

  const pageChanged = state.currentPage !== page;
  state.currentPage = page;
  updatePageIndicatorDisplay(page, isBlank ? bestEl : null);
  highlightActiveOutlineItem();
  if (pageChanged) {
    scheduleProgressSave();
    window.requestAnimationFrame(() => pruneRenderedPages(page));
    if (state.autoPrefetchNextPages) {
      scheduleNextPagesPrefetch(page);
    }
  }

  if ((state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) {
    const activeWrapper = getPageWrapper(page);
    if (state.pageWordMaps.has(page)) {
      if (activeWrapper && activeWrapper.dataset.rendered === "true" && !activeWrapper.querySelector(".page-ocr-word-layer")) {
        renderPageWordMapLayer(page, state.pageWordMaps.get(page), activeWrapper);
      }
    } else if (triggerPrefetch) {
      if (immediatePrefetch) {
        clearTimeout(state.prefetchOcrTimer);
        state.prefetchOcrTimer = null;
        state.prefetchOcrTargetPage = page;
        void prefetchPageWordMaps(page);
      } else if (state.prefetchOcrTargetPage !== page || state.prefetchOcrTimer === null) {
        clearTimeout(state.prefetchOcrTimer);
        state.prefetchOcrTargetPage = page;
        state.prefetchOcrTimer = window.setTimeout(() => {
          state.prefetchOcrTimer = null;
          if (state.currentPage === page && (state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) {
            void prefetchPageWordMaps(page);
          }
        }, 120);
      }
    }
  }

  if (state.tashkilMode) {
    const activeWrapper = getPageWrapper(page);
    if (state.pageTashkilMaps.has(page)) {
      if (activeWrapper?.dataset.rendered === "true" && !activeWrapper.querySelector(".page-tashkil-layer")) {
        renderPageTashkilLayer(page, activeWrapper);
      }
    } else if (triggerPrefetch) {
      if (immediatePrefetch) {
        clearTimeout(state.tashkilTimer);
        state.tashkilTimer = null;
        state.tashkilTargetPage = page;
        void ensurePageTashkil(page, activeWrapper);
      } else if (state.tashkilTargetPage !== page || state.tashkilTimer === null) {
        clearTimeout(state.tashkilTimer);
        state.tashkilTargetPage = page;
        state.tashkilTimer = window.setTimeout(() => {
          state.tashkilTimer = null;
          if (state.currentPage === page && state.tashkilMode) {
            void ensurePageTashkil(page, getPageWrapper(page));
          }
        }, 180);
      }
    }
  }
}

function scheduleActivePageSync() {
  if (state.activePageRaf !== null) return;
  state.activePageRaf = window.requestAnimationFrame(() => {
    state.activePageRaf = null;
    syncActivePageFromViewport({ triggerPrefetch: true, immediatePrefetch: false });
  });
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
    const availableWidth = getPageAvailableWidth();
    if (size?.width && size?.height) {
      const cssScale = (availableWidth / size.width) * state.zoom;
      wrapper.style.width = `${size.width * cssScale}px`;
      wrapper.style.height = `${size.height * cssScale}px`;
      wrapper.style.aspectRatio = "auto";
      wrapper.style.minHeight = "0";
      wrapper.style.marginInline = "auto";
    } else {
      const targetWidth = Math.round(availableWidth * state.zoom);
      wrapper.style.width = `${targetWidth}px`;
      wrapper.style.height = `${Math.round(targetWidth / ratio)}px`;
      wrapper.style.aspectRatio = "auto";
      wrapper.style.minHeight = "0";
      wrapper.style.marginInline = "auto";
    }
    wrapper.addEventListener("click", handlePdfPageClick);
    wrapper.appendChild(createPagePlaceholder(pageNumber));
    fragment.appendChild(wrapper);

    for (const blankPage of getBookBlankPages(pageNumber)) {
      fragment.appendChild(createBlankPageElement(blankPage, pageNumber));
    }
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
      () => {
        scheduleActivePageSync();
      },
      { root: els.pdfScroll, threshold: [0.05, 0.25, 0.5, 0.75] },
    );

    for (const page of els.pdfPages.children) {
      state.pdfObserver.observe(page);
      state.pageObserver.observe(page);
    }
  } else {
    for (const page of [...els.pdfPages.children].slice(0, 3)) renderVisiblePage(page);
  }

  const firstPage = els.pdfPages.querySelector(".pdf-page[data-page-number='1']");
  if (firstPage) renderVisiblePage(firstPage);

  refreshLookupLayerState();
}


const SENTENCE_STRONG_ANY_RE = /[.!?؟۔…]/u;
const SENTENCE_STRONG_END_RE = /[.!?؟۔…]+["'»”\])﴾\s]*$/u;
const SENTENCE_STRONG_START_RE = /^["'«“(\[﴿\s]*[.!?؟۔…]+/u;
const SENTENCE_SEMI_END_RE = /[؛;]+["'»”\])﴾\s]*$/u;
const SENTENCE_COMMA_END_RE = /[،,]+["'»”\])﴾\s]*$/u;
const SENTENCE_COLON_END_RE = /[:：]+["'»”\])﴾\s]*$/u;
const PURE_PUNCT_RE = /^[\s"'«»“”()\[\]﴿﴾.،,;؛!?؟۔…:\-–—·•=＝]+$/u;
const DECIMAL_NUM_RE = /^[\d\u0660-\u0669\u06F0-\u06F9]+[.,][\d\u0660-\u0669\u06F0-\u06F9]+$/u;
const SENTENCE_ABBREV_RE = /^(?:dr|mr|mrs|ms|prof|st|jr|sr|vs|etc|eg|ie|cf|no|vol|ch|fig|pp?|ص|ج|ط|ت|هـ|ه|م|د|أ)\.$/iu;
const SENTENCE_LIST_NUM_RE = /^[\d\u0660-\u0669\u06F0-\u06F9]{1,3}\.$/u;
const CLOSING_ONLY_RE = /^["'»”\])﴾]+$/u;
const PAGE_NUM_LINE_RE = /^[\s\-–—()\[\]\d\u0660-\u0669\u06F0-\u06F9]+$/u;
const FOOTNOTE_NUM_START_RE = /^(?:[\(\[]\s*[\d\u0660-\u0669\u06F0-\u06F9]{1,3}\s*[\)\]]|[\d\u0660-\u0669\u06F0-\u06F9]{1,3}\s*[-–—\)])/u;
const BULLET_START_RE = /^[•●▪▫❖◆\-–—]$/u;
const SENTENCE_LETTER_RE = /\p{L}/u;
const SENTENCE_DIGIT_RE = /[\d\u0660-\u0669\u06F0-\u06F9]/u;
const SENTENCE_ARABIC_CHARS_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/gu;
const SENTENCE_LATIN_CHARS_RE = /[A-Za-z]/g;

function calcMedian(values, fallback = 0) {
  if (!values || !values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function detectHorizontalRulesOnCanvas(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return [];
  if (Array.isArray(canvas.__mutalaahHorizontalRules)) return canvas.__mutalaahHorizontalRules;
  try {
    const sampleW = Math.min(360, canvas.width);
    const scale = sampleW / canvas.width;
    const sampleH = Math.max(1, Math.round(canvas.height * scale));
    const off = document.createElement("canvas");
    off.width = sampleW;
    off.height = sampleH;
    const ctx = off.getContext("2d", { willReadFrequently: true, alpha: false });
    if (!ctx) return [];
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, sampleW, sampleH);
    ctx.drawImage(canvas, 0, 0, sampleW, sampleH);
    const pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;

    const dark = new Uint8Array(sampleW * sampleH);
    for (let i = 0, p = 0; i < dark.length; i += 1, p += 4) {
      const lum = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
      dark[i] = lum < 178 ? 1 : 0;
    }

    const minRun = Math.max(24, Math.round(sampleW * 0.15));
    const candidates = [];
    for (let y = 2; y < sampleH - 2; y += 1) {
      const rowOffset = y * sampleW;
      let bestLen = 0;
      let bestX0 = 0;
      let bestX1 = 0;
      let runStart = -1;
      let gap = 0;
      for (let x = 0; x < sampleW; x += 1) {
        if (dark[rowOffset + x]) {
          if (runStart < 0) runStart = x;
          gap = 0;
          const curLen = x - runStart + 1;
          if (curLen > bestLen) {
            bestLen = curLen;
            bestX0 = runStart;
            bestX1 = x;
          }
        } else if (runStart >= 0) {
          gap += 1;
          if (gap > 2) {
            runStart = -1;
            gap = 0;
          }
        }
      }
      if (bestLen < minRun) continue;

      // Verify quiet whitespace bands above & below the rule (avoids dense text/illustrations)
      let aboveDark = 0;
      let aboveCount = 0;
      for (let ay = Math.max(0, y - 5); ay <= Math.max(0, y - 2); ay += 1) {
        const offY = ay * sampleW;
        for (let x = bestX0; x <= bestX1; x += 1) {
          aboveDark += dark[offY + x];
          aboveCount += 1;
        }
      }
      let belowDark = 0;
      let belowCount = 0;
      for (let by = Math.min(sampleH - 1, y + 2); by <= Math.min(sampleH - 1, y + 5); by += 1) {
        const offY = by * sampleW;
        for (let x = bestX0; x <= bestX1; x += 1) {
          belowDark += dark[offY + x];
          belowCount += 1;
        }
      }
      const aboveRatio = aboveCount ? aboveDark / aboveCount : 1;
      const belowRatio = belowCount ? belowDark / belowCount : 1;
      if (aboveRatio < 0.15 && belowRatio < 0.15) {
        candidates.push({
          y: y / sampleH,
          x0: bestX0 / sampleW,
          x1: bestX1 / sampleW,
        });
      }
    }

    const merged = [];
    for (const r of candidates) {
      const prev = merged[merged.length - 1];
      if (prev && Math.abs(r.y - prev.y) < 0.015) {
        prev.y = (prev.y + r.y) / 2;
        prev.x0 = Math.min(prev.x0, r.x0);
        prev.x1 = Math.max(prev.x1, r.x1);
      } else {
        merged.push({ ...r });
      }
    }
    canvas.__mutalaahHorizontalRules = merged;
    return merged;
  } catch {
    return [];
  }
}

function buildVisualLines(rawTokens) {
  const valid = [];
  for (const tok of rawTokens || []) {
    const raw = String(tok?.rawText || "").trim();
    const b = tok?.bounds;
    if (!raw || !b) continue;
    if (![b.x0, b.y0, b.x1, b.y1].every(Number.isFinite) || b.x1 <= b.x0 || b.y1 <= b.y0) continue;
    valid.push(tok);
  }
  if (!valid.length) return [];

  const letterHeights = [];
  for (const tok of valid) {
    const h = tok.bounds.y1 - tok.bounds.y0;
    if (SENTENCE_LETTER_RE.test(tok.rawText) && h > 0.004 && h < 0.085) {
      letterHeights.push(h);
    }
  }
  const medianH = calcMedian(letterHeights, 0.018);

  const primary = [];
  const secondary = [];
  for (const tok of valid) {
    const b = tok.bounds;
    const h = b.y1 - b.y0;
    tok._h = h;
    tok._cy = (b.y0 + b.y1) / 2;
    tok._cx = (b.x0 + b.x1) / 2;
    const hasLetter = SENTENCE_LETTER_RE.test(tok.rawText);
    const hasDigit = SENTENCE_DIGIT_RE.test(tok.rawText);
    if ((hasLetter && h >= medianH * 0.42) || (hasDigit && h >= medianH * 0.62)) {
      tok._isPrimary = true;
      primary.push(tok);
    } else {
      tok._isPrimary = false;
      secondary.push(tok);
    }
  }

  // 1. Cluster primary (substantial word) tokens into horizontal visual lines
  primary.sort((a, b) => a._cy - b._cy);
  const lines = [];
  for (const tok of primary) {
    const b = tok.bounds;
    let bestLine = null;
    let bestDist = Infinity;
    for (const ln of lines) {
      const overlap = Math.min(b.y1, ln.coreY1) - Math.max(b.y0, ln.coreY0);
      const minH = Math.max(0.002, Math.min(tok._h, ln.medianH));
      const dist = Math.abs(tok._cy - ln.cy);
      if (overlap >= 0.28 * minH || dist <= Math.max(tok._h, ln.medianH) * 0.48) {
        if (dist < bestDist) {
          bestDist = dist;
          bestLine = ln;
        }
      }
    }
    if (bestLine) {
      bestLine.tokens.push(tok);
      bestLine._y0s.push(b.y0);
      bestLine._y1s.push(b.y1);
      bestLine._hs.push(tok._h);
      bestLine.coreY0 = calcMedian(bestLine._y0s, b.y0);
      bestLine.coreY1 = calcMedian(bestLine._y1s, b.y1);
      bestLine.medianH = calcMedian(bestLine._hs, tok._h);
      bestLine.cy = (bestLine.coreY0 + bestLine.coreY1) / 2;
    } else {
      lines.push({
        tokens: [tok],
        _y0s: [b.y0],
        _y1s: [b.y1],
        _hs: [tok._h],
        coreY0: b.y0,
        coreY1: b.y1,
        medianH: tok._h,
        cy: tok._cy,
      });
    }
  }

  // 2. Snap secondary tokens (periods, commas, superscript footnote numbers, =) to their host line
  for (const tok of secondary) {
    let bestLine = null;
    let bestDist = Infinity;
    for (const ln of lines) {
      const topBand = ln.coreY0 - 0.42 * ln.medianH;
      const botBand = ln.coreY1 + 0.55 * ln.medianH;
      if (tok._cy >= topBand && tok._cy <= botBand) {
        const d = Math.abs(tok._cy - ln.cy);
        if (d < bestDist) {
          bestDist = d;
          bestLine = ln;
        }
      }
    }
    if (!bestLine) {
      for (const ln of lines) {
        const d = Math.abs(tok._cy - ln.cy);
        if (d <= medianH * 0.9 && d < bestDist) {
          bestDist = d;
          bestLine = ln;
        }
      }
    }
    if (bestLine) {
      bestLine.tokens.push(tok);
    } else {
      lines.push({
        tokens: [tok],
        _y0s: [tok.bounds.y0],
        _y1s: [tok.bounds.y1],
        _hs: [tok._h],
        coreY0: tok.bounds.y0,
        coreY1: tok.bounds.y1,
        medianH: tok._h,
        cy: tok._cy,
      });
    }
  }

  // 3. Sort visual lines top-to-bottom and tokens strictly in true RTL/LTR reading order
  lines.sort((a, b) => a.cy - b.cy);

  let pageAr = 0;
  let pageLa = 0;
  for (const tok of valid) {
    pageAr += (tok.rawText.match(SENTENCE_ARABIC_CHARS_RE) || []).length;
    pageLa += (tok.rawText.match(SENTENCE_LATIN_CHARS_RE) || []).length;
  }
  const pageRtl = pageAr > 0 ? pageAr >= pageLa : (state.documentLanguage === "Arabic" || state.documentLanguage === "Urdu");

  lines.forEach((ln, idx) => {
    let arC = 0;
    let laC = 0;
    for (const tok of ln.tokens) {
      arC += (tok.rawText.match(SENTENCE_ARABIC_CHARS_RE) || []).length;
      laC += (tok.rawText.match(SENTENCE_LATIN_CHARS_RE) || []).length;
    }
    ln.index = idx;
    ln.isRtl = (arC + laC > 0) ? arC >= laC : pageRtl;
    ln.tokens.sort((a, b) => (ln.isRtl ? b._cx - a._cx : a._cx - b._cx));
    for (const tok of ln.tokens) {
      tok.lineIndex = idx;
      tok._isMarginMarker = false;
    }

    // Detect floating "=" footnote continuation marker in margin
    ln.startsWithEq = false;
    if (ln.tokens.length >= 2 && /^[=＝]+$/.test(ln.tokens[0].rawText.trim())) {
      ln.startsWithEq = true;
      ln.tokens[0]._isMarginMarker = true;
    }

    const bodyToks = ln.tokens.filter((t) => !t._isMarginMarker);
    const activeToks = bodyToks.length ? bodyToks : ln.tokens;
    ln.x0 = Math.min(...activeToks.map((t) => t.bounds.x0));
    ln.x1 = Math.max(...activeToks.map((t) => t.bounds.x1));
    const primHs = activeToks.filter((t) => t._isPrimary).map((t) => t._h);
    ln.fontH = calcMedian(primHs, ln.medianH);
    ln.lineText = activeToks.map((t) => t.rawText.trim()).join(" ");
  });

  return lines;
}

function computeSegmentLineBoxes(tokens, linesByIndex = null) {
  const valid = (tokens || []).filter((t) => t?.bounds && !t._isMarginMarker && Number.isFinite(t.bounds.x0));
  if (!valid.length) return [];

  const grouped = new Map();
  for (const tok of valid) {
    const key = Number.isInteger(tok.lineIndex) ? tok.lineIndex : Math.round(((tok.bounds.y0 + tok.bounds.y1) / 2) * 100);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(tok);
  }

  const boxes = [];
  for (const [key, toks] of grouped.entries()) {
    const x0 = Math.min(...toks.map((t) => t.bounds.x0));
    const x1 = Math.max(...toks.map((t) => t.bounds.x1));
    const primToks = toks.filter((t) => t._isPrimary);
    const ySrc = primToks.length ? primToks : toks;
    const hostLine = linesByIndex?.get?.(key);
    const rawY0 = Math.min(...ySrc.map((t) => t.bounds.y0));
    const rawY1 = Math.max(...ySrc.map((t) => t.bounds.y1));
    const y0 = hostLine ? Math.min(hostLine.coreY0, rawY0) : rawY0;
    const y1 = hostLine ? Math.max(hostLine.coreY1, rawY1) : rawY1;
    boxes.push({
      x0: clampNumber(x0 - 0.003, 0, 1),
      y0: clampNumber(y0 - 0.0015, 0, 1),
      x1: clampNumber(x1 + 0.003, 0, 1),
      y1: clampNumber(y1 + 0.0015, 0, 1),
    });
  }
  boxes.sort((a, b) => a.y0 - b.y0);
  return boxes;
}

function splitOversizedSegmentTokens(tokens, maxWords = 46) {
  if (tokens.length <= maxWords) return [tokens];
  const mid = Math.floor(tokens.length / 2);
  const searchRadius = Math.max(6, Math.floor(tokens.length * 0.34));
  const lo = Math.max(4, mid - searchRadius);
  const hi = Math.min(tokens.length - 5, mid + searchRadius);

  const findBestCut = (regex) => {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = lo; i <= hi; i += 1) {
      if (regex.test(tokens[i].rawText.trim())) {
        const d = Math.abs(i - mid);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  };

  let cut = findBestCut(SENTENCE_SEMI_END_RE);
  if (cut < 0) cut = findBestCut(SENTENCE_COMMA_END_RE);
  if (cut < 0) cut = findBestCut(SENTENCE_COLON_END_RE);
  if (cut < 0) return [tokens];

  const left = tokens.slice(0, cut + 1);
  const right = tokens.slice(cut + 1);
  return [
    ...splitOversizedSegmentTokens(left, maxWords),
    ...splitOversizedSegmentTokens(right, maxWords),
  ];
}

function buildSentenceSegments(rawTokens, { canvas = null } = {}) {
  const lines = buildVisualLines(rawTokens);
  if (!lines.length) return [];

  const rules = canvas ? detectHorizontalRulesOnCanvas(canvas) : [];
  const linesByIndex = new Map(lines.map((ln) => [ln.index, ln]));

  // Page-level layout metrics from body lines (>= 3 primary words)
  const richLines = lines.filter((ln) => ln.tokens.filter((t) => t._isPrimary).length >= 3);
  const statLines = richLines.length ? richLines : lines;
  const xs0 = statLines.map((ln) => ln.x0).sort((a, b) => a - b);
  const xs1 = statLines.map((ln) => ln.x1).sort((a, b) => a - b);
  const bodyLeft = xs0[Math.floor(xs0.length * 0.15)] ?? 0.05;
  const bodyRight = xs1[Math.min(xs1.length - 1, Math.floor(xs1.length * 0.85))] ?? 0.95;
  const bodyWidth = Math.max(0.2, bodyRight - bodyLeft);
  const bodyFontH = calcMedian(statLines.map((ln) => ln.fontH), 0.018);

  const gaps = [];
  const steps = [];
  for (let i = 1; i < lines.length; i += 1) {
    const g = lines[i].coreY0 - lines[i - 1].coreY1;
    const s = lines[i].cy - lines[i - 1].cy;
    if (g > 0 && g < bodyFontH * 2.5) gaps.push(g);
    if (s > 0 && s < bodyFontH * 3.5) steps.push(s);
  }
  const typicalGap = calcMedian(gaps, bodyFontH * 0.45);
  const typicalStep = calcMedian(steps, bodyFontH * 1.45);

  // Detect Arabic poetry couplet lines (wide internal horizontal gap between hemistichs)
  for (const ln of lines) {
    ln.isPoetry = false;
    const bt = ln.tokens.filter((t) => !t._isMarginMarker);
    if (bt.length >= 4) {
      const gapThresh = Math.max(bodyWidth * 0.09, bodyFontH * 3.5);
      for (let k = 1; k < bt.length - 1; k += 1) {
        const hGap = ln.isRtl
          ? bt[k - 1].bounds.x0 - bt[k].bounds.x1
          : bt[k].bounds.x0 - bt[k - 1].bounds.x1;
        if (hGap > gapThresh && k >= 2 && (bt.length - k) >= 2) {
          ln.isPoetry = true;
          break;
        }
      }
    }
  }

  const shouldHardBreak = (prevLn, curLn) => {
    // 1. Crossed a printed horizontal footnote/section divider rule on the canvas
    for (const r of rules) {
      if (prevLn.cy < r.y && r.y < curLn.cy && r.x1 > bodyLeft && r.x0 < bodyRight) {
        return true;
      }
    }
    // 2. Poetry couplet or standalone page number line
    if (prevLn.isPoetry || curLn.isPoetry) return true;
    if (PAGE_NUM_LINE_RE.test(prevLn.lineText) || PAGE_NUM_LINE_RE.test(curLn.lineText)) return true;
    // 3. Paragraph / block vertical gap or line-step jump
    const gapY = curLn.coreY0 - prevLn.coreY1;
    const stepY = curLn.cy - prevLn.cy;
    if (gapY > Math.max(typicalGap * 1.65, bodyFontH * 1.05) || stepY > typicalStep * 1.48) {
      return true;
    }
    // 4. Font-size shift (body <-> footnote or heading <-> body)
    const sizeDiff = Math.abs(curLn.fontH - prevLn.fontH) / Math.max(curLn.fontH, prevLn.fontH, 1e-6);
    if (sizeDiff > 0.2) return true;
    // 5. Footnote continuation ("=") or footnote/bullet item start
    if (curLn.startsWithEq) return true;
    const firstNonMargin = curLn.tokens.find((t) => !t._isMarginMarker)?.rawText?.trim() || "";
    if (BULLET_START_RE.test(firstNonMargin)) return true;
    if (FOOTNOTE_NUM_START_RE.test(curLn.lineText) && (curLn.fontH < bodyFontH * 0.92 || curLn.cy > 0.52)) {
      return true;
    }
    // 6. Previous line ended early (end of paragraph / heading)
    const shortThresh = Math.max(bodyWidth * 0.13, bodyFontH * 3.2);
    if (prevLn.isRtl) {
      if (prevLn.x0 > bodyLeft + shortThresh) return true;
    } else if (prevLn.x1 < bodyRight - shortThresh) {
      return true;
    }
    // 7. Indented paragraph start (relative to BOTH previous line & body margin, so blockquotes stay intact)
    const indentThresh = Math.max(bodyFontH * 0.85, bodyWidth * 0.032);
    if (curLn.isRtl) {
      if (curLn.x1 < prevLn.x1 - indentThresh && curLn.x1 < bodyRight - indentThresh) return true;
    } else if (curLn.x0 > prevLn.x0 + indentThresh && curLn.x0 > bodyLeft + indentThresh) {
      return true;
    }
    return false;
  };

  const segments = [];
  let currentTokens = [];
  let parenDepth = 0;
  let parenTokens = 0;

  const commitChunk = (chunkTokens) => {
    const body = chunkTokens.filter((t) => !t._isMarginMarker);
    if (!body.length) return;
    const text = body
      .map((t) => t.rawText.trim())
      .join(" ")
      .replace(/\s+([.،,;؛!?؟۔…])/gu, "$1")
      .replace(/^[.!?؟۔…]+\s*/u, "")
      .replace(/\s+/g, " ")
      .trim();
    const cleaned = cleanWord(text);
    if (!text || !cleaned) return;
    const seg = {
      id: segments.length,
      text,
      tokens: body,
      lineBoxes: computeSegmentLineBoxes(body, linesByIndex),
    };
    for (const tok of body) {
      tok.segment = seg;
    }
    segments.push(seg);
  };

  const flushSegment = () => {
    if (!currentTokens.length) return;
    const body = currentTokens.filter((t) => !t._isMarginMarker);
    const uniqueLines = new Set(body.map((t) => t.lineIndex)).size;
    const chunks = (body.length > 46 || uniqueLines > 4)
      ? splitOversizedSegmentTokens(body, 46)
      : [body];
    for (const chunk of chunks) {
      commitChunk(chunk);
    }
    currentTokens = [];
    parenDepth = 0;
    parenTokens = 0;
  };

  for (let li = 0; li < lines.length; li += 1) {
    const ln = lines[li];
    if (li > 0 && shouldHardBreak(lines[li - 1], ln)) {
      flushSegment();
    }
    const toks = ln.tokens;
    for (let ti = 0; ti < toks.length; ti += 1) {
      const tok = toks[ti];
      const raw = String(tok.rawText || "").trim();
      if (!raw || tok._isMarginMarker) continue;

      const opens = (raw.match(/[(\[﴿«]/gu) || []).length;
      const closes = (raw.match(/[)\]﴾»]/gu) || []).length;
      parenDepth = Math.max(0, Math.min(3, parenDepth + opens - closes));
      if (parenDepth > 0) {
        parenTokens += 1;
        if (parenTokens > 14) {
          parenDepth = 0;
          parenTokens = 0;
        }
      } else {
        parenTokens = 0;
      }

      const isDecimal = DECIMAL_NUM_RE.test(raw);
      const isAbbrev = SENTENCE_ABBREV_RE.test(raw);
      const isListNum = currentTokens.length === 0 && SENTENCE_LIST_NUM_RE.test(raw);
      const isPurePunct = PURE_PUNCT_RE.test(raw);
      const hasStrong = !isDecimal && !isAbbrev && !isListNum && SENTENCE_STRONG_ANY_RE.test(raw);
      const startsStrong = !isDecimal && !isAbbrev && SENTENCE_STRONG_START_RE.test(raw);
      const endsStrong = !isDecimal && !isAbbrev && !isListNum && SENTENCE_STRONG_END_RE.test(raw);
      const endsSemi = SENTENCE_SEMI_END_RE.test(raw);

      if (isPurePunct) {
        if (hasStrong && parenDepth === 0) {
          if (currentTokens.length) {
            currentTokens.push(tok);
            if (ti + 1 < toks.length && CLOSING_ONLY_RE.test(toks[ti + 1].rawText.trim())) {
              currentTokens.push(toks[ti + 1]);
              ti += 1;
            }
            flushSegment();
          }
        } else if (endsSemi && parenDepth === 0 && currentTokens.length >= 22) {
          currentTokens.push(tok);
          flushSegment();
        } else if (currentTokens.length) {
          currentTokens.push(tok);
        }
        continue;
      }

      if (startsStrong && currentTokens.length && parenDepth === 0) {
        flushSegment();
      }

      currentTokens.push(tok);

      if (endsStrong && parenDepth === 0) {
        if (ti + 1 < toks.length && CLOSING_ONLY_RE.test(toks[ti + 1].rawText.trim())) {
          currentTokens.push(toks[ti + 1]);
          ti += 1;
        }
        flushSegment();
      } else if (endsSemi && parenDepth === 0 && currentTokens.length >= 22) {
        flushSegment();
      }
    }
  }

  flushSegment();
  return segments;
}

function findSentenceSegmentAtPoint(segments, xRatio, yRatio) {
  if (!Array.isArray(segments) || !segments.length) return null;
  for (const seg of segments) {
    for (const box of seg.lineBoxes || []) {
      if (xRatio >= box.x0 - 0.006 && xRatio <= box.x1 + 0.006 && yRatio >= box.y0 - 0.004 && yRatio <= box.y1 + 0.004) {
        return seg;
      }
    }
  }
  return null;
}

function clearSentenceHoverOverlay() {
  state.activeSentenceHoverOverlay?.remove();
  state.activeSentenceHoverOverlay = null;
}

function clearSentenceSelectedOverlay() {
  state.activeSentenceSelectedOverlay?.remove();
  state.activeSentenceSelectedOverlay = null;
}

function renderSentenceOverlay(wrapper, lineBoxes, kind = "hover") {
  if (!wrapper || !Array.isArray(lineBoxes) || !lineBoxes.length) return;
  if (kind === "hover") clearSentenceHoverOverlay();
  else clearSentenceSelectedOverlay();

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add(kind === "hover" ? "sentence-hover-overlay" : "sentence-selected-overlay");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");

  for (const box of lineBoxes) {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", (box.x0 * 1000).toFixed(1));
    rect.setAttribute("y", (box.y0 * 1000).toFixed(1));
    rect.setAttribute("width", Math.max(4, (box.x1 - box.x0) * 1000).toFixed(1));
    rect.setAttribute("height", Math.max(6, (box.y1 - box.y0) * 1000).toFixed(1));
    rect.setAttribute("rx", "5");
    rect.setAttribute("ry", "5");
    svg.appendChild(rect);
  }

  wrapper.appendChild(svg);
  if (kind === "hover") state.activeSentenceHoverOverlay = svg;
  else state.activeSentenceSelectedOverlay = svg;
}

function attachSentenceHoverListeners(layer, wrapper, segments = []) {
  layer.__sentenceSegments = segments;
  if (wrapper) wrapper.__sentenceSegments = segments;
  layer.addEventListener("pointermove", (event) => {
    if (!state.sentenceMode) return;
    const hit = event.target instanceof Element ? event.target.closest(".word-hit") : null;
    if (hit?.sentenceSegment?.lineBoxes?.length) {
      if (layer.__lastHoveredSegId !== hit.sentenceSegment.id) {
        layer.__lastHoveredSegId = hit.sentenceSegment.id;
        renderSentenceOverlay(wrapper, hit.sentenceSegment.lineBoxes, "hover");
      }
      return;
    }
    const rect = layer.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xRatio = clampNumber((event.clientX - rect.left) / rect.width, 0, 1);
    const yRatio = clampNumber((event.clientY - rect.top) / rect.height, 0, 1);
    const seg = findSentenceSegmentAtPoint(layer.__sentenceSegments, xRatio, yRatio);
    if (seg?.lineBoxes?.length) {
      if (layer.__lastHoveredSegId !== seg.id) {
        layer.__lastHoveredSegId = seg.id;
        renderSentenceOverlay(wrapper, seg.lineBoxes, "hover");
      }
    } else if (layer.__lastHoveredSegId !== null) {
      layer.__lastHoveredSegId = null;
      clearSentenceHoverOverlay();
    }
  });
  layer.addEventListener("pointerleave", () => {
    layer.__lastHoveredSegId = null;
    if (state.sentenceMode) clearSentenceHoverOverlay();
  });
}

function wireWordHitSentenceHover(hit, wrapper) {
  hit.addEventListener("pointerenter", () => {
    if (!state.sentenceMode) return;
    if (hit.sentenceSegment?.lineBoxes?.length) {
      renderSentenceOverlay(wrapper, hit.sentenceSegment.lineBoxes, "hover");
    }
  });
  hit.addEventListener("focus", () => {
    if (!state.sentenceMode) return;
    if (hit.sentenceSegment?.lineBoxes?.length) {
      renderSentenceOverlay(wrapper, hit.sentenceSegment.lineBoxes, "hover");
    }
  });
}

function splitWordMatches(text) {
  const pattern = /[\p{L}\p{M}\p{N}]+(?:[’'\-][\p{L}\p{M}\p{N}]+)*/gu;
  return [...String(text || "").matchAll(pattern)];
}

function createNativeWordLayer(pageNumber, textContent, viewport, wrapper, canvas = null) {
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

  const rawTokens = [];
  const vpW = Math.max(1, viewport.width);
  const vpH = Math.max(1, viewport.height);

  for (const item of textItems) {
    const tokenMatches = [...String(item.str || "").matchAll(/\S+/gu)];
    if (!tokenMatches.length) continue;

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

    for (const match of tokenMatches) {
      const rawWord = match[0];
      const prefix = item.str.slice(0, match.index || 0);
      const prefixWidth = (measureContext?.measureText(prefix).width || prefix.length) * widthScale;
      const measuredWordWidth = (measureContext?.measureText(rawWord).width || rawWord.length) * widthScale;
      const wordLeft = itemDirection === "rtl"
        ? left + itemWidth - prefixWidth - measuredWordWidth
        : left + prefixWidth;
      const wordTop = top - fontHeight * 0.08;
      const wordW = Math.max(5, measuredWordWidth);
      const wordH = fontHeight * 1.2;
      const bounds = {
        x0: clampNumber(wordLeft / vpW, 0, 1),
        y0: clampNumber(wordTop / vpH, 0, 1),
        x1: clampNumber((wordLeft + wordW) / vpW, 0, 1),
        y1: clampNumber((wordTop + wordH) / vpH, 0, 1),
      };

      const word = cleanWord(rawWord);
      let hit = null;
      if (word) {
        hit = document.createElement("button");
        hit.type = "button";
        hit.className = "word-hit";
        hit.dataset.word = word;
        hit.dataset.pageNumber = String(pageNumber);
        hit.dataset.direction = itemDirection;
        hit.dir = itemDirection;
        hit.lang = isArabicText(word) ? "ar" : "en";
        hit.setAttribute("aria-label", `Look up ${word}`);
        hit.style.left = `${wordLeft}px`;
        hit.style.top = `${wordTop}px`;
        hit.style.width = `${wordW}px`;
        hit.style.height = `${wordH}px`;
        if (Math.abs(angle) > 0.001) {
          hit.style.transform = `rotate(${angle}rad)`;
          hit.style.transformOrigin = "0 0";
        }
        hit.addEventListener("click", handleNativeWordClick);
        wireWordHitSentenceHover(hit, wrapper);
        layer.appendChild(hit);
        wordCount += 1;
      }
      rawTokens.push({ rawText: rawWord, bounds, hit });
    }
  }

  const segments = buildSentenceSegments(rawTokens, { canvas: canvas || wrapper?.querySelector("canvas") });
  for (const tok of rawTokens) {
    if (tok.hit && tok.segment) tok.hit.sentenceSegment = tok.segment;
  }
  attachSentenceHoverListeners(layer, wrapper, segments);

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

function createServerWordLayer(pageNumber, textData, cssScale, wrapper, canvas = null) {
  const layer = document.createElement("div");
  layer.className = "word-layer native-word-layer";
  layer.dataset.pageNumber = String(pageNumber);
  layer.setAttribute("aria-label", `Clickable words on page ${pageNumber}`);

  const pageText = String(textData?.text || "").replace(/\s+/g, " ").trim();
  state.pageText.set(pageNumber, pageText);
  const pageW = Math.max(1, Number(textData?.width || 612));
  const pageH = Math.max(1, Number(textData?.height || 792));
  let wordCount = 0;

  // Group PyMuPDF words by (block, line) and sort Arabic lines RTL for accurate sentence reconstruction
  const lineGroups = new Map();
  for (const item of Array.isArray(textData?.words) ? textData.words : []) {
    const raw = String(item?.text || "").trim();
    if (!raw) continue;
    const x0 = Number(item.x0);
    const y0 = Number(item.y0);
    const x1 = Number(item.x1);
    const y1 = Number(item.y1);
    if (![x0, y0, x1, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) continue;
    const key = `${item.block ?? 0}:${item.line ?? Math.round(y0 / 10)}`;
    if (!lineGroups.has(key)) lineGroups.set(key, []);
    lineGroups.get(key).push({ item, raw, x0, y0, x1, y1 });
  }

  const orderedItems = [];
  const sortedLines = [...lineGroups.values()].sort((a, b) => a[0].y0 - b[0].y0);
  for (const line of sortedLines) {
    const lineArabic = line.some((entry) => isArabicText(entry.raw));
    line.sort((a, b) => (lineArabic ? b.x1 - a.x1 : a.x0 - b.x0));
    orderedItems.push(...line);
  }

  const rawTokens = [];
  for (const { raw, x0, y0, x1, y1 } of orderedItems) {
    const bounds = {
      x0: clampNumber(x0 / pageW, 0, 1),
      y0: clampNumber(y0 / pageH, 0, 1),
      x1: clampNumber(x1 / pageW, 0, 1),
      y1: clampNumber(y1 / pageH, 0, 1),
    };
    const word = cleanWord(raw);
    let hit = null;
    if (word) {
      const direction = isArabicText(word) ? "rtl" : "ltr";
      hit = document.createElement("button");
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
      wireWordHitSentenceHover(hit, wrapper);
      layer.appendChild(hit);
      wordCount += 1;
    }
    rawTokens.push({ rawText: raw, bounds, hit });
  }

  const segments = buildSentenceSegments(rawTokens, { canvas: canvas || wrapper?.querySelector("canvas") });
  for (const tok of rawTokens) {
    if (tok.hit && tok.segment) tok.hit.sentenceSegment = tok.segment;
  }
  attachSentenceHoverListeners(layer, wrapper, segments);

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
  };
  const primary = languageCodes[state.documentLanguage] || "ar";
  return [...new Set([primary, "ar", "en"])];
}

function syncPreparedReaderSettings() {
  const prepared = Boolean(state.preparedBook);
  if (els.rescanCurrentPageButton) {
    els.rescanCurrentPageButton.disabled = prepared || isPublicWeb();
    els.rescanCurrentPageButton.title = prepared ? "This book already contains prepared word maps. No rescan is required." : "";
  }
  const notice = document.querySelector("#preparedReaderNotice");
  if (notice) {
    notice.classList.toggle("is-hidden", !prepared);
    notice.textContent = state.uiLang === "ar" ? "هذا الكتاب مجهّز مسبقًا. اختيار الكلمات لا يحتاج إلى اتصال أو إعادة مسح." : state.uiLang === "ur" ? "یہ کتاب پہلے سے تیار ہے۔ الفاظ منتخب کرنے کے لیے انٹرنیٹ یا دوبارہ اسکین ضروری نہیں۔" : "Prepared book: word selection is offline. No OCR rescan is needed.";
  }
}

function pageOcrModeEnabled() {
  return Boolean(state.preparedBook) || ((!isPublicWeb() || publicCloudActive()) && (state.extractionMode === "page_ocr" || state.extractionMode === "auto"));
}

function resetPageWordMaps() {
  state.wordMapGeneration++;
  state.pageWordMaps.clear();
  state.pageWordMapRequests.clear();
  state.pageTashkilMaps.clear();
  state.pageTashkilRequests.clear();
  state.pageBundles.clear();
  state.pageBundleRequests.clear();
  state.inFlightWordLookups.clear();
  stopNextPagesPrefetch({ clearAttempted: true });
  document.querySelectorAll(".page-ocr-word-layer, .page-word-map-status, .page-tashkil-layer").forEach((element) => element.remove());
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
    if (!cleanWord(word?.text)) continue;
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
  if (!state.lookupMode && !state.sentenceMode) return;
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
  layer.setAttribute("aria-label", `${wordMap.prepared ? "Prepared" : "OCR"} word map on page ${pageNumber}`);

  const rawTokens = [];
  for (const word of wordMap?.words || []) {
    const rawText = String(word?.text || "").trim();
    if (!rawText) continue;
    const polygon = normalizeMapPolygon(word);
    const bounds = polygonBounds(polygon);
    const text = cleanWord(rawText);
    let hit = null;
    if (text) {
      hit = document.createElement("button");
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
      hit.pageOcrWord = { ...word, rawText, text, polygon, bboxRatio: bounds };
      hit.addEventListener("click", handlePageOcrWordClick);
      wireWordHitSentenceHover(hit, wrapper);
      layer.appendChild(hit);
    }
    rawTokens.push({ rawText, bounds, wordRef: word, hit });
  }

  const segments = buildSentenceSegments(rawTokens, { canvas: wrapper?.querySelector("canvas") });
  if (wordMap) wordMap.sentenceSegments = segments;
  for (const tok of rawTokens) {
    if (tok.segment) {
      if (tok.wordRef) tok.wordRef.sentenceSegment = tok.segment;
      if (tok.hit) {
        tok.hit.sentenceSegment = tok.segment;
        if (tok.hit.pageOcrWord) tok.hit.pageOcrWord.sentenceSegment = tok.segment;
      }
    }
  }
  attachSentenceHoverListeners(layer, wrapper, segments);

  wrapper.appendChild(layer);
  wrapper.dataset.pageOcr = "ready";
  const mappedCount = wordMap.wordCount ?? wordMap.words?.length ?? 0;
  const d = typeof getUiDict === "function" ? getUiDict() : {};
  setPageWordMapStatus(wrapper, "ready", wordMap.prepared
    ? (state.uiLang === "ar" ? `مجهّز · ${mappedCount} كلمة` : state.uiLang === "ur" ? `تیار · ${mappedCount} الفاظ` : `Prepared · ${mappedCount} words`)
    : typeof d.wordsMapped === "function" ? d.wordsMapped(mappedCount) : `${mappedCount} words mapped`);
  refreshLookupLayerState();
}

async function renderPdfJsPageForOcr(pageNumber, scale = 3) {
  if (!state.pdfDocument) throw new Error("PDF.js document is unavailable for mobile OCR.");
  const page = await state.pdfDocument.getPage(pageNumber);
  let viewport = page.getViewport({ scale: Math.min(4, Math.max(1.5, Number(scale) || 3)) });
  if (isPublicWeb() && (viewport.width * viewport.height > 11_000_000 || Math.max(viewport.width,viewport.height)>5900)) {
    throw new Error("This page is too large for cloud recognition. Use local reading or a smaller page.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas rendering is unavailable.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: null, canvasContext: context, viewport }).promise;
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not encode the OCR page image.")), "image/png");
  });
  return { blob, width: canvas.width, height: canvas.height, scale: viewport.scale || scale };
}

async function requestPageWordMap(pageNumber, { force = false } = {}) {
  if (state.preparedBook) throw new Error("Prepared books never request page OCR.");
  if (state.serverPdfSession) {
    const sendWordMapReq = (sessionId) => apiFetch(
      `${PDF_SERVER_API}/${encodeURIComponent(sessionId)}/page/${pageNumber}/word-map`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: state.pageOcrProvider,
          language_hints: getPageOcrLanguageHints(),
          force,
          merge_arabic_fragments: true,
          reuse_existing: getRuntimeKind() === "web",
        }),
      },
    );
    const sessionUsed = state.serverPdfSession;
    const response = await sendWordMapReq(sessionUsed);
    if (response.status === 404 && await reopenExpiredServerPdfSession(sessionUsed)) {
      return sendWordMapReq(state.serverPdfSession);
    }
    return response;
  }

  if (state.pdfBackend !== "pdfjs" || !state.pdfDocument) {
    throw new Error("Page OCR requires either the local desktop service or PDF.js on mobile.");
  }
  if (!state.serverPdfHash) state.serverPdfHash = await sha256File(state.pdfFile);
  const rendered = await renderPdfJsPageForOcr(pageNumber, 3);
  const form = new FormData();
  form.append("image", rendered.blob, `page-${pageNumber}.png`);
  form.append("pdf_hash", state.serverPdfHash);
  form.append("page_number", String(pageNumber));
  form.append("provider", state.pageOcrProvider);
  form.append("language_hints", JSON.stringify(getPageOcrLanguageHints()));
  form.append("render_scale", String(rendered.scale || 3));
  form.append("force", String(Boolean(force)));
  form.append("merge_arabic_fragments", "true");
  form.append("reuse_existing", String(getRuntimeKind() === "web"));
  return apiFetch("/api/ocr/page-image", { method: "POST", body: form });
}

async function ensurePageWordMap(pageNumber, wrapper = getPageWrapper(pageNumber), { force = false, silent = false, skipCanvasRender = false } = {}) {
  // This branch runs before every provider/cache selection. Even a force request cannot
  // spend OCR credits on a prepared book. Missing maps fail closed, not to cloud OCR.
  if (state.preparedBook) {
    const source = state.preparedBook.pages?.[pageNumber] || state.preparedBook.pages?.[String(pageNumber)];
    if (!source) {
      if (state.preparedBook.manifest?.partial) {
        const canCloudFallback = (!isPublicWeb() || publicCloudActive()) && (state.extractionMode === "page_ocr" || state.extractionMode === "auto");
        if (!canCloudFallback) {
          setPageWordMapStatus(wrapper, "info", "Page not scanned in this offline pack");
          return null;
        }
      } else {
        const msg = "Prepared map missing. Download the book again.";
        setPageWordMapStatus(wrapper, "error", msg);
        throw new Error(msg);
      }
    } else {
      const existing = state.pageWordMaps.get(pageNumber);
      const map = existing || applyPreparedCorrections(source,state.preparedBook.corrections.filter(c=>c.page===pageNumber));
      state.pageWordMaps.set(pageNumber,map);
      renderPageWordMapLayer(pageNumber,map,wrapper);
      return map;
    }
  }
  if (!pageOcrModeEnabled()) return null;

  if (!force && state.pageWordMaps.has(pageNumber)) {
    const existing = state.pageWordMaps.get(pageNumber);
    renderPageWordMapLayer(pageNumber, existing, wrapper);
    return existing;
  }

  const requestKey = `${pageNumber}:${state.pageOcrProvider}:${getPageOcrLanguageHints().join(",")}`;
  if (!force && state.pageWordMapRequests.has(requestKey)) {
    if (!silent) setPageWordMapStatus(getPageWrapper(pageNumber) || wrapper, "loading", "Preparing word selection…");
    return state.pageWordMapRequests.get(requestKey);
  }

  if (!silent) setPageWordMapStatus(getPageWrapper(pageNumber) || wrapper, "loading", "Preparing word selection…");
  const generation = state.wordMapGeneration;
  const task = (async () => {
    const response = await requestPageWordMap(pageNumber, { force });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(readApiError(payload, `Page OCR failed with status ${response.status}.`));
      error.kind = payload?.detail?.kind || "page-ocr";
      throw error;
    }
    if (generation !== state.wordMapGeneration || state.preparedBook) throw new Error("Word map request was superseded.");
    state.pageOcrAvailable = true;
    state.pageWordMaps.set(pageNumber, payload);
    if (payload.text) state.pageText.set(pageNumber, String(payload.text).replace(/\s+/g, " ").trim());
    const targetWrapper = getPageWrapper(pageNumber) || wrapper;
    if (targetWrapper && targetWrapper.dataset.rendered === "true") {
      renderPageWordMapLayer(pageNumber, payload, targetWrapper);
    } else if (targetWrapper && !skipCanvasRender) {
      void renderPdfPage(pageNumber, targetWrapper);
    }
    return payload;
  })();

  state.pageWordMapRequests.set(requestKey, task);
  try {
    return await task;
  } catch (error) {
    if (generation !== state.wordMapGeneration) throw error;
    state.pageOcrAvailable = false;
    const pageWrapper = getPageWrapper(pageNumber) || wrapper;
    if (pageWrapper) {
      pageWrapper.dataset.pageOcr = "error";
      setPageWordMapStatus(pageWrapper, "error", "Page OCR unavailable");
    }
    throw error;
  } finally {
    if (state.pageWordMapRequests.get(requestKey) === task) state.pageWordMapRequests.delete(requestKey);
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

async function rereadPageOcrWord(pageNumber, word, { manual = false } = {}) {
  const confidence = normalizeOcrConfidence(word?.confidence) ?? 0;
  const effectiveEngine = manual && state.ocrEngine === "none" ? "gemini" : state.ocrEngine;
  if (!manual && (confidence >= PAGE_OCR_CONFIDENCE_REREAD_THRESHOLD || effectiveEngine === "none")) {
    return { text: cleanWord(word.text), provider: null };
  }
  if (effectiveEngine === "tesseract") {
    return rereadPageOcrWordWithTesseract(pageNumber, word);
  }
  if (effectiveEngine === "gemini" && !state.geminiApiKey && !state.geminiConfigured) {
    return { text: cleanWord(word.text), provider: null, skipped: "Mutalaah AI key not configured" };
  }

  if (!state.serverPdfSession) {
    if (effectiveEngine === "tesseract") return rereadPageOcrWordWithTesseract(pageNumber, word);
    const canvas = getPageWrapper(pageNumber)?.querySelector("canvas.pdf-canvas");
    const box = word.bboxRatio || polygonBounds(normalizeMapPolygon(word));
    if (!canvas || !box) return { text: cleanWord(word.text), provider: null };
    const padX = (box.x1 - box.x0) * 0.3;
    const padY = (box.y1 - box.y0) * 0.3;
    const x = Math.max(0, Math.floor((box.x0 - padX) * canvas.width));
    const y = Math.max(0, Math.floor((box.y0 - padY) * canvas.height));
    const width = Math.max(1, Math.min(canvas.width - x, Math.ceil((box.x1 + padX) * canvas.width) - x));
    const height = Math.max(1, Math.min(canvas.height - y, Math.ceil((box.y1 + padY) * canvas.height) - y));
    const crop = document.createElement("canvas");
    crop.width = width; crop.height = height;
    crop.getContext("2d").drawImage(canvas, x, y, width, height, 0, 0, width, height);
    if (effectiveEngine === "gemini" && state.geminiApiKey) {
      const text = await recognizeArabicWordWithGemini({ imageBase64: crop.toDataURL("image/png"), apiKey: state.geminiApiKey, model: state.geminiModel });
      return { text: cleanWord(text) || cleanWord(word.text), provider: "Mutalaah AI" };
    }
    const blob = await new Promise((resolve) => crop.toBlob(resolve, "image/png"));
    if (!blob) return { text: cleanWord(word.text), provider: null };
    const form = new FormData();
    form.append("image", blob, "word.png");
    form.append("provider", effectiveEngine);
    form.append("gemini_model", state.geminiModel);
    form.append("nuqta_model", state.nuqtaModel);
    if (state.geminiApiKey) form.append("gemini_api_key", state.geminiApiKey);
    const response = await apiFetch("/api/ocr/reread-image", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(readApiError(payload, "Word recognition unavailable."));
    return { text: cleanWord(payload.text) || cleanWord(word.text), provider: publicProviderLabel(payload.provider) };
  }

  const response = await apiFetch(
    `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}/reread-word`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bbox_ratio: word.bboxRatio || polygonBounds(normalizeMapPolygon(word)),
        provider: effectiveEngine === "gemini" && state.geminiApiKey ? "gemini-browser" : effectiveEngine,
        gemini_api_key: effectiveEngine === "smart" ? state.geminiApiKey : null,
        gemini_model: state.geminiModel,
        nuqta_model: state.nuqtaModel,
        padding_ratio: 0.32,
      }),
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(readApiError(payload, "The low-confidence word could not be reread."));
  const text = payload.imageBase64
    ? await recognizeArabicWordWithGemini({
        imageBase64: payload.imageBase64,
        apiKey: state.geminiApiKey,
        model: state.geminiModel,
      })
    : payload.text;
  return { text: cleanWord(text) || cleanWord(word.text), provider: publicProviderLabel(payload.provider) || null };
}

async function selectPageOcrWord(wrapper, pageNumber, word) {
  clearActiveWordHighlight();
  const wordMap = state.pageWordMaps.get(pageNumber) || {};
  const selectedTextInitial = cleanWord(word.text);
  const pageText = wordMap.text || state.pageText.get(pageNumber) || "";

  if (state.sentenceMode) {
    const seg = word.sentenceSegment || null;
    if (seg?.lineBoxes?.length) {
      renderSentenceOverlay(wrapper, seg.lineBoxes, "selected");
    } else {
      showOcrHighlightPolygon(wrapper, normalizeMapPolygon(word));
    }
    const sentenceText = seg?.text || getSentenceContext(pageText, selectedTextInitial) || selectedTextInitial;
    void beginSentenceLookup({ sentence: sentenceText, pageNumber, pageText });
    return;
  }

  const polygon = normalizeMapPolygon(word);
  showOcrHighlightPolygon(wrapper, polygon);
  // Never auto-call OpenAI Vision on low-confidence words; user can trigger manual AI reread inside the lookup dialog
  hideToast();
  const selectedText = selectedTextInitial;
  const context = word.sentenceSegment?.text || getSentenceContext(pageText, selectedText);
  const providerLabel = publicProviderLabel(wordMap.providerLabel || wordMap.provider || "Page OCR");
  const confidence = normalizeOcrConfidence(word.confidence);
  beginWordLookup({
    word: selectedText,
    originalWord: cleanWord(word.originalText || word.text),
    preparedWordId: state.preparedBook ? word.id : null,
    pageNumber,
    context,
    extractionSource: providerLabel,
    ocrProvider: providerLabel,
    ocrConfidence: confidence,
    polygon,
    bboxRatio: word.bboxRatio || polygonBounds(polygon),
  });
}

async function prefetchPageWordMaps(centerPage) {
  if (!(state.lookupMode || state.sentenceMode) || !pageOcrModeEnabled()) return;
  const pageCount = getPdfPageCount();
  if (!Number.isFinite(centerPage) || centerPage < 1 || centerPage > pageCount) return;
  const generation = state.wordMapGeneration;
  try {
    await ensurePageWordMap(centerPage, getPageWrapper(centerPage), { silent: false });
  } catch (error) {
    if (generation === state.wordMapGeneration && state.currentPage === centerPage && (state.preparedBook || state.extractionMode === "page_ocr")) {
      showToast(error instanceof Error ? error.message : "Page OCR is unavailable.", { duration: 6500, kind: "warning" });
    }
    return;
  }

  // Only pre-scan the next page if the user is still reading centerPage (prevents queue pile-up during fast scrolling)
  const nextPage = centerPage + 1;
  if (
    !isPublicWeb()
    && generation === state.wordMapGeneration
    && state.currentPage === centerPage
    && (state.lookupMode || state.sentenceMode)
    && pageOcrModeEnabled()
    && nextPage <= pageCount
    && !state.pageWordMaps.has(nextPage)
  ) {
    try {
      await ensurePageWordMap(nextPage, getPageWrapper(nextPage), { silent: true });
    } catch {
      // Background next-page prefetch errors stay silent until the user scrolls to that page.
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

  const availableWidth = getPageAvailableWidth();
  const cssScale = (availableWidth / pageSize.width) * state.zoom;
  const viewportWidth = pageSize.width * cssScale;
  const viewportHeight = pageSize.height * cssScale;
  const outputScale = getOptimalCanvasOutputScale();
  const renderScale = Math.min(4, Math.max(0.25, cssScale * outputScale));
  wrapper.style.width = `${viewportWidth}px`;
  wrapper.style.height = `${viewportHeight}px`;
  wrapper.style.aspectRatio = "auto";
  wrapper.style.marginInline = "auto";

  const fetchPageResources = async (sessionId) => {
    const baseUrl = `${PDF_SERVER_API}/${encodeURIComponent(sessionId)}/page/${pageNumber}`;
    const imagePromise = apiFetch(`${baseUrl}?scale=${encodeURIComponent(renderScale.toFixed(3))}`, { cache: "force-cache" });
    const textPromise = apiFetch(`${baseUrl}/text`, { cache: "force-cache" })
      .then(async (response) => (response.ok ? response.json() : { text: "", words: [] }))
      .catch(() => ({ text: "", words: [] }));
    return Promise.all([imagePromise, textPromise]);
  };

  let sessionUsed = state.serverPdfSession;
  let [imageResponse, textData] = await fetchPageResources(sessionUsed);
  if (imageResponse.status === 404 && await reopenExpiredServerPdfSession(sessionUsed)) {
    sessionUsed = state.serverPdfSession;
    [imageResponse, textData] = await fetchPageResources(sessionUsed);
  }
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

    if (state.preparedBook) wrapper.replaceChildren(canvas);
    else wrapper.replaceChildren(canvas, createServerWordLayer(pageNumber, textData, cssScale, wrapper, canvas));
  } finally {
    decoded.release();
  }
}

async function renderPdfJsPage(pageNumber, wrapper) {
  if (!state.pdfDocument) throw new Error("PDF.js document is unavailable.");
  const page = await state.pdfDocument.getPage(pageNumber);
  const unscaled = page.getViewport({ scale: 1 });
  const availableWidth = getPageAvailableWidth();
  const cssScale = (availableWidth / unscaled.width) * state.zoom;
  const viewport = page.getViewport({ scale: cssScale });
  const outputScale = getOptimalCanvasOutputScale();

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

  const textPromise = state.preparedBook ? Promise.resolve(null) : page.getTextContent().catch(() => ({ items: [] }));
  await page.render({
    canvas: null,
    canvasContext: context,
    viewport,
    transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0],
  }).promise;

  const textContent = await textPromise;
  if (state.preparedBook) wrapper.replaceChildren(canvas);
  else wrapper.replaceChildren(canvas, createNativeWordLayer(pageNumber, textContent, viewport, wrapper, canvas));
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
      captureBookCover(pageNumber, wrapper);
      renderSavedAnnotationsForPage(pageNumber, wrapper);
      if (state.tashkilMode) {
        if (state.pageTashkilMaps.has(pageNumber)) renderPageTashkilLayer(pageNumber, wrapper);
        else if (pageNumber === (state.currentPage || 1)) void ensurePageTashkil(pageNumber, wrapper);
      }
      renderDrawLayerForPage(`p-${pageNumber}`, wrapper);
      renderTextNotesForPage(`p-${pageNumber}`, wrapper);
      const cachedWordMap = state.pageWordMaps.get(pageNumber);
      if (cachedWordMap) renderPageWordMapLayer(pageNumber, cachedWordMap, wrapper);
      else if (
        (state.lookupMode || state.sentenceMode)
        && pageOcrModeEnabled()
        && pageNumber === (state.currentPage || 1)
      ) {
        void prefetchPageWordMaps(pageNumber);
      }
      state.pdfObserver?.unobserve(wrapper);
    } catch (error) {
      console.error(`Mutalaah failed to render page ${pageNumber}`, error);
      showPageRenderError(wrapper, pageNumber, error);
      wrapper.dataset.rendered = "error";
    } finally {
      state.renderingPages.delete(pageNumber);
    }
  })();

  state.renderingPages.set(pageNumber, renderPromise);
  return renderPromise;
}

function capturePdfViewportAnchor(clientX, clientY) {
  const scrollRect = els.pdfScroll.getBoundingClientRect();
  const localX = clampNumber(
    Number.isFinite(clientX) ? clientX - scrollRect.left : els.pdfScroll.clientWidth / 2,
    0,
    els.pdfScroll.clientWidth,
  );
  const localY = clampNumber(
    Number.isFinite(clientY) ? clientY - scrollRect.top : els.pdfScroll.clientHeight / 2,
    0,
    els.pdfScroll.clientHeight,
  );
  const absoluteX = scrollRect.left + localX;
  const absoluteY = scrollRect.top + localY;
  const pages = [...els.pdfPages.querySelectorAll(".pdf-page")];
  let wrapper = pages.find((page) => {
    const rect = page.getBoundingClientRect();
    return absoluteY >= rect.top && absoluteY <= rect.bottom;
  });
  if (!wrapper) wrapper = getPageWrapper(state.currentPage) || pages[0];
  if (!wrapper) return null;

  const rect = wrapper.getBoundingClientRect();
  return {
    page: Number(wrapper.dataset.pageNumber) || state.currentPage || 1,
    xRatio: clampNumber((absoluteX - rect.left) / Math.max(1, rect.width), 0, 1),
    yRatio: clampNumber((absoluteY - rect.top) / Math.max(1, rect.height), 0, 1),
    localX,
    localY,
  };
}

function rerenderPdfAtZoom(anchor = null) {
  if (!state.pdfBackend) return;
  const viewportAnchor = anchor || capturePdfViewportAnchor();
  state.zoomAnchorPage = viewportAnchor?.page || state.currentPage || 1;
  state.ocrCache.clear();
  buildPagePlaceholders();

  requestAnimationFrame(() => {
    if (!viewportAnchor) return;
    const target = getPageWrapper(viewportAnchor.page);
    if (!target) return;

    // Reposition the exact same point within the same page at the same viewport
    // coordinate. Unlike a document-wide scroll ratio, this remains stable when
    // page sizes differ or the zoomed page is taller than the viewport.
    const scrollRect = els.pdfScroll.getBoundingClientRect();
    const pointX = target.getBoundingClientRect().left - scrollRect.left
      + els.pdfScroll.scrollLeft + viewportAnchor.xRatio * target.offsetWidth;
    const pointY = target.getBoundingClientRect().top - scrollRect.top
      + els.pdfScroll.scrollTop + viewportAnchor.yRatio * target.offsetHeight;
    els.pdfScroll.scrollLeft = Math.max(0, pointX - viewportAnchor.localX);
    els.pdfScroll.scrollTop = Math.max(0, pointY - viewportAnchor.localY);

    state.currentPage = viewportAnchor.page;
    updatePageIndicatorDisplay(state.currentPage, target);
    void renderPdfPage(viewportAnchor.page, target);
  });
}

function changePdfZoom(delta, clientX, clientY) {
  if (!state.pdfBackend) return;
  const nextZoom = clampNumber(Math.round((state.zoom + delta) * 10) / 10, 0.6, 2.2);
  if (nextZoom === state.zoom) return;
  const anchor = capturePdfViewportAnchor(clientX, clientY);
  state.zoom = nextZoom;
  els.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
  rerenderPdfAtZoom(anchor);
}

function refreshLookupLayerState() {
  document.querySelectorAll(".pdf-page").forEach((page) => {
    const pageMapLayer = page.querySelector(".page-ocr-word-layer");
    const activeLookup = state.lookupMode || state.sentenceMode;
    const pageMapActive = activeLookup && pageOcrModeEnabled() && Boolean(pageMapLayer);
    const nativeLayerActive = !state.preparedBook && activeLookup && (
      state.extractionMode === "pdf_text"
      || (state.extractionMode === "auto" && !pageMapLayer)
    );
    page.querySelectorAll(".page-ocr-word-layer").forEach((layer) => layer.classList.toggle("is-active", pageMapActive));
    page.querySelectorAll(".native-word-layer").forEach((layer) => layer.classList.toggle("is-active", nativeLayerActive));
    page.classList.toggle("lookup-enabled", activeLookup);
    page.classList.toggle("sentence-mode-active", Boolean(state.sentenceMode));
  });
}

function setLookupMode(enabled) {
  const next = Boolean(enabled && state.lookupAvailable);
  state.lookupMode = next;
  els.lookupModeButton?.classList.toggle("is-active", next);
  els.lookupModeButton?.setAttribute("aria-pressed", String(next));
  if (next) {
    if (state.sentenceMode) state.sentenceMode = false;
    if (state.drawMode) setDrawMode(false);
    if (state.boxMode) setBoxMode(false);
    els.settingsPanel?.classList.add("is-hidden");
    els.dictionaryPanel?.classList.add("is-hidden");
    // Keep transcript sidebar docked & open when lookup is toggled!
    state.zoomAnchorPage = null;
    syncActivePageFromViewport({ triggerPrefetch: false });
    if (pageOcrModeEnabled()) {
      void prefetchPageWordMaps(state.currentPage);
    }
  } else {
    clearActiveWordHighlight();
  }
  refreshLookupLayerState();
  if (typeof syncLookupTriggerUi === "function") syncLookupTriggerUi();
}

function setShowSavedAnnotations(enabled) {
  const next = Boolean(enabled);
  const changed = state.showSavedAnnotations !== next;
  state.showSavedAnnotations = next;
  storageSet("captionReader.showSavedAnnotations", String(state.showSavedAnnotations));
  els.annotationsToggleButton?.classList.toggle("is-active", state.showSavedAnnotations);
  els.annotationsToggleButton?.setAttribute("aria-pressed", String(state.showSavedAnnotations));
  const railBtn = document.querySelector("#railMeaningsBtn");
  railBtn?.classList.toggle("is-active", state.showSavedAnnotations);
  railBtn?.setAttribute("aria-pressed", String(state.showSavedAnnotations));
  els.readerScreen.classList.toggle("showing-meanings", state.showSavedAnnotations);
  if (changed && state.pdfBackend) {
    requestAnimationFrame(() => rerenderPdfAtZoom());
  } else {
    renderAllSavedAnnotations();
  }
}

function layoutPageMarginNotes(rail, noteItems) {
  if (!rail || !noteItems.length) return;
  const railHeight = rail.clientHeight || Math.max(320, (rail.parentElement?.clientHeight || 800) - 12);
  const gap = rail.classList.contains("is-ultra-compact")
    ? 4
    : (rail.classList.contains("is-compact") ? 5 : 6);

  // Measure natural rendered height of every card inside the rail
  rail.classList.remove("is-positioned", "is-scrollable");
  const heights = noteItems.map(({ note }) => {
    note.style.top = "";
    return Math.max(30, Math.ceil(note.offsetHeight || 46));
  });
  const totalNeeded = heights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, heights.length - 1);

  if (totalNeeded > railHeight) {
    // Dense page: keep every card strictly inside this page's own scrollable margin rail
    rail.classList.add("is-scrollable");
    return;
  }

  // All cards fit inside this page! Use a 2-pass word-aligned layout bounded strictly to [0, railHeight]
  const tops = new Array(noteItems.length).fill(0);
  for (let i = 0; i < noteItems.length; i += 1) {
    const desired = clampNumber(
      noteItems[i].yRatio * railHeight - heights[i] * 0.2,
      0,
      Math.max(0, railHeight - heights[i]),
    );
    const minTop = i === 0 ? 0 : tops[i - 1] + heights[i - 1] + gap;
    tops[i] = Math.max(desired, minTop);
  }

  // Backward pass: pull overflowing bottom cards up so nothing ever extends past this page
  const lastIdx = noteItems.length - 1;
  if (tops[lastIdx] + heights[lastIdx] > railHeight) {
    tops[lastIdx] = Math.max(0, railHeight - heights[lastIdx]);
    for (let i = lastIdx - 1; i >= 0; i -= 1) {
      const maxTop = tops[i + 1] - gap - heights[i];
      if (tops[i] > maxTop) tops[i] = Math.max(0, maxTop);
    }
  }

  rail.classList.add("is-positioned");
  for (let i = 0; i < noteItems.length; i += 1) {
    noteItems[i].note.style.top = `${Math.round(tops[i])}px`;
  }
}

function renderSavedAnnotationsForPage(pageNumber, wrapper = getPageWrapper(pageNumber)) {
  if (!wrapper || wrapper.dataset.rendered !== "true") return;
  wrapper.querySelector(".saved-annotations-layer")?.remove();
  if (!state.showSavedAnnotations) return;

  const docName = state.pdfFile?.name || "";
  const isRtlBook = isRtlSpreadBook();
  const matches = state.dictionary
    .filter((entry) =>
      Number(entry.pageNumber) === Number(pageNumber)
      && entry.bboxRatio
      && (entry.translation || entry.meaning)
      && (!entry.documentName || !docName || entry.documentName === docName),
    )
    .sort((a, b) => {
      const dy = Number(a.bboxRatio.y0) - Number(b.bboxRatio.y0);
      if (Math.abs(dy) > 0.016) return dy;
      return isRtlBook
        ? Number(b.bboxRatio.x1) - Number(a.bboxRatio.x1)
        : Number(a.bboxRatio.x0) - Number(b.bboxRatio.x0);
    });
  if (!matches.length) return;

  const layer = document.createElement("div");
  layer.className = "saved-annotations-layer";

  const rail = document.createElement("div");
  rail.className = "saved-margin-rail";
  if (matches.length >= 13) rail.classList.add("is-ultra-compact");
  else if (matches.length >= 8) rail.classList.add("is-compact");

  const noteItems = [];

  for (const entry of matches) {
    const box = entry.bboxRatio;
    const label = entry.translation || entry.meaning || "";
    if (!label) continue;

    const openEntry = (event) => {
      event.stopPropagation();
      state.currentLookupEntry = normalizeEntry(entry, entry.word, entry.targetLanguage);
      state.currentLookupContext = entry;
      openLookupPanel();
      renderLookupEntry(state.currentLookupEntry, entry);
    };

    // Subtle underline directly on the saved word inside the PDF
    const underline = document.createElement("div");
    underline.className = "saved-word-underline";
    underline.style.left = `${Number(box.x0) * 100}%`;
    underline.style.top = `${Number(box.y0) * 100}%`;
    underline.style.width = `${Math.max(0.5, (Number(box.x1) - Number(box.x0)) * 100)}%`;
    underline.style.height = `${Math.max(0.8, (Number(box.y1) - Number(box.y0)) * 100)}%`;
    underline.title = `${entry.word}: ${label}`;
    underline.addEventListener("click", openEntry);
    layer.appendChild(underline);

    const note = document.createElement("button");
    note.type = "button";
    note.className = "saved-margin-note";

    const wordSpan = document.createElement("span");
    wordSpan.className = "saved-margin-word";
    setDirectionalText(wordSpan, entry.vocalizedForm || entry.word, { language: entry.language });

    const meaningSpan = document.createElement("span");
    meaningSpan.className = "saved-margin-meaning";
    setDirectionalText(meaningSpan, label, { language: entry.targetLanguage });

    note.append(wordSpan, meaningSpan);
    note.addEventListener("click", openEntry);

    // Cross-highlight between underlined word on page and its margin meaning card
    underline.addEventListener("pointerenter", () => {
      note.classList.add("is-linked-hover");
      if (rail.classList.contains("is-scrollable")) {
        note.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    });
    underline.addEventListener("pointerleave", () => note.classList.remove("is-linked-hover"));
    note.addEventListener("pointerenter", () => underline.classList.add("is-linked-hover"));
    note.addEventListener("pointerleave", () => underline.classList.remove("is-linked-hover"));

    rail.appendChild(note);
    noteItems.push({ note, yRatio: clampNumber(Number(box.y0 || 0), 0, 1) });
  }

  layer.appendChild(rail);
  wrapper.appendChild(layer);

  if (rail.clientHeight > 0) {
    layoutPageMarginNotes(rail, noteItems);
  } else {
    requestAnimationFrame(() => {
      if (rail.isConnected) layoutPageMarginNotes(rail, noteItems);
    });
  }
}

function renderAllSavedAnnotations() {
  for (const wrapper of els.pdfPages.querySelectorAll(".pdf-page[data-rendered='true']")) {
    const pageNumber = Number(wrapper.dataset.pageNumber);
    if (Number.isFinite(pageNumber)) renderSavedAnnotationsForPage(pageNumber, wrapper);
  }
}

function openDedicatedHeatmapPage() {
  if (isPublicWeb() || !canChangeAiModel()) return;
  const params = new URLSearchParams();
  if (state.serverPdfHash) params.set("hash", state.serverPdfHash);
  else if (state.pdfFile?.name) params.set("book", state.pdfFile.name);
  const qs = params.toString();
  const url = `/feed${qs ? `?${qs}` : ""}#heatmap`;
  window.open(url, "_blank", "noopener");
}

function simpleTextDigest(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function readTashkilStore() {
  try {
    const parsed = JSON.parse(storageGet(TASHKIL_STORAGE_KEY, "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveTashkilToStore(cacheKey, vocalizedLines) {
  try {
    const store = readTashkilStore();
    delete store[cacheKey];
    store[cacheKey] = vocalizedLines;
    const keys = Object.keys(store);
    if (keys.length > 120) {
      for (const oldKey of keys.slice(0, keys.length - 120)) delete store[oldKey];
    }
    storageSet(TASHKIL_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore localStorage quota errors.
  }
}

const TASHKIL_AR_BASE_RE = /[\u0621-\u063A\u0641-\u064A\u0671]/;
const TASHKIL_NON_LEFT_JOIN = new Set(["ا", "أ", "إ", "آ", "ٱ", "د", "ذ", "ر", "ز", "و", "ؤ", "ة", "ء"]);
const TASHKIL_MARKS_SET = new Set(["\u064B", "\u064C", "\u064D", "\u064E", "\u064F", "\u0650", "\u0651", "\u0652", "\u0670"]);
const TASHKIL_SUN_LETTERS = new Set(["ت", "ث", "د", "ذ", "ر", "ز", "س", "ش", "ص", "ض", "ط", "ظ", "ل", "ن"]);

function getTashkilThemeInkColor() {
  if (document.body.classList.contains("pdf-light-paper")) return "#0d0d0d";
  const theme = state.themeMode || document.body.dataset.theme || "obsidian";
  switch (theme) {
    case "obsidian":
    case "dark":
      return "#f2f5f2";
    case "dim":
      return "#efe9dc";
    case "navy":
      return "#f0f3fb";
    case "sepia":
      return "#24170b";
    case "emerald":
      return "#0d1d17";
    default:
      return "#0d0d0d";
  }
}

function refreshTashkilThemeColor() {
  const color = getTashkilThemeInkColor();
  document.querySelectorAll(".page-tashkil-layer").forEach((layer) => {
    layer.style.filter = "none";
    const svg = layer.querySelector(".page-tashkil-svg");
    if (svg) svg.style.color = color;
  });
}

function tashkilWordSkeleton(word) {
  return String(word || "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/gu, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ى/gu, "ي")
    .replace(/ة/gu, "ه")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .trim();
}

function tashkilCharNorm(ch) {
  if ("أإآٱ".includes(ch)) return "ا";
  if (ch === "ى") return "ي";
  if (ch === "ة") return "ه";
  return ch;
}

function tashkilLetterWeight(ch, form) {
  if ("اأإآٱ".includes(ch)) return 0.42;
  if (ch === "ل") return (form === "init" || form === "med") ? 0.50 : 0.92;
  if ("رز".includes(ch)) return 0.62;
  if ("دذ".includes(ch)) return 0.68;
  if ("وؤ".includes(ch)) return 0.78;
  if ("بتثنيئ".includes(ch)) return (form === "init" || form === "med") ? 0.58 : 1.12;
  if ("فق".includes(ch)) return (form === "init" || form === "med") ? 0.85 : 1.18;
  if ("هة".includes(ch)) return 0.76;
  if ("جحخعغ".includes(ch)) return (form === "init" || form === "med") ? 0.95 : 1.08;
  if (ch === "م") return (form === "init" || form === "med") ? 0.82 : 0.92;
  if (ch === "ك") return (form === "init" || form === "med") ? 0.92 : 1.15;
  if ("سش".includes(ch)) return (form === "init" || form === "med") ? 1.38 : 1.62;
  if ("صض".includes(ch)) return (form === "init" || form === "med") ? 1.32 : 1.56;
  if ("طظ".includes(ch)) return 1.22;
  if (ch === "ء") return 0.55;
  return 0.85;
}

function sanitizeArabicSlotsMarks(slots) {
  const n = slots.length;
  if (!n) return slots;

  // 1. Move tanwin fath placed on trailing silent alif (اً) onto the preceding consonant
  if (n >= 2 && slots[n - 1].ch === "ا" && slots[n - 1].marks.includes("\u064B")) {
    slots[n - 1].marks = slots[n - 1].marks.filter((m) => m !== "\u064B");
    if (!slots[n - 2].marks.includes("\u064B")) {
      slots[n - 2].marks = slots[n - 2].marks.filter((m) => m === "\u0651");
      slots[n - 2].marks.push("\u064B");
    }
  }

  // 2. Clean definite article ال (including prefixed و/ف/ب/ك/ل + ال):
  //    hamzat-wasl alif stays bare, and shamsiyyah lam never carries a sukun.
  let alIdx = -1;
  if (n >= 3 && slots[0].ch === "ا" && slots[1].ch === "ل") alIdx = 0;
  else if (n >= 4 && "وفبك".includes(slots[0].ch) && slots[1].ch === "ا" && slots[2].ch === "ل") alIdx = 1;
  if (alIdx >= 0) {
    slots[alIdx].marks = [];
    const nextCh = slots[alIdx + 2]?.ch || "";
    if (TASHKIL_SUN_LETTERS.has(nextCh)) {
      slots[alIdx + 1].marks = slots[alIdx + 1].marks.filter((m) => m !== "\u0652");
    }
  }

  // 3. Strip redundant sukuns on long-vowel madd letters (ا، ى، و، ي) and silent alif-al-fariqah (وا)
  for (let i = 0; i < n; i += 1) {
    const cur = slots[i];
    if (!cur.marks.length) continue;
    const prevMarks = i > 0 ? slots[i - 1].marks : [];
    const hasOnlySukun = cur.marks.length === 1 && cur.marks[0] === "\u0652";

    if (cur.ch === "ا" || cur.ch === "ى") {
      // Bare alif / alif maqsurah is never vocalized except rare dagger alif
      cur.marks = cur.marks.filter((m) => m === "\u0670");
    } else if (cur.ch === "و" && hasOnlySukun && prevMarks.includes("\u064F")) {
      cur.marks = [];
    } else if (cur.ch === "ي" && hasOnlySukun && prevMarks.includes("\u0650")) {
      cur.marks = [];
    }
  }

  return slots;
}

function parseArabicTashkilSlots(word, { sanitize = false } = {}) {
  const str = String(word || "");
  let leadW = 0;
  let trailW = 0;
  let i = 0;
  let j = str.length - 1;

  while (i <= j && !TASHKIL_AR_BASE_RE.test(str[i])) {
    if (!TASHKIL_MARKS_SET.has(str[i]) && str[i] !== "\u0640") {
      leadW += "«»\"'()[]".includes(str[i]) ? 0.55 : 0.38;
    }
    i += 1;
  }
  while (j >= i && !TASHKIL_AR_BASE_RE.test(str[j]) && !TASHKIL_MARKS_SET.has(str[j])) {
    if (str[j] !== "\u0640") {
      trailW += "«»\"'()[]؟!".includes(str[j]) ? 0.55 : 0.38;
    }
    j -= 1;
  }

  const core = str.slice(i, j + 1);
  const rawLetters = [];
  for (const ch of core) {
    if (ch === "\u0640") {
      if (rawLetters.length) rawLetters[rawLetters.length - 1].extraW += 0.5;
    } else if (TASHKIL_MARKS_SET.has(ch)) {
      if (rawLetters.length && !rawLetters[rawLetters.length - 1].marks.includes(ch)) {
        rawLetters[rawLetters.length - 1].marks.push(ch);
      }
    } else if (TASHKIL_AR_BASE_RE.test(ch)) {
      rawLetters.push({ ch, marks: [], extraW: 0 });
    }
  }

  const slots = [];
  const n = rawLetters.length;
  let idx = 0;
  while (idx < n) {
    const prevJoins = idx > 0 && !TASHKIL_NON_LEFT_JOIN.has(rawLetters[idx - 1].ch);
    const cur = rawLetters[idx];
    // Handle لا / لأ / لإ / لآ ligature compactly so following letters stay aligned
    if (cur.ch === "ل" && idx + 1 < n && "اأإآ".includes(rawLetters[idx + 1].ch)) {
      const nxt = rawLetters[idx + 1];
      slots.push({ ch: cur.ch, marks: [...cur.marks], w: 0.60 + cur.extraW });
      slots.push({ ch: nxt.ch, marks: [...nxt.marks], w: 0.50 + nxt.extraW });
      idx += 2;
      continue;
    }
    const nextJoins = idx + 1 < n && !TASHKIL_NON_LEFT_JOIN.has(cur.ch);
    const form = prevJoins && nextJoins ? "med" : prevJoins ? "fin" : nextJoins ? "init" : "iso";
    slots.push({ ch: cur.ch, marks: [...cur.marks], w: tashkilLetterWeight(cur.ch, form) + cur.extraW });
    idx += 1;
  }

  if (sanitize) sanitizeArabicSlotsMarks(slots);
  return { leadW, slots, trailW };
}

function mapVocalizedMarksToPrintedSlots(origSlots, vocSlots) {
  const n = origSlots.length;
  const m = vocSlots.length;
  if (!n || !m) return origSlots.map(() => []);
  if (n === m) {
    let exactMatch = true;
    for (let i = 0; i < n; i += 1) {
      if (tashkilCharNorm(origSlots[i].ch) !== tashkilCharNorm(vocSlots[i].ch)) {
        exactMatch = false;
        break;
      }
    }
    if (exactMatch) return vocSlots.map((s) => s.marks);
  }

  // Character-level alignment so minor OCR/AI spelling diffs never shift harakat onto the wrong letter
  const dp = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
  const bt = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i += 1) { dp[i][0] = -2 * i; bt[i][0] = 1; }
  for (let j = 1; j <= m; j += 1) { dp[0][j] = -2 * j; bt[0][j] = 2; }

  for (let i = 1; i <= n; i += 1) {
    const ca = tashkilCharNorm(origSlots[i - 1].ch);
    for (let j = 1; j <= m; j += 1) {
      const cb = tashkilCharNorm(vocSlots[j - 1].ch);
      const diag = dp[i - 1][j - 1] + (ca === cb ? 4 : -1);
      const up = dp[i - 1][j] - 2;
      const left = dp[i][j - 1] - 2;
      if (diag >= up && diag >= left) {
        dp[i][j] = diag; bt[i][j] = 0;
      } else if (up >= left) {
        dp[i][j] = up; bt[i][j] = 1;
      } else {
        dp[i][j] = left; bt[i][j] = 2;
      }
    }
  }

  const out = origSlots.map(() => []);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const dir = bt[i][j];
    if (dir === 0) {
      if (tashkilCharNorm(origSlots[i - 1].ch) === tashkilCharNorm(vocSlots[j - 1].ch)) {
        out[i - 1] = vocSlots[j - 1].marks;
      }
      i -= 1; j -= 1;
    } else if (dir === 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return out;
}

function alignVocalizedLineToWords(origWords, vocLine) {
  const vocTokens = String(vocLine || "").trim().split(/\s+/).filter(Boolean);
  const n = origWords.length;
  const m = vocTokens.length;
  if (!n || !m) return new Array(n).fill("");
  if (n === m) return vocTokens;

  const skA = origWords.map((w) => tashkilWordSkeleton(w.rawText));
  const skB = vocTokens.map((t) => tashkilWordSkeleton(t));

  const simScore = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 6;
    if (a.includes(b) || b.includes(a)) return 3;
    let common = 0;
    const minL = Math.min(a.length, b.length);
    for (let k = 0; k < minL; k += 1) {
      if (a[k] === b[k]) common += 1;
    }
    return (common / Math.max(a.length, b.length)) >= 0.5 ? 2 : -1;
  };

  // Needleman-Wunsch DP so a single split/dropped token never shifts the rest of the line
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const bt = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i += 1) { dp[i][0] = -2 * i; bt[i][0] = 1; }
  for (let j = 1; j <= m; j += 1) { dp[0][j] = -2 * j; bt[0][j] = 2; }

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const diag = dp[i - 1][j - 1] + simScore(skA[i - 1], skB[j - 1]);
      const up = dp[i - 1][j] - 2;
      const left = dp[i][j - 1] - 2;
      if (diag >= up && diag >= left) {
        dp[i][j] = diag; bt[i][j] = 0;
      } else if (up >= left) {
        dp[i][j] = up; bt[i][j] = 1;
      } else {
        dp[i][j] = left; bt[i][j] = 2;
      }
    }
  }

  const aligned = new Array(n).fill("");
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const dir = bt[i][j];
    if (dir === 0) {
      aligned[i - 1] = vocTokens[j - 1];
      i -= 1; j -= 1;
    } else if (dir === 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return aligned;
}

function buildCanvasInkProbe(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return null;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const w = canvas.width;
    const h = canvas.height;
    const data = ctx.getImageData(0, 0, w, h).data;

    const lums = [];
    const stepX = Math.max(1, Math.floor(w / 48));
    const stepY = Math.max(1, Math.floor(h / 48));
    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const off = (y * w + x) * 4;
        lums.push(0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]);
      }
    }
    lums.sort((a, b) => a - b);
    const bgLum = lums[Math.floor(lums.length * 0.9)] ?? 250;
    const inkThresh = Math.min(215, Math.max(125, bgLum - 42));

    const isInk = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return false;
      const off = (y * w + x) * 4;
      return (0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]) < inkThresh;
    };

    const probeColumn = (cx, rad, yMin, yMax) => {
      const ix0 = clampNumber(Math.floor(cx - rad), 0, w - 1);
      const ix1 = clampNumber(Math.ceil(cx + rad), ix0, w - 1);
      const iy0 = clampNumber(Math.floor(yMin), 0, h - 1);
      const iy1 = clampNumber(Math.ceil(yMax), iy0, h - 1);
      let topY = -1;
      let botY = -1;
      for (let y = iy0; y <= iy1; y += 1) {
        for (let x = ix0; x <= ix1; x += 1) {
          if (isInk(x, y)) {
            topY = y;
            break;
          }
        }
        if (topY >= 0) break;
      }
      if (topY < 0) return null;
      for (let y = iy1; y >= topY; y -= 1) {
        for (let x = ix0; x <= ix1; x += 1) {
          if (isInk(x, y)) {
            botY = y;
            break;
          }
        }
        if (botY >= 0) break;
      }
      return { topY, botY };
    };

    const probeHorizontalInk = (xMin, xMax, yMin, yMax) => {
      const ix0 = clampNumber(Math.floor(xMin), 0, w - 1);
      const ix1 = clampNumber(Math.ceil(xMax), ix0, w - 1);
      const iy0 = clampNumber(Math.floor(yMin), 0, h - 1);
      const iy1 = clampNumber(Math.ceil(yMax), iy0, h - 1);
      let leftX = -1;
      let rightX = -1;
      for (let x = ix0; x <= ix1; x += 1) {
        for (let y = iy0; y <= iy1; y += 1) {
          if (isInk(x, y)) { leftX = x; break; }
        }
        if (leftX >= 0) break;
      }
      if (leftX < 0) return null;
      for (let x = ix1; x >= leftX; x -= 1) {
        for (let y = iy0; y <= iy1; y += 1) {
          if (isInk(x, y)) { rightX = x; break; }
        }
        if (rightX >= 0) break;
      }
      return { leftX, rightX };
    };

    return { w, h, probeColumn, probeHorizontalInk };
  } catch {
    return null;
  }
}

function appendTashkilGlyph(svg, mark, cx, cy, u) {
  const ns = "http://www.w3.org/2000/svg";
  const fmt = (v) => v.toFixed(2);

  const addSlash = (x, y) => {
    const dx = u * 0.68;
    const dy = u * 0.28;
    const th = u * 0.165;
    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      `M ${fmt(x - dx)} ${fmt(y + dy - th)} L ${fmt(x + dx)} ${fmt(y - dy - th)} L ${fmt(x + dx)} ${fmt(y - dy + th)} L ${fmt(x - dx)} ${fmt(y + dy + th)} Z`,
    );
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
  };

  const addDamma = (x, y, scale = 1) => {
    const s = u * scale;
    const path = document.createElementNS(ns, "path");
    // Authentic miniature Arabic waw teardrop loop + curved descender tail
    path.setAttribute(
      "d",
      `M ${fmt(x + s * 0.12)} ${fmt(y - s * 0.04)} C ${fmt(x - s * 0.36)} ${fmt(y - s * 0.04)} ${fmt(x - s * 0.38)} ${fmt(y - s * 0.62)} ${fmt(x + s * 0.06)} ${fmt(y - s * 0.62)} C ${fmt(x + s * 0.42)} ${fmt(y - s * 0.62)} ${fmt(x + s * 0.46)} ${fmt(y + s * 0.08)} ${fmt(x + s * 0.18)} ${fmt(y + s * 0.36)} C ${fmt(x - s * 0.04)} ${fmt(y + s * 0.56)} ${fmt(x - s * 0.38)} ${fmt(y + s * 0.64)} ${fmt(x - s * 0.56)} ${fmt(y + s * 0.58)}`,
    );
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", fmt(Math.max(1.3, s * 0.28)));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
  };

  if (mark === "\u064E" || mark === "\u0650") {
    addSlash(cx, cy);
  } else if (mark === "\u064B" || mark === "\u064D") {
    addSlash(cx, cy - u * 0.29);
    addSlash(cx, cy + u * 0.29);
  } else if (mark === "\u064F") {
    addDamma(cx, cy, 1);
  } else if (mark === "\u064C") {
    addDamma(cx + u * 0.27, cy + u * 0.06, 0.85);
    addDamma(cx - u * 0.27, cy - u * 0.10, 0.85);
  } else if (mark === "\u0652") {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", fmt(cx));
    circle.setAttribute("cy", fmt(cy));
    circle.setAttribute("r", fmt(u * 0.35));
    circle.setAttribute("fill", "none");
    circle.setAttribute("stroke", "currentColor");
    circle.setAttribute("stroke-width", fmt(Math.max(1.25, u * 0.24)));
    svg.appendChild(circle);
  } else if (mark === "\u0651") {
    // Classic three-tooth calligraphic shadda crown
    const w = u * 0.58;
    const h = u * 0.32;
    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      `M ${fmt(cx - w)} ${fmt(cy - h)} C ${fmt(cx - w * 0.95)} ${fmt(cy + h * 1.1)} ${fmt(cx - w * 0.08)} ${fmt(cy + h * 1.1)} ${fmt(cx)} ${fmt(cy - h * 0.72)} C ${fmt(cx + w * 0.08)} ${fmt(cy + h * 1.1)} ${fmt(cx + w * 0.95)} ${fmt(cy + h * 1.1)} ${fmt(cx + w)} ${fmt(cy - h)}`,
    );
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", fmt(Math.max(1.25, u * 0.25)));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
  } else if (mark === "\u0670") {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", fmt(cx));
    line.setAttribute("y1", fmt(cy - u * 0.48));
    line.setAttribute("x2", fmt(cx));
    line.setAttribute("y2", fmt(cy + u * 0.48));
    line.setAttribute("stroke", "currentColor");
    line.setAttribute("stroke-width", fmt(Math.max(1.25, u * 0.25)));
    line.setAttribute("stroke-linecap", "round");
    svg.appendChild(line);
  }
}

function extractPageTashkilSegments(pageNumber, wrapper) {
  const rawTokens = [];
  const wordMap = state.pageWordMaps.get(pageNumber);

  if (wordMap?.words?.length) {
    for (const w of wordMap.words) {
      const rawText = String(w?.text || "").trim();
      if (!rawText) continue;
      const bounds = w.bboxRatio || polygonBounds(normalizeMapPolygon(w));
      rawTokens.push({ rawText, bounds });
    }
  } else if (wrapper) {
    const wRect = wrapper.getBoundingClientRect();
    if (wRect.width > 0 && wRect.height > 0) {
      for (const hit of wrapper.querySelectorAll(".native-word-layer .word-hit")) {
        const rawText = String(hit.dataset.word || "").trim();
        if (!rawText) continue;
        const hRect = hit.getBoundingClientRect();
        rawTokens.push({
          rawText,
          bounds: {
            x0: clampNumber((hRect.left - wRect.left) / wRect.width, 0, 1),
            y0: clampNumber((hRect.top - wRect.top) / wRect.height, 0, 1),
            x1: clampNumber((hRect.right - wRect.left) / wRect.width, 0, 1),
            y1: clampNumber((hRect.bottom - wRect.top) / wRect.height, 0, 1),
          },
        });
      }
    }
  }

  if (!rawTokens.length) return [];
  const visualLines = buildVisualLines(rawTokens);
  const segments = [];

  for (let li = 0; li < visualLines.length; li += 1) {
    const ln = visualLines[li];
    const toks = (ln.tokens || []).filter((t) => !t._isMarginMarker);
    if (!toks.length) continue;

    const prevLineY1 = li > 0 ? visualLines[li - 1].coreY1 : 0;
    const nextLineY0 = li + 1 < visualLines.length ? visualLines[li + 1].coreY0 : 1;

    // Split wide column/poetry gaps so 2-column TOCs & poetry stay aligned
    const colGapThresh = Math.max(0.08, (ln.fontH || 0.018) * 4.5);
    let cur = [toks[0]];
    const groups = [];
    for (let i = 1; i < toks.length; i += 1) {
      const prev = toks[i - 1];
      const next = toks[i];
      const gap = ln.isRtl
        ? prev.bounds.x0 - next.bounds.x1
        : next.bounds.x0 - prev.bounds.x1;
      if (gap > colGapThresh) {
        groups.push(cur);
        cur = [next];
      } else {
        cur.push(next);
      }
    }
    groups.push(cur);

    for (const grp of groups) {
      const text = grp.map((t) => t.rawText.trim()).join(" ").trim();
      if (!isArabicText(text)) continue;
      segments.push({
        text,
        isRtl: ln.isRtl,
        words: grp.map((t) => ({
          rawText: t.rawText.trim(),
          x0: t.bounds.x0,
          y0: t.bounds.y0,
          x1: t.bounds.x1,
          y1: t.bounds.y1,
        })),
        x0: Math.min(...grp.map((t) => t.bounds.x0)),
        x1: Math.max(...grp.map((t) => t.bounds.x1)),
        y0: Math.min(ln.coreY0, ...grp.map((t) => t.bounds.y0)),
        y1: Math.max(ln.coreY1, ...grp.map((t) => t.bounds.y1)),
        fontH: ln.fontH || (ln.coreY1 - ln.coreY0),
        prevLineY1,
        nextLineY0,
      });
    }
  }
  return segments;
}

function renderPageTashkilLayer(pageNumber, wrapper = getPageWrapper(pageNumber)) {
  if (!wrapper) return;
  wrapper.querySelector(".page-tashkil-layer")?.remove();
  if (!state.tashkilMode || wrapper.dataset.rendered !== "true") return;

  const entry = state.pageTashkilMaps.get(pageNumber);
  if (!entry?.segments?.length || !entry?.vocalizedLines?.length) return;

  const canvas = wrapper.querySelector("canvas");
  const probe = buildCanvasInkProbe(canvas);
  const svgW = probe?.w || canvas?.width || Math.max(1, wrapper.clientWidth || 800);
  const svgH = probe?.h || canvas?.height || Math.max(1, wrapper.clientHeight || 1100);
  const inkColor = getTashkilThemeInkColor();

  // Uniform median body line height keeps harakat size harmonious across all body lines
  const bodyHs = entry.segments
    .filter((s) => (s.words?.length || 0) >= 3)
    .map((s) => Math.max(0.008, s.y1 - s.y0));
  const pageMedianLineH = calcMedian(
    bodyHs.length ? bodyHs : entry.segments.map((s) => Math.max(0.008, s.y1 - s.y0)),
    0.022,
  );

  const ns = "http://www.w3.org/2000/svg";
  const layer = document.createElement("div");
  layer.className = "page-tashkil-layer";
  // Disable CSS theme invert/dim filter so SVG marks render at crisp, exact theme contrast
  layer.style.filter = "none";

  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "page-tashkil-svg");
  svg.setAttribute("viewBox", `0 0 ${svgW} ${svgH}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("shape-rendering", "geometricPrecision");
  svg.style.position = "absolute";
  svg.style.inset = "0";
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.display = "block";
  svg.style.pointerEvents = "none";
  svg.style.color = inkColor;

  const markExtraGapAbove = (m, uVal) => {
    if (m === "\u064F" || m === "\u064C" || m === "\u064B") return uVal * 0.14;
    if (m === "\u0651") return uVal * 0.08;
    return 0;
  };
  const markExtraGapBelow = (m, uVal) => (m === "\u064D" ? uVal * 0.16 : 0);

  for (let si = 0; si < entry.segments.length; si += 1) {
    const seg = entry.segments[si];
    const vocLine = String(entry.vocalizedLines[si] || "").trim();
    if (!vocLine || !seg.words?.length) continue;

    const alignedVocWords = alignVocalizedLineToWords(seg.words, vocLine);
    const rawLineH = Math.max(0.008, seg.y1 - seg.y0);
    // Keep body lines uniform while allowing titles & footnotes to scale naturally
    const normLineH = (rawLineH >= pageMedianLineH * 0.78 && rawLineH <= pageMedianLineH * 1.28)
      ? pageMedianLineH
      : rawLineH;
    const lineHpx = normLineH * svgH;
    const u = clampNumber(lineHpx * 0.148, 4.0, 14.8);

    const lineY0px = seg.y0 * svgH;
    const lineY1px = seg.y1 * svgH;
    const prevY1px = Number.isFinite(seg.prevLineY1) && seg.prevLineY1 > 0
      ? seg.prevLineY1 * svgH
      : Math.max(0, lineY0px - lineHpx * 0.65);
    const nextY0px = Number.isFinite(seg.nextLineY0) && seg.nextLineY0 < 1
      ? seg.nextLineY0 * svgH
      : Math.min(svgH, lineY1px + lineHpx * 0.65);

    const interAbove = Math.max(u * 1.4, lineY0px - prevY1px);
    const interBelow = Math.max(u * 1.4, nextY0px - lineY1px);
    const safeMinY = Math.max(u * 0.55, prevY1px + interAbove * 0.34);
    const safeMaxY = Math.min(svgH - u * 0.55, lineY1px + interBelow * 0.66);

    for (let wi = 0; wi < seg.words.length; wi += 1) {
      const origW = seg.words[wi];
      const vocW = alignedVocWords[wi];
      if (!vocW || !isArabicText(vocW)) continue;

      const origParsed = parseArabicTashkilSlots(origW.rawText, { sanitize: false });
      const vocParsed = parseArabicTashkilSlots(vocW, { sanitize: true });
      const slots = origParsed.slots.length ? origParsed.slots : vocParsed.slots;
      if (!slots.length) continue;

      const leadW = origParsed.slots.length ? origParsed.leadW : vocParsed.leadW;
      const trailW = origParsed.slots.length ? origParsed.trailW : vocParsed.trailW;
      const mappedMarks = origParsed.slots.length
        ? mapVocalizedMarksToPrintedSlots(origParsed.slots, vocParsed.slots)
        : vocParsed.slots.map((s) => s.marks);

      const origHasTanwinFath = origW.rawText.includes("\u064B");

      let wx0 = origW.x0 * svgW;
      let wx1 = origW.x1 * svgW;
      const wy0 = Math.min(lineY0px, origW.y0 * svgH);
      const wy1 = Math.max(lineY1px, origW.y1 * svgH);

      // Snap word left/right edges to exact printed ink on the PDF canvas
      if (probe) {
        const hInk = probe.probeHorizontalInk(wx0, wx1, wy0, wy1);
        if (hInk && (hInk.rightX - hInk.leftX) >= Math.max(4, (wx1 - wx0) * 0.45)) {
          wx0 = hInk.leftX;
          wx1 = hInk.rightX;
        }
      }

      const wordSpan = Math.max(2, wx1 - wx0);
      const totalW = leadW + slots.reduce((sum, s) => sum + s.w, 0) + trailW;
      if (totalW <= 0) continue;

      let cursor = leadW;
      for (let li = 0; li < slots.length; li += 1) {
        const slot = slots[li];
        const uMid = (cursor + slot.w * 0.5) / totalW;
        const slotPxW = (slot.w / totalW) * wordSpan;
        cursor += slot.w;

        const targetMarks = mappedMarks[li] || [];
        if (!targetMarks.length) continue;

        // Avoid double-stamping harakat that are already printed in the original PDF
        const origSlotMarks = new Set(origParsed.slots[li]?.marks || []);
        const marksToDraw = targetMarks.filter((m) => {
          if (m === "\u064B" && origHasTanwinFath) return false;
          if (origSlotMarks.has(m)) return false;
          return true;
        });
        if (!marksToDraw.length) continue;

        const hasShadda = marksToDraw.includes("\u0651");
        const aboveVowel = marksToDraw.find((m) => "\u064E\u064F\u0652\u064B\u064C\u0670".includes(m)) || "";
        const belowVowel = marksToDraw.find((m) => "\u0650\u064D".includes(m)) || "";

        const cx = wx1 - uMid * wordSpan; // RTL inside exact word bbox
        // Narrow probe radius stays strictly on this letter's own ink (avoids tall neighboring alif/lam)
        const probeRad = Math.max(1.5, Math.min(slotPxW * 0.28, u * 0.68));
        const colInk = probe ? probe.probeColumn(cx, probeRad, wy0, wy1) : null;

        const baseTopY = colInk ? colInk.topY : (wy0 + (wy1 - wy0) * 0.28);
        const baseBotY = colInk ? colInk.botY : (wy0 + (wy1 - wy0) * 0.78);
        const aboveGap = Math.max(2.6, u * 0.78);
        const belowGap = Math.max(2.6, u * 0.80);

        if (hasShadda && aboveVowel) {
          const shaddaGap = aboveGap + markExtraGapAbove("\u0651", u);
          const shaddaY = clampNumber(baseTopY - shaddaGap, safeMinY + u * 0.82, baseTopY - 2.0);
          const vowelY = clampNumber(shaddaY - u * 1.02, safeMinY, shaddaY - u * 0.72);
          appendTashkilGlyph(svg, "\u0651", cx, shaddaY, u * 0.92);
          appendTashkilGlyph(svg, aboveVowel, cx, vowelY, u * 0.92);
        } else if (hasShadda) {
          const shaddaY = clampNumber(baseTopY - (aboveGap + markExtraGapAbove("\u0651", u)), safeMinY, baseTopY - 2.0);
          appendTashkilGlyph(svg, "\u0651", cx, shaddaY, u);
        } else if (aboveVowel) {
          const aboveY = clampNumber(baseTopY - (aboveGap + markExtraGapAbove(aboveVowel, u)), safeMinY, baseTopY - 2.0);
          appendTashkilGlyph(svg, aboveVowel, cx, aboveY, u);
        }

        if (belowVowel) {
          const belowY = clampNumber(baseBotY + belowGap + markExtraGapBelow(belowVowel, u), baseBotY + 2.0, safeMaxY);
          appendTashkilGlyph(svg, belowVowel, cx, belowY, u);
        }
      }
    }
  }

  layer.appendChild(svg);
  wrapper.appendChild(layer);
}

function makePageGlossaryId(pageNumber, targetLanguage = state.translationLanguage) {
  return `glossary:v5:${getCurrentBookKey()}:p${Number(pageNumber)}:${targetLanguage || "English"}`;
}

function makePageTashkilId(pageNumber, digest) {
  return `tashkil:v2:${getCurrentBookKey()}:p${Number(pageNumber)}:${digest}`;
}

function extractPageGlossaryLines(pageNumber, wrapper = getPageWrapper(pageNumber)) {
  const num = Number(pageNumber);
  const wordMap = state.pageWordMaps.get(num);
  if (wordMap?.text && String(wordMap.text).trim()) {
    const lines = String(wordMap.text)
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (lines.length) return lines;
  }
  if (wordMap?.words?.length) {
    const joined = wordMap.words
      .map((w) => String(w?.text || "").trim())
      .filter(Boolean)
      .join(" ");
    if (joined) return [joined];
  }
  const pageText = state.pageText.get(num);
  if (pageText && String(pageText).trim()) {
    const lines = String(pageText)
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (lines.length) return lines;
  }
  const segments = wrapper ? extractPageTashkilSegments(num, wrapper) : [];
  if (segments.length) return segments.map((s) => s.text);
  return [];
}

function extractClickablePageWords(pageNumber, wrapper = getPageWrapper(pageNumber), {
  targetLanguage = state.translationLanguage || "English",
  excludeWord = "",
  existingWordsMap = null,
  maxWords = 240,
} = {}) {
  const num = Number(pageNumber);
  const wordMap = state.pageWordMaps.get(num);
  const rawTokens = [];

  // 1. Prefer exact clickable OCR word polygons (matches 1:1 with what the user taps!)
  if (Array.isArray(wordMap?.words) && wordMap.words.length) {
    const isArabicDoc = String(state.documentLanguage || "Arabic") === "Arabic";
    for (const w of wordMap.words) {
      const txt = String(w?.text || "").trim();
      if (!txt) continue;
      const conf = Number(w?.confidence ?? 1);
      // Skip low-confidence Latin/ornament OCR hallucinations (e.g. "ENTER", "DIE" at 29% conf on borders)
      if (isArabicDoc && !isArabicText(txt) && Number.isFinite(conf) && conf < 0.55) continue;
      rawTokens.push(txt);
    }
  }
  // 2. Native PDF word hitboxes (matches 1:1 with native PDF taps!)
  if (!rawTokens.length && wrapper) {
    for (const hit of wrapper.querySelectorAll(".native-word-layer .word-hit")) {
      if (hit.dataset.word) rawTokens.push(hit.dataset.word);
    }
  }
  // 3. Fallback to page text lines
  if (!rawTokens.length) {
    for (const ln of extractPageGlossaryLines(num, wrapper)) {
      for (const tok of ln.split(/\s+/)) rawTokens.push(tok);
    }
  }

  const localLangSupported = ["English", "Urdu", "Arabic"].includes(String(targetLanguage || "English").trim());
  const excludeNorm = normalizeWord(cleanWord(excludeWord));
  const excludeLoose = arabicLooseKey(cleanWord(excludeWord));

  const filtered = [];
  const seen = new Set();
  if (excludeNorm) seen.add(excludeNorm);
  if (excludeLoose) seen.add(excludeLoose);

  for (const rawTok of rawTokens) {
    const cleaned = cleanWord(rawTok);
    if (!cleaned || !/\p{L}/u.test(cleaned)) continue;
    if (localLangSupported && isCommonArabicStopword(cleaned)) continue;
    const nk = normalizeWord(cleaned);
    const lk = arabicLooseKey(cleaned);
    if (!nk || seen.has(nk) || (lk && seen.has(lk))) continue;
    if (existingWordsMap && (existingWordsMap[nk] || (lk && existingWordsMap[lk]))) continue;
    seen.add(nk);
    if (lk) seen.add(lk);
    filtered.push(cleaned);
    if (filtered.length >= maxWords) break;
  }
  return filtered;
}

function compactEntryForPageGlossary(word, entry) {
  if (!entry || typeof entry !== "object") return null;
  const clean = cleanWord(word || entry.word);
  const am = entry.arabicMorphology || {};
  const compact = {
    v: String(entry.vocalizedForm || entry.word || clean).trim(),
    l: String(entry.lemma || "").trim(),
    pr: String(entry.pronunciation || "").trim(),
    r: String(entry.root || am.root || "").trim(),
    pt: String(entry.pattern || am.pattern || "").trim(),
    fm: String(am.form || "").trim(),
    p: String(entry.partOfSpeech || "").trim(),
    g: String(entry.grammarLabel || "").trim(),
    reg: String(entry.register || "").trim(),
    m: String(entry.meaning || "").trim(),
    t: String(entry.translation || "").trim(),
    tn: String(am.tense || "").trim(),
    md: String(am.mood || "").trim(),
    pe: String(am.person || "").trim(),
    gd: String(am.gender || "").trim(),
    nm: String(am.number || "").trim(),
    cs: String(am.case || "").trim(),
    dn: String(am.definiteness || "").trim(),
    pa: String(am.past || "").trim(),
    ps: String(am.present || "").trim(),
    im: String(am.imperative || "").trim(),
    vn: String(am.verbalNoun || "").trim(),
    ap: String(am.activeParticiple || "").trim(),
    pp: String(am.passiveParticiple || "").trim(),
    sg: String(am.singular || "").trim(),
    du: String(am.dual || "").trim(),
    pl: String(am.plural || "").trim(),
    ms: String(am.masculine || "").trim(),
    fn: String(am.feminine || "").trim(),
    df: String(am.definite || "").trim(),
  };
  if (Array.isArray(entry.examples) && entry.examples.length) compact.ex = entry.examples.slice(0, 2);
  if (Array.isArray(entry.synonyms) && entry.synonyms.length) compact.sy = entry.synonyms.slice(0, 3);
  if (entry.verbForms) compact.vf = entry.verbForms;
  for (const k of Object.keys(compact)) {
    if (compact[k] === "" || compact[k] === null || compact[k] === undefined) delete compact[k];
  }
  return isValidMeaningEntry(compact) ? compact : null;
}

function stripArabicAffixesLoose(k) {
  let s = String(k || "");
  if (s.length <= 2) return s;
  if (s.length >= 4 && (s[0] === "و" || s[0] === "ف")) s = s.slice(1);
  if (s.length >= 4 && "بكلس".includes(s[0])) s = s.slice(1);
  if (s.length >= 4 && (s.startsWith("ال") || s.startsWith("لل"))) s = s.slice(2);
  const suffixes = ["هما", "كما", "ها", "هم", "هن", "كم", "كن", "نا", "ون", "ين", "ان", "ات", "تم", "تن", "وا", "ه", "ي", "ك", "ت"];
  for (const suf of suffixes) {
    if (s.length - suf.length >= 2 && s.endsWith(suf)) {
      s = s.slice(0, -suf.length);
      break;
    }
  }
  return s;
}

function lcsCharCount(a, b) {
  const m = b.length;
  const dp = new Int16Array(m + 1);
  for (let i = 0; i < a.length; i += 1) {
    let prev = 0;
    const ch = a[i];
    for (let j = 1; j <= m; j += 1) {
      const cur = dp[j];
      if (ch === b[j - 1]) dp[j] = prev + 1;
      else if (dp[j - 1] > dp[j]) dp[j] = dp[j - 1];
      prev = cur;
    }
  }
  return dp[m];
}

function isGlossaryEntryMatchingWord(targetWord, entry) {
  if (!entry || typeof entry !== "object") return false;
  const tk = arabicLooseKey(targetWord);
  if (!tk) return true;
  const sk = arabicLooseKey(entry.v || entry.vocalizedForm || entry.w || entry.word || "");
  const lk = arabicLooseKey(entry.l || entry.lemma || "");
  if (!sk && !lk) return true;
  const primary = sk || lk;
  if (tk === sk || (lk && tk === lk)) return true;

  if (tk.length <= 2) {
    if (primary.length <= 4 && lcsCharCount(tk, primary) >= tk.length) return true;
    if (lk && lk.length <= 4 && lcsCharCount(tk, lk) >= tk.length) return true;
    return false;
  }

  for (const cand of [sk, lk]) {
    if (cand && cand.length >= 2) {
      if ((cand.includes(tk) || tk.includes(cand)) && Math.min(cand.length, tk.length) / Math.max(cand.length, tk.length) >= 0.45) {
        return true;
      }
    }
  }

  const tStem = stripArabicAffixesLoose(tk);
  for (const cand of [sk, lk]) {
    if (!cand) continue;
    const cStem = stripArabicAffixesLoose(cand);
    if (tStem === cStem) return true;
    if (tStem.length >= 2 && cStem.length >= 2) {
      if ((tStem.includes(cStem) || cStem.includes(tStem)) && Math.min(tStem.length, cStem.length) / Math.max(tStem.length, cStem.length) >= 0.55) {
        return true;
      }
      if (lcsCharCount(tStem, cStem) / Math.max(tStem.length, cStem.length) >= 0.65) {
        return true;
      }
    }
  }

  if (sk && lcsCharCount(tk, sk) / Math.max(tk.length, sk.length) >= 0.55) return true;
  return false;
}

function findWordInGlossaryMap(wordsMap, word, targetLanguage = state.translationLanguage) {
  if (!wordsMap || typeof wordsMap !== "object") return null;
  const clean = cleanWord(word);
  const norm = normalizeWord(clean);
  const loose = arabicLooseKey(clean);
  if (!norm && !loose) return null;

  let hit = (norm && wordsMap[norm]) || (loose && wordsMap[loose]) || null;
  if (hit && !isValidMeaningEntry(hit)) {
    console.warn(`[Mutalaah] Ignored empty/placeholder cached glossary entry for "${clean}".`);
    hit = null;
  }
  if (hit && !isGlossaryEntryMatchingWord(clean, hit)) {
    console.warn(`[Mutalaah] Ignored mismatched cached glossary entry for "${clean}" (stored vocalized="${hit.v || hit.vocalizedForm || ""}", lemma="${hit.l || hit.lemma || ""}").`);
    hit = null;
  }
  if (!hit && loose) {
    for (const [k, v] of Object.entries(wordsMap)) {
      if (!v || typeof v !== "object" || !isValidMeaningEntry(v)) continue;
      const matchesKey = arabicLooseKey(k) === loose && isGlossaryEntryMatchingWord(clean, v);
      const matchesVal = arabicLooseKey(v.v || v.vocalizedForm || v.word || "") === loose && isGlossaryEntryMatchingWord(clean, v);
      if (matchesKey || matchesVal) {
        hit = v;
        break;
      }
    }
  }
  return (hit && isValidMeaningEntry(hit)) ? normalizeBundleWordEntry(clean, hit, targetLanguage) : null;
}

async function getCachedPageGlossary(pageNumber, targetLanguage = state.translationLanguage) {
  const num = Number(pageNumber);
  if (!Number.isFinite(num) || num < 1) return null;
  const lang = targetLanguage || "English";
  const langLower = String(lang).trim().toLowerCase();
  const glossaryId = makePageGlossaryId(num, lang);

  const mem = state.pageBundles.get(glossaryId);
  if (mem && mem._hydratedAllVersions && mem.words && Object.keys(mem.words).length > 0) return mem;

  const exact = await getPageBundle(glossaryId);
  const allForPage = await listPageBundlesForPage({
    bookId: getCurrentBookKey(),
    pdfName: state.pdfFile?.name || "",
    pageNumber: num,
    kind: "glossary",
  });

  // Reuse all cached glossary bundles for this page & target language (v1..v5 + any v6 bundles already stored)
  const langMatches = allForPage.filter((b) => {
    const bLang = String(b.targetLanguage || "English").trim().toLowerCase();
    return bLang === langLower;
  });

  const ordered = [];
  const seenIds = new Set();
  for (const b of langMatches) {
    if (!b?.id || seenIds.has(b.id)) continue;
    seenIds.add(b.id);
    ordered.push(b);
  }
  if (exact && !seenIds.has(exact.id)) {
    ordered.push(exact);
  }

  if (!ordered.length) {
    return (mem && mem.words && Object.keys(mem.words).length > 0) ? mem : null;
  }

  // Merge older versions (v1..v4) + current v5 + in-memory entries so previously cached pages NEVER miss!
  const mergedWords = {};
  let complete = Boolean(mem?.complete);
  let coveredWords = Number.isFinite(mem?.coveredWords) ? mem.coveredWords : null;
  let totalWords = Number.isFinite(mem?.totalWords) ? mem.totalWords : null;
  let missingCount = Number.isFinite(mem?.missingCount) ? mem.missingCount : null;
  let latestUpdatedAt = mem?.updatedAt || "";

  for (const b of ordered) {
    if (b.words && typeof b.words === "object") {
      for (const [k, v] of Object.entries(b.words)) {
        if (!k || !v || typeof v !== "object") continue;
        mergedWords[k] = v;
        const nk = normalizeWord(k);
        const lk = arabicLooseKey(k);
        if (nk && !mergedWords[nk]) mergedWords[nk] = v;
        if (lk && !mergedWords[lk]) mergedWords[lk] = v;
      }
    }
    if (b.complete) complete = true;
    if (Number.isFinite(b.coveredWords)) coveredWords = b.coveredWords;
    if (Number.isFinite(b.totalWords)) totalWords = b.totalWords;
    if (Number.isFinite(b.missingCount)) missingCount = b.missingCount;
    if (String(b.updatedAt || "") > latestUpdatedAt) latestUpdatedAt = String(b.updatedAt || "");
  }
  if (mem?.words) {
    for (const [k, v] of Object.entries(mem.words)) {
      if (k && v && typeof v === "object") mergedWords[k] = v;
    }
  }

  const keyCount = Object.keys(mergedWords).length;
  if (keyCount === 0 && !complete) return null;

  const combined = {
    id: glossaryId,
    kind: "glossary",
    bookId: getCurrentBookKey(),
    page: num,
    targetLanguage: lang,
    complete: complete && !(Number(missingCount) > 0),
    coveredWords,
    totalWords,
    missingCount,
    words: mergedWords,
    updatedAt: latestUpdatedAt || new Date().toISOString(),
    _hydratedAllVersions: true,
    _sourceBundleIds: ordered.map((b) => b.id),
  };
  state.pageBundles.set(glossaryId, combined);
  return combined;
}

const pageGlossaryWriteLocks = new Map();

function mergeWordsIntoPageGlossary(
  pageNumber,
  newWordsMap,
  targetLanguage = state.translationLanguage,
  { markComplete = null, preserveExisting = false, coveredWords = null, totalWords = null, missingCount = null } = {},
) {
  const num = Number(pageNumber);
  if (!Number.isFinite(num) || num < 1) return Promise.resolve(null);
  const lang = targetLanguage || "English";
  const glossaryId = makePageGlossaryId(num, lang);
  const incoming = newWordsMap && typeof newWordsMap === "object" ? newWordsMap : {};

  // Update in-memory cache SYNCHRONOUSLY so any immediate click hits in 0 ms!
  const memExisting = state.pageBundles.get(glossaryId) || {
    id: glossaryId,
    kind: "glossary",
    bookId: getCurrentBookKey(),
    page: num,
    targetLanguage: lang,
    complete: false,
    words: {},
  };
  const memMerged = { ...(memExisting.words || {}) };
  for (const [k, v] of Object.entries(incoming)) {
    if (!k || !v || typeof v !== "object") continue;
    if (preserveExisting && memMerged[k]) continue;
    memMerged[k] = v;
  }
  const memComplete = markComplete !== null ? Boolean(markComplete) : Boolean(memExisting.complete);
  const memUpdated = {
    ...memExisting,
    complete: memComplete,
    ...(Number.isFinite(coveredWords) ? { coveredWords } : {}),
    ...(Number.isFinite(totalWords) ? { totalWords } : {}),
    ...(Number.isFinite(missingCount) ? { missingCount } : {}),
    words: memMerged,
    updatedAt: new Date().toISOString(),
  };
  if (Object.keys(memMerged).length > 0 || memUpdated.complete) {
    state.pageBundles.set(glossaryId, memUpdated);
  }

  // Persist to IndexedDB serially without blocking in-memory hits
  const prev = pageGlossaryWriteLocks.get(glossaryId) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const dbExisting = await getPageBundle(glossaryId);
    const latestMem = state.pageBundles.get(glossaryId) || memUpdated;
    const mergedWords = { ...(dbExisting?.words || {}), ...(latestMem.words || {}) };
    for (const [k, v] of Object.entries(incoming)) {
      if (!k || !v || typeof v !== "object") continue;
      if (preserveExisting && mergedWords[k]) continue;
      mergedWords[k] = v;
    }
    const complete = markComplete !== null
      ? Boolean(markComplete)
      : Boolean(dbExisting?.complete || latestMem.complete);
    if (Object.keys(mergedWords).length === 0 && !complete) {
      return null;
    }
    const updated = {
      id: glossaryId,
      kind: "glossary",
      bookId: getCurrentBookKey(),
      page: num,
      targetLanguage: lang,
      model: normalizeAiModel(state.geminiModel),
      dialect: String(state.arabicDialect || "auto").trim().toLowerCase() || "auto",
      complete,
      ...(Number.isFinite(coveredWords)
        ? { coveredWords }
        : (Number.isFinite(latestMem.coveredWords) ? { coveredWords: latestMem.coveredWords }
          : (Number.isFinite(dbExisting?.coveredWords) ? { coveredWords: dbExisting.coveredWords } : {}))),
      ...(Number.isFinite(totalWords)
        ? { totalWords }
        : (Number.isFinite(latestMem.totalWords) ? { totalWords: latestMem.totalWords }
          : (Number.isFinite(dbExisting?.totalWords) ? { totalWords: dbExisting.totalWords } : {}))),
      ...(Number.isFinite(missingCount)
        ? { missingCount }
        : (Number.isFinite(latestMem.missingCount) ? { missingCount: latestMem.missingCount }
          : (Number.isFinite(dbExisting?.missingCount) ? { missingCount: dbExisting.missingCount } : {}))),
      words: mergedWords,
      updatedAt: new Date().toISOString(),
    };
    state.pageBundles.set(glossaryId, updated);
    await savePageBundle(updated);
    try {
      const bc = new BroadcastChannel("mutalaah-cache-sync");
      bc.postMessage({ type: "glossary-updated", bookId: getCurrentBookKey(), page: num });
      bc.close();
    } catch {}
    return updated;
  });

  pageGlossaryWriteLocks.set(glossaryId, next);
  next.finally(() => {
    if (pageGlossaryWriteLocks.get(glossaryId) === next) {
      pageGlossaryWriteLocks.delete(glossaryId);
    }
  });
  return next;
}

async function mergeWordIntoPageGlossary(pageNumber, word, entry, targetLanguage = state.translationLanguage) {
  const clean = cleanWord(word);
  const norm = normalizeWord(clean);
  const loose = arabicLooseKey(clean);
  if (!norm && !loose) return;
  const compact = compactEntryForPageGlossary(clean, entry);
  if (!compact) return;
  const map = {};
  if (norm) map[norm] = compact;
  if (loose && loose !== norm) map[loose] = compact;
  await mergeWordsIntoPageGlossary(pageNumber, map, targetLanguage, { preserveExisting: false });
}

function addWordKeysToSet(targetSet, words) {
  for (const w of words) {
    const nk = normalizeWord(w);
    const lk = arabicLooseKey(w);
    if (nk) targetSet.add(nk);
    if (lk) targetSet.add(lk);
  }
}

function setPrefetchNext5Status(message = "", kind = "info") {
  const el = els.prefetchNext5Status;
  if (!el) return;
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.toggle("is-hidden", !message);
}

function stopNextPagesPrefetch({ clearAttempted = false } = {}) {
  clearTimeout(state.nextPagesPrefetchTimer);
  state.nextPagesPrefetchTimer = null;
  if (state.nextPagesPrefetchController) {
    try {
      state.nextPagesPrefetchController.abort();
    } catch {
      // Ignore abort errors
    }
    state.nextPagesPrefetchController = null;
  }
  state.nextPagesPrefetchRunning = false;
  if (clearAttempted) {
    state.nextPagesPrefetchAttempted.clear();
  }
  setPrefetchNext5Status("");
}

async function ensurePageWordsAvailableForPreload(pageNumber) {
  const num = Number(pageNumber);
  const wrapper = getPageWrapper(num);

  // 1. Extract/download the page word map first when Page OCR mode is enabled
  if (pageOcrModeEnabled() && !state.pageWordMaps.has(num)) {
    try {
      await ensurePageWordMap(num, wrapper, { silent: true, skipCanvasRender: true });
    } catch (err) {
      console.warn(`[Mutalaah] Preload word-map failed for page ${num}:`, err);
    }
  }

  // 2. If page OCR didn't produce words (e.g. pdf_text mode or OCR unavailable), read embedded PDF text directly
  const wm = state.pageWordMaps.get(num);
  if (Array.isArray(wm?.words) && wm.words.length) return;
  if (state.pageText.get(num)?.trim()) return;

  if (state.pdfBackend === "server" && state.serverPdfSession) {
    try {
      const fetchText = (sid) => apiFetch(`${PDF_SERVER_API}/${encodeURIComponent(sid)}/page/${num}/text`, { cache: "force-cache" });
      const sidUsed = state.serverPdfSession;
      let resp = await fetchText(sidUsed);
      if (resp.status === 404 && await reopenExpiredServerPdfSession(sidUsed)) {
        resp = await fetchText(state.serverPdfSession);
      }
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const txt = String(data?.text || "").replace(/\s+/g, " ").trim();
        if (txt) state.pageText.set(num, txt);
      }
    } catch {
      // Ignore background text extraction error
    }
  } else if (state.pdfBackend === "pdfjs" && state.pdfDocument) {
    try {
      const page = await state.pdfDocument.getPage(num);
      const tc = await page.getTextContent();
      const txt = (tc?.items || []).map((it) => String(it?.str || "")).join(" ").replace(/\s+/g, " ").trim();
      if (txt) state.pageText.set(num, txt);
    } catch {
      // Ignore background text extraction error
    }
  }
}

async function preloadSinglePageMeanings(pageNumber, { signal, generation } = {}) {
  const num = Number(pageNumber);
  const targetLanguage = state.translationLanguage || "English";
  const glossaryId = makePageGlossaryId(num, targetLanguage);

  // Step 1: Always ensure the word map (or embedded text) is extracted first
  await ensurePageWordsAvailableForPreload(num);
  if (signal?.aborted || !state.autoPrefetchNextPages || generation !== state.wordMapGeneration) {
    return { status: "aborted" };
  }

  // Step 2: Check existing cached meanings in memory / IndexedDB
  const cached = await getCachedPageGlossary(num, targetLanguage);
  if (signal?.aborted || !state.autoPrefetchNextPages || generation !== state.wordMapGeneration) {
    return { status: "aborted" };
  }

  // If a full-page request is already in flight for this page, join it instead of duplicating
  const existingReq = state.pageBundleRequests.get(glossaryId);
  if (existingReq?.promise) {
    await existingReq.promise.catch(() => {});
    return { status: "joined" };
  }

  const targetWrapper = getPageWrapper(num);
  const rawLines = extractPageGlossaryLines(num, targetWrapper);
  const allPageWords = extractClickablePageWords(num, targetWrapper, {
    targetLanguage,
    existingWordsMap: null,
    maxWords: 280,
  });

  if (!allPageWords.length) {
    await mergeWordsIntoPageGlossary(num, {}, targetLanguage, {
      markComplete: true,
      coveredWords: 0,
      totalWords: 0,
      missingCount: 0,
    });
    return { status: "empty" };
  }

  const existingWords = cached?.words || null;
  const inFlightPrefix = `:${state.documentLanguage}:${targetLanguage}:${state.lookupProvider}`;
  const targetWords = allPageWords.filter((w) => {
    const nk = normalizeWord(w);
    const lk = arabicLooseKey(w);
    if (existingWords && ((nk && existingWords[nk]) || (lk && existingWords[lk]))) return false;
    if (nk && state.inFlightWordLookups.has(`${nk}${inFlightPrefix}`)) return false;
    return true;
  });

  if (!targetWords.length) {
    if (!cached?.complete || Number(cached?.missingCount) > 0) {
      await mergeWordsIntoPageGlossary(num, {}, targetLanguage, {
        markComplete: true,
        coveredWords: allPageWords.length,
        totalWords: allPageWords.length,
        missingCount: 0,
      });
    }
    return { status: "cached" };
  }

  const hasAi = Boolean(state.geminiApiKey || state.geminiConfigured);
  if (!hasAi) return { status: "no-ai" };

  const pageKeys = new Set();
  addWordKeysToSet(pageKeys, targetWords);

  const translateWithSplitFallback = async (wordsSlice, tagSuffix = "preload") => {
    try {
      const res = await translatePageWordsWithAI({
        lines: rawLines,
        targetWords: wordsSlice,
        targetLanguage,
        sourceLanguage: state.documentLanguage || "Arabic",
        dialect: state.arabicDialect,
        bookTitle: getCurrentBookTitleForAi(),
        apiKey: state.geminiApiKey,
        model: state.geminiModel,
        requestTag: `p${num}-${tagSuffix}`,
        maxOutputTokens: 28000,
        signal,
      });
      if (res && Object.keys(res).length > 0) return res;
      throw new Error("Empty preload response");
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
      if (wordsSlice.length >= 30 && tagSuffix === "preload") {
        const mid = Math.ceil(wordsSlice.length / 2);
        const left = await translateWithSplitFallback(wordsSlice.slice(0, mid), "half1").catch(() => ({}));
        if (signal?.aborted) return left;
        const right = await translateWithSplitFallback(wordsSlice.slice(mid), "half2").catch(() => ({}));
        return { ...left, ...right };
      }
      throw err;
    }
  };

  const reqPromise = (async () => {
    const wordsMap = await translateWithSplitFallback(targetWords, "preload");
    if (signal?.aborted || generation !== state.wordMapGeneration) {
      return { count: 0, ok: false };
    }
    const count = Object.keys(wordsMap || {}).length;
    if (count > 0) {
      const combinedCheck = { ...(existingWords || {}), ...wordsMap };
      let totalCovered = 0;
      for (const tw of allPageWords) {
        const nk = normalizeWord(tw);
        const lk = arabicLooseKey(tw);
        if ((nk && combinedCheck[nk]) || (lk && combinedCheck[lk])) totalCovered += 1;
      }
      const missingCount = Math.max(0, allPageWords.length - totalCovered);
      const fullyCovered = missingCount === 0;
      await mergeWordsIntoPageGlossary(num, wordsMap, targetLanguage, {
        preserveExisting: true,
        markComplete: fullyCovered,
        coveredWords: totalCovered,
        totalWords: allPageWords.length,
        missingCount,
      });
      console.info(
        `[Mutalaah] Full-page preload p.${num}: ${totalCovered}/${allPageWords.length} words cached (${missingCount} missing, complete=${fullyCovered}).`,
      );
      return { count, ok: true };
    }
    return { count: 0, ok: false };
  })();

  const safeAll = reqPromise
    .catch((err) => {
      if (err?.name !== "AbortError") {
        console.warn(`[Mutalaah] Auto-preload failed for page ${num}:`, err);
      }
      return { count: 0, ok: false };
    })
    .finally(() => {
      if (state.pageBundleRequests.get(glossaryId)?.promise === safeAll) {
        state.pageBundleRequests.delete(glossaryId);
      }
    });

  state.pageBundleRequests.set(glossaryId, {
    keys: pageKeys,
    promise: safeAll,
  });

  const result = await safeAll;
  return { status: result.ok ? "fetched" : "failed", count: result.count || 0 };
}

function scheduleNextPagesPrefetch(anchorPage = state.currentPage || 1, { immediate = false, delayMs = 450 } = {}) {
  if (!canUseProFeatures() || !state.autoPrefetchNextPages || state.preparedBook || !state.pdfBackend) return;
  if (els.readerScreen?.classList.contains("is-hidden")) return;

  clearTimeout(state.nextPagesPrefetchTimer);
  if (state.nextPagesPrefetchRunning) return;

  const wait = immediate ? 0 : delayMs;
  state.nextPagesPrefetchTimer = window.setTimeout(() => {
    state.nextPagesPrefetchTimer = null;
    void runNextPagesPrefetchLoop();
  }, wait);
}

async function runNextPagesPrefetchLoop() {
  if (state.nextPagesPrefetchRunning) return;
  if (!state.autoPrefetchNextPages || state.preparedBook || !state.pdfBackend) return;
  if (els.readerScreen?.classList.contains("is-hidden")) return;

  const generation = state.wordMapGeneration;
  const controller = new AbortController();
  state.nextPagesPrefetchController = controller;
  state.nextPagesPrefetchRunning = true;

  try {
    while (state.autoPrefetchNextPages && generation === state.wordMapGeneration && !controller.signal.aborted) {
      if (els.readerScreen?.classList.contains("is-hidden")) break;
      const pageCount = getPdfPageCount();
      if (pageCount < 1) break;

      // Sliding window covers current page first (if uncached/partial) + the next 5 pages
      const basePage = clampNumber(Number(state.currentPage || 1), 1, pageCount);
      const startPage = basePage;
      const endPage = Math.min(pageCount, basePage + 5);

      const bookKey = getCurrentBookKey();
      const lang = state.translationLanguage || "English";
      let nextTarget = null;
      let stepIndex = 0;
      const totalWindow = endPage - startPage + 1;

      for (let p = startPage; p <= endPage; p += 1) {
        const attemptKey = `${bookKey}:${p}:${lang}`;
        if (state.nextPagesPrefetchAttempted.has(attemptKey)) continue;
        nextTarget = p;
        stepIndex = p - startPage + 1;
        break;
      }

      if (nextTarget === null) {
        setPrefetchNext5Status(
          state.uiLang === "ar"
            ? `جاهز: ص ${startPage}–${endPage}`
            : `Ready: p. ${startPage}–${endPage}`,
          "success",
        );
        break;
      }

      setPrefetchNext5Status(
        state.uiLang === "ar"
          ? `جارٍ تجهيز ص ${nextTarget} (${stepIndex}/${totalWindow})…`
          : `Preloading p. ${nextTarget} (${stepIndex}/${totalWindow})…`,
        "info",
      );

      const attemptKey = `${bookKey}:${nextTarget}:${lang}`;
      const outcome = await preloadSinglePageMeanings(nextTarget, {
        signal: controller.signal,
        generation,
      });

      if (controller.signal.aborted || !state.autoPrefetchNextPages || generation !== state.wordMapGeneration) {
        break;
      }

      if (outcome.status === "failed") {
        const prevFails = Number(state.nextPagesPrefetchAttempted.get?.(attemptKey) || 0);
        // Track failures up to 2 attempts instead of permanently blacklisting on a single error
        if (prevFails >= 1) {
          state.nextPagesPrefetchAttempted.add(attemptKey);
        } else {
          // Allow one automatic retry on the next loop pass after a short backoff
          state._prefetchFailCounts = state._prefetchFailCounts || new Map();
          const fc = (state._prefetchFailCounts.get(attemptKey) || 0) + 1;
          state._prefetchFailCounts.set(attemptKey, fc);
          if (fc >= 2) state.nextPagesPrefetchAttempted.add(attemptKey);
        }
      } else {
        state.nextPagesPrefetchAttempted.add(attemptKey);
      }

      if (outcome.status === "fetched" || outcome.status === "failed") {
        await new Promise((resolve) => window.setTimeout(resolve, outcome.status === "failed" ? 900 : 350));
      }
    }
  } finally {
    if (state.nextPagesPrefetchController === controller) {
      state.nextPagesPrefetchController = null;
    }
    state.nextPagesPrefetchRunning = false;
  }
}

async function ensurePageTashkil(pageNumber, wrapper = getPageWrapper(pageNumber)) {
  if (!state.tashkilMode || !wrapper) return null;
  if (!state.pageWordMaps.has(pageNumber) && pageOcrModeEnabled()) {
    await ensurePageWordMap(pageNumber, wrapper, { silent: false });
  }

  const segments = extractPageTashkilSegments(pageNumber, wrapper);
  if (!segments.length) return null;

  const rawLines = segments.map((s) => s.text);
  const digest = simpleTextDigest(rawLines.join("\n"));
  const tashkilId = makePageTashkilId(pageNumber, digest);
  const legacyKey = `${getCurrentBookKey()}:p${pageNumber}:${digest}`;

  const mem = state.pageTashkilMaps.get(pageNumber);
  if (mem && mem.cacheKey === tashkilId) {
    renderPageTashkilLayer(pageNumber, wrapper);
    return mem;
  }

  // Check IndexedDB first, then localStorage fallback (fast, 0 AI calls!)
  const storedIdb = await getPageBundle(tashkilId);
  const cachedLines = (Array.isArray(storedIdb?.vocalizedLines) && storedIdb.vocalizedLines.length === rawLines.length)
    ? storedIdb.vocalizedLines
    : (() => {
        const ls = readTashkilStore()[legacyKey];
        return Array.isArray(ls) && ls.length === rawLines.length ? ls : null;
      })();

  if (cachedLines) {
    const entry = { cacheKey: tashkilId, segments, vocalizedLines: cachedLines };
    state.pageTashkilMaps.set(pageNumber, entry);
    renderPageTashkilLayer(pageNumber, wrapper);
    return entry;
  }

  if (state.pageTashkilRequests.has(tashkilId)) {
    return state.pageTashkilRequests.get(tashkilId);
  }

  els.tashkilToggleButton?.classList.add("is-loading");
  setPageWordMapStatus(wrapper, "loading", state.uiLang === "ar" ? "جارٍ التشكيل…" : "Adding tashkil…");

  const generation = state.wordMapGeneration;
  const task = (async () => {
    // Dedicated, fast Tashkil-only AI request (completely separate from page translation!)
    const vocalizedLines = await tashkeelPageLinesWithAI({
      lines: rawLines,
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
    });
    if (generation !== state.wordMapGeneration) return null;
    const entry = { cacheKey: tashkilId, segments, vocalizedLines };
    state.pageTashkilMaps.set(pageNumber, entry);
    saveTashkilToStore(legacyKey, vocalizedLines);
    void savePageBundle({
      id: tashkilId,
      kind: "tashkil",
      bookId: getCurrentBookKey(),
      page: Number(pageNumber),
      digest,
      vocalizedLines,
      updatedAt: new Date().toISOString(),
    });
    const targetWrapper = getPageWrapper(pageNumber) || wrapper;
    if (state.tashkilMode) renderPageTashkilLayer(pageNumber, targetWrapper);
    const mappedCount = state.pageWordMaps.get(pageNumber)?.wordCount ?? segments.length;
    const d = typeof getUiDict === "function" ? getUiDict() : {};
    setPageWordMapStatus(targetWrapper, "ready", typeof d.wordsMapped === "function" ? d.wordsMapped(mappedCount) : `${mappedCount} words mapped`);
    return entry;
  })();

  state.pageTashkilRequests.set(tashkilId, task);
  try {
    return await task;
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not add tashkil to this page.", { kind: "error", duration: 5000 });
    return null;
  } finally {
    if (state.pageTashkilRequests.get(tashkilId) === task) state.pageTashkilRequests.delete(tashkilId);
    if (state.pageTashkilRequests.size === 0) els.tashkilToggleButton?.classList.remove("is-loading");
  }
}
function setTashkilMode(enabled) {
  const next = Boolean(enabled);
  state.tashkilMode = next;
  els.tashkilToggleButton?.classList.toggle("is-active", next);
  els.tashkilToggleButton?.setAttribute("aria-pressed", String(next));

  if (!next) {
    clearTimeout(state.tashkilTimer);
    state.tashkilTimer = null;
    state.tashkilTargetPage = null;
    document.querySelectorAll(".page-tashkil-layer").forEach((el) => el.remove());
    return;
  }

  state.zoomAnchorPage = null;
  syncActivePageFromViewport({ triggerPrefetch: false });
  const activePage = state.currentPage || 1;
  state.tashkilTargetPage = activePage;
  void ensurePageTashkil(activePage, getPageWrapper(activePage));
}

function clearActiveWordHighlight() {
  state.activeWordElement?.classList.remove("is-selected");
  state.activeWordElement = null;
  state.activeOcrHighlight?.remove();
  state.activeOcrHighlight = null;
  clearSentenceHoverOverlay();
  clearSentenceSelectedOverlay();
}

function handleNativeWordClick(event) {
  if (!state.lookupMode && !state.sentenceMode) return;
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
  const pageText = state.pageText.get(pageNumber) || "";
  const seg = hit.sentenceSegment || null;

  if (state.sentenceMode) {
    if (wrapper && seg?.lineBoxes?.length) {
      renderSentenceOverlay(wrapper, seg.lineBoxes, "selected");
    } else {
      state.activeWordElement = hit;
      hit.classList.add("is-selected");
    }
    const sentenceText = seg?.text || getSentenceContext(pageText, word) || word;
    void beginSentenceLookup({ sentence: sentenceText, pageNumber, pageText });
    return;
  }

  state.activeWordElement = hit;
  hit.classList.add("is-selected");
  const context = seg?.text || getSentenceContext(pageText, word);
  const directionLabel = hit.dataset.direction === "rtl" ? " · RTL" : "";

  let bboxRatio = null;
  if (wrapper) {
    const wRect = wrapper.getBoundingClientRect();
    const hRect = hit.getBoundingClientRect();
    if (wRect.width && wRect.height) {
      bboxRatio = {
        x0: clampNumber((hRect.left - wRect.left) / wRect.width, 0, 1),
        y0: clampNumber((hRect.top - wRect.top) / wRect.height, 0, 1),
        x1: clampNumber((hRect.right - wRect.left) / wRect.width, 0, 1),
        y1: clampNumber((hRect.bottom - wRect.top) / wRect.height, 0, 1),
      };
    }
  }

  beginWordLookup({ word, pageNumber, context, bboxRatio, extractionSource: `PDF text layer${directionLabel}` });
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
      // Worker may already have stopped.
    }
  }
}

async function getOcrWorker(language) {
  const Tesseract = await loadTesseract();
  if (state.ocrWorker && state.ocrWorkerLanguage === language) return state.ocrWorker;

  await terminateOcrWorker();
  showToast(`Loading ${language.includes("ara") ? "Arabic " : ""}OCR language data…`, { persistent: true });

  const worker = await Tesseract.createWorker(language, Tesseract.OEM?.LSTM_ONLY ?? 1, {
    workerPath: new URL("./vendor/tesseract/worker.min.js", document.baseURI).href,
    corePath: new URL("./vendor/tesseract/core/", document.baseURI).href,
    workerBlobURL: false,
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
  if (confidence === null) return "";
  const pct = Math.round(confidence * 100);
  const d = typeof getUiDict === "function" ? getUiDict() : {};
  return typeof d.confidencePct === "function" ? d.confidencePct(pct) : `${pct}% confidence`;
}

function createFocusedOcrCrop(canvas, tapX, tapY, offsetX = 0, offsetY = 0) {
  const cropWidth = Math.round(Math.min(canvas.width, Math.max(160, Math.min(520, canvas.width * 0.18))));
  const cropHeight = Math.round(Math.min(canvas.height, Math.max(100, Math.min(280, canvas.height * 0.08))));
  const centerX = clampNumber(tapX + offsetX, cropWidth / 2, canvas.width - cropWidth / 2);
  const centerY = clampNumber(tapY + offsetY, cropHeight / 2, canvas.height - cropHeight / 2);
  const x0 = Math.round(centerX - cropWidth / 2);
  const y0 = Math.round(centerY - cropHeight / 2);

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
        bboxRatio: {
          x0: focused.match.box.x0 / canvas.width,
          y0: focused.match.box.y0 / canvas.height,
          x1: focused.match.box.x1 / canvas.width,
          y1: focused.match.box.y1 / canvas.height,
        },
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
      showToast("The scan could not isolate that word.", { duration: 4200, kind: "warning" });
      return;
    }

    showOcrHighlight(wrapper, canvas, match.box);
    const context = getSentenceContext(cached.text, match.text);
    hideToast();
    beginWordLookup({
      word: match.text,
      pageNumber,
      context,
      bboxRatio: {
        x0: match.box.x0 / canvas.width,
        y0: match.box.y0 / canvas.height,
        x1: match.box.x1 / canvas.width,
        y1: match.box.y1 / canvas.height,
      },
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
  const message = typeof detail === "string" ? detail : detail?.message || detail?.setup || payload?.message;
  return publicServiceMessage(message, fallbackMessage);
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
      ? "Isolating the complete Arabic word for Mutalaah AI…"
      : "Grouping all Arabic letter parts, then reading the complete word…",
    { persistent: true },
  );

  let result = state.ocrCache.get(cacheKey);
  if (!result) {
    const response = await apiFetch(
      `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}/ocr-word`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          x_ratio: xRatio,
          y_ratio: yRatio,
          provider: state.ocrEngine === "gemini" && state.geminiApiKey ? "gemini-browser" : state.ocrEngine,
          gemini_api_key: state.ocrEngine === "smart" ? state.geminiApiKey : null,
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
    if (payload.imageBase64) {
      result.text = await recognizeArabicWordWithGemini({
        imageBase64: payload.imageBase64,
        apiKey: state.geminiApiKey,
        model: state.geminiModel,
      });
    }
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
    bboxRatio: result.bboxRatio || null,
    extractionSource: `${publicProviderLabel(result.provider) || "Arabic OCR"} · grouped word crop`,
  });
  return true;
}

async function runOcrAtPoint(wrapper, clientX, clientY) {
  if (state.preparedBook) { showToast("Use the prepared word map for this book.",{kind:"warning"}); return; }
  if (["tesseract", "none"].includes(state.ocrEngine) || !state.serverPdfSession) {
    await runLegacyTesseractAtPoint(wrapper, clientX, clientY);
    return;
  }

  try {
    await runServerArabicOcrAtPoint(wrapper, clientX, clientY);
  } catch (error) {
    if (state.ocrEngine === "smart") {
      const reason = error instanceof Error ? error.message : "Nuqta/Mutalaah AI was unavailable.";
      showToast(`${reason} Falling back to legacy browser OCR…`, { persistent: true, kind: "warning" });
      await runLegacyTesseractAtPoint(wrapper, clientX, clientY);
      return;
    }
    const message = error instanceof Error ? error.message : "Arabic OCR could not read the selected word.";
    showToast(message, { duration: 7000, kind: "error" });
  }
}

async function handlePdfPageClick(event) {
  if (!state.lookupMode && !state.sentenceMode) return;
  const generation = state.wordMapGeneration;
  if (event.target instanceof Element && event.target.closest(".word-hit, .saved-meaning-pill")) return;
  const wrapper = event.currentTarget;
  const pageNumber = Number(wrapper.dataset.pageNumber);
  const canvas = wrapper.querySelector("canvas");
  if (!Number.isFinite(pageNumber) || !canvas) {
    showToast("This page is still rendering.", { kind: "warning" });
    return;
  }

  if (state.sentenceMode && wrapper.__sentenceSegments?.length) {
    const rect = canvas.getBoundingClientRect();
    const xRatio = clampNumber((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const yRatio = clampNumber((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    const seg = findSentenceSegmentAtPoint(wrapper.__sentenceSegments, xRatio, yRatio);
    if (seg) {
      clearActiveWordHighlight();
      renderSentenceOverlay(wrapper, seg.lineBoxes, "selected");
      const pageText = state.pageWordMaps.get(pageNumber)?.text || state.pageText.get(pageNumber) || "";
      void beginSentenceLookup({ sentence: seg.text, pageNumber, pageText });
      return;
    }
  }

  if (pageOcrModeEnabled()) {
    try {
      const wordMap = await ensurePageWordMap(pageNumber, wrapper);
      if (generation !== state.wordMapGeneration || !wrapper.isConnected) return;
      const rect = canvas.getBoundingClientRect();
      const xRatio = clampNumber((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const yRatio = clampNumber((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      const match = findPageOcrWordAtPoint(wordMap, xRatio, yRatio);
      if (match) {
        await selectPageOcrWord(wrapper, pageNumber, match);
        return;
      }
      if (state.preparedBook || state.extractionMode === "page_ocr") {
        showToast(state.preparedBook ? "No prepared word at that point. Tap a printed word." : "No mapped word was found at that point. Tap closer to the printed word or rescan the page.", { duration: 4200, kind: "warning" });
        return;
      }
    } catch (error) {
      if (generation !== state.wordMapGeneration) return;
      if (state.preparedBook || state.extractionMode === "page_ocr") {
        showToast(error instanceof Error ? error.message : "Page OCR is unavailable.", { duration: 6500, kind: "error" });
        return;
      }
      showToast("Page OCR is unavailable. Trying the next configured selection method…", { duration: 3400, kind: "warning" });
    }
  }

  if (state.preparedBook) return;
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
  let mediaTime = els.mediaElement.currentTime || 0;
  if (
    state.loopA !== null
    && state.loopB !== null
    && state.loopB > state.loopA + 0.2
    && !els.mediaElement.paused
    && mediaTime >= state.loopB
  ) {
    els.mediaElement.currentTime = state.loopA;
    mediaTime = state.loopA;
  }
  const subtitleTime = mediaTime - state.subtitleOffset;
  const cueIndex = findCueIndex(subtitleTime);

  if (
    state.autoPauseCue
    && !els.mediaElement.paused
    && state.activeCueIndex >= 0
    && cueIndex !== state.activeCueIndex
    && state.lastAutoPausedCueIndex !== state.activeCueIndex
  ) {
    const prevCue = state.cues[state.activeCueIndex];
    if (prevCue && subtitleTime >= prevCue.end) {
      state.lastAutoPausedCueIndex = state.activeCueIndex;
      els.mediaElement.pause();
    }
  }

  if (cueIndex !== state.activeCueIndex) {
    state.activeCueIndex = cueIndex;
    if (cueIndex >= 0) {
      state.lastDisplayedCueIndex = cueIndex;
      syncActiveTranscriptCue(cueIndex);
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
      showToast("Playback was blocked. Tap play again.", { kind: "warning" });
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
  if (els.fontSizeOutput) els.fontSizeOutput.textContent = `${safe} px`;
  storageSet("captionReader.fontSize", String(safe));
}

function applyOpacity(value) {
  const safe = Math.max(25, Math.min(100, Number(value)));
  document.documentElement.style.setProperty("--caption-opacity", String(safe / 100));
  if (els.opacityOutput) els.opacityOutput.textContent = `${safe}%`;
  storageSet("captionReader.opacity", String(safe));
}

function applyCaptionWidth(value) {
  const safe = Math.max(320, Math.min(1100, Number(value)));
  document.documentElement.style.setProperty("--caption-width", `${safe}px`);
  if (els.widthOutput) els.widthOutput.textContent = `${safe} px`;
  storageSet("captionReader.width", String(safe));
}

function populatePreferenceSelects() {
  const d = typeof getUiDict === "function" ? getUiDict() : {};
  const docLabels = d.docLangLabels || {};
  const transLabels = d.transLangLabels || {};
  const ocrLabels = d.ocrLangLabels || {};

  const prevDoc = els.sourceLanguageSelect.value || state.documentLanguage;
  const prevTrans = els.translationLanguageSelect.value || state.translationLanguage;
  const prevOcr = els.ocrLanguageSelect.value || state.ocrLanguage;

  els.sourceLanguageSelect.replaceChildren();
  for (const language of DOCUMENT_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language.value;
    option.textContent = docLabels[language.value] || language.label;
    els.sourceLanguageSelect.appendChild(option);
  }
  if (prevDoc) els.sourceLanguageSelect.value = prevDoc;

  els.translationLanguageSelect.replaceChildren();
  for (const language of TRANSLATION_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language;
    option.textContent = transLabels[language] || language;
    els.translationLanguageSelect.appendChild(option);
  }
  if (prevTrans) els.translationLanguageSelect.value = prevTrans;

  els.ocrLanguageSelect.replaceChildren();
  for (const language of OCR_LANGUAGES) {
    const option = document.createElement("option");
    option.value = language.value;
    option.textContent = ocrLabels[language.value] || language.label;
    els.ocrLanguageSelect.appendChild(option);
  }
  if (prevOcr) els.ocrLanguageSelect.value = prevOcr;

  if (els.arabicDialectSelect) {
    const prevDialect = els.arabicDialectSelect.value || state.arabicDialect || "auto";
    els.arabicDialectSelect.replaceChildren();
    for (const item of ARABIC_DIALECTS) {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      els.arabicDialectSelect.appendChild(option);
    }
    els.arabicDialectSelect.value = prevDialect;
  }

  if (els.geminiModelInput && els.geminiModelInput.tagName === "SELECT") {
    const prevModel = els.geminiModelInput.value || state.geminiModel || DEFAULT_GEMINI_MODEL;
    els.geminiModelInput.replaceChildren();
    for (const item of AI_MODELS) {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      els.geminiModelInput.appendChild(option);
    }
    if (![...els.geminiModelInput.options].some((o) => o.value === prevModel)) {
      const custom = document.createElement("option");
      custom.value = prevModel;
      custom.textContent = prevModel;
      els.geminiModelInput.appendChild(custom);
    }
    els.geminiModelInput.value = prevModel;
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
  state.ocrEngine = storageGet("captionReader.ocrEngine", "none");
  if (ocrArchitectureVersion !== "page-word-map-v2") {
    state.extractionMode = "page_ocr";
    state.pageOcrProvider = "auto";
    state.ocrEngine = "none";
    storageSet("captionReader.extractionMode", state.extractionMode);
    storageSet("captionReader.pageOcrProvider", state.pageOcrProvider);
    storageSet("captionReader.ocrEngine", state.ocrEngine);
    storageSet("captionReader.ocrArchitectureVersion", "page-word-map-v2");
  }
  state.ocrLanguage = storageGet("captionReader.ocrLanguage", "ara+eng");
  state.nuqtaModel = storageGet("captionReader.nuqtaModel", DEFAULT_NUQTA_MODEL);
  state.pauseOnLookup = storageGet("captionReader.pauseOnLookup", "true") !== "false";
  state.autoPrefetchNextPages = storageGet("captionReader.autoPrefetchNextPages", "false") === "true";
  state.arabicDialect = storageGet("captionReader.arabicDialect", "auto") || "auto";
  const savedModel = storageGet("captionReader.geminiModel", "");
  state.geminiModel = normalizeAiModel(savedModel || DEFAULT_GEMINI_MODEL);
  storageSet("captionReader.geminiModel", state.geminiModel);
  state.geminiApiKey = sessionGet("captionReader.geminiApiKey", "");
  if (isPublicWeb()) {
    if (isPublicWeb() && !publicCloudActive() && !["pdf_text", "tap_ocr"].includes(state.extractionMode)) {
      state.extractionMode = "page_ocr";
    }
    state.ocrEngine = "none";
    state.geminiApiKey = "";
    state.pageOcrProvider = "auto";
  }


  if (els.fontSizeInput) els.fontSizeInput.value = String(fontSize);
  if (els.opacityInput) els.opacityInput.value = String(opacity);
  if (els.widthInput) els.widthInput.value = String(width);
  state.subtitleOffset = Number.isFinite(offset) ? offset : 0;

  els.lookupProviderSelect.value = state.lookupProvider;
  els.sourceLanguageSelect.value = state.documentLanguage;
  if (els.arabicDialectSelect) els.arabicDialectSelect.value = state.arabicDialect;
  els.translationLanguageSelect.value = state.translationLanguage;
  els.textDirectionSelect.value = state.textDirection;
  els.extractionModeSelect.value = state.extractionMode;
  els.pageOcrProviderSelect.value = state.pageOcrProvider;
  els.ocrEngineSelect.value = state.ocrEngine;
  els.ocrLanguageSelect.value = state.ocrLanguage;
  els.nuqtaModelInput.value = state.nuqtaModel;
  els.pauseOnLookupToggle.checked = state.pauseOnLookup;
  if (els.prefetchNext5Toggle) els.prefetchNext5Toggle.checked = state.autoPrefetchNextPages;
  els.geminiModelInput.value = state.geminiModel;
  els.geminiApiKeyInput.value = state.geminiApiKey;
  updateGeminiOptionState();

  applyFontSize(fontSize);
  applyOpacity(opacity);
  applyCaptionWidth(width);
  els.offsetOutput.textContent = `${state.subtitleOffset >= 0 ? "+" : ""}${state.subtitleOffset.toFixed(2)} s`;
  setShowSavedAnnotations(storageGet("captionReader.showSavedAnnotations", "false") === "true");
}

function updateGeminiOptionState() {
  const hasKey = Boolean(state.geminiApiKey || state.geminiConfigured);
  const lookupOption = els.lookupProviderSelect.querySelector('option[value="gemini"]');
  const rereadOption = els.ocrEngineSelect.querySelector('option[value="gemini"]');
  if (lookupOption) lookupOption.disabled = state.geminiConfigLoaded && !hasKey;
  if (rereadOption) rereadOption.disabled = state.geminiConfigLoaded && !hasKey;

  if (state.geminiConfigLoaded && !hasKey && state.lookupProvider === "gemini") {
    state.lookupProvider = "smart";
    els.lookupProviderSelect.value = state.lookupProvider;
    storageSet("captionReader.lookupProvider", state.lookupProvider);
  }
  if (state.geminiConfigLoaded && !hasKey && state.ocrEngine === "gemini") {
    state.ocrEngine = "none";
    els.ocrEngineSelect.value = state.ocrEngine;
    storageSet("captionReader.ocrEngine", state.ocrEngine);
  }
}

async function applyLookupCorrection() {
  if (!state.currentLookupContext) return;
  const corrected = cleanWord(els.lookupCorrectionInput.value);
  if (!corrected) {
    showToast("Enter a readable corrected word first.", { kind: "warning" });
    return;
  }
  if (corrected === cleanWord(state.currentLookupContext.word)) {
    els.applyCorrectionButton.disabled = true;
    return;
  }
  const context = state.currentLookupContext;
  const prepared = state.preparedBook;
  if (prepared && context.preparedWordId) {
    const original = prepared.pages[context.pageNumber]?.words.find(w=>w.id===context.preparedWordId);
    if (!original) return showToast("The original prepared word is missing.",{kind:"error"});
    try {
      await savePreparedCorrection(prepared.id,context.pageNumber,original.id,original.text,corrected);
      if (state.preparedBook !== prepared || state.currentLookupContext !== context) return;
      prepared.corrections = prepared.corrections.filter(c=>c.page!==context.pageNumber || c.wordId!==original.id);
      prepared.corrections.push({page:context.pageNumber,wordId:original.id,originalText:original.text,text:corrected});
      state.pageWordMaps.delete(context.pageNumber);
      await ensurePageWordMap(context.pageNumber);
      state.lookupCache.clear();
    } catch(error) { showToast(error.message,{kind:"error"}); return; }
  }
  const previousSource = context.extractionSource || "OCR";
  void beginWordLookup({
    ...state.currentLookupContext,
    word: corrected,
    originalWord: state.currentLookupContext.originalWord || state.currentLookupContext.word,
    extractionSource: `${previousSource} · manually corrected`,
    ocrConfidence: null,
  });
}

async function manualRereadCurrentLookupWord() {
  const ctx = state.currentLookupContext;
  if (!ctx || !ctx.pageNumber || !ctx.bboxRatio) return;
  const btn = els.rereadLookupWordButton;
  const prevLabel = btn?.textContent || "Re-read with AI";
  if (btn) {
    btn.disabled = true;
    btn.textContent = state.uiLang === "ar" ? "جارٍ القراءة…" : "Reading crop…";
  }
  try {
    const reread = await rereadPageOcrWord(
      ctx.pageNumber,
      { text: ctx.word, bboxRatio: ctx.bboxRatio, polygon: ctx.polygon, confidence: ctx.ocrConfidence },
      { manual: true },
    );
    const recognized = cleanWord(reread?.text || "");
    if (!recognized) {
      showToast("AI could not read a word from this crop.", { kind: "warning" });
      return;
    }
    els.lookupCorrectionInput.value = recognized;
    const prevSource = ctx.ocrProvider || ctx.extractionSource || "Page OCR";
    const providerTag = reread?.provider || "Mutalaah AI";
    if (recognized === cleanWord(ctx.word)) {
      showToast(`Confirmed “${recognized}” (${providerTag}).`, { duration: 2400 });
      return;
    }
    void beginWordLookup({
      ...ctx,
      word: recognized,
      originalWord: ctx.originalWord || ctx.word,
      extractionSource: `${prevSource} → ${providerTag}`,
      ocrConfidence: null,
    });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not re-read this word crop.", { duration: 4500, kind: "error" });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}


function loadDictionary() {
  try {
    const parsed = JSON.parse(storageGet(DICTIONARY_STORAGE_KEY, "[]"));
    state.dictionary = Array.isArray(parsed)
      ? parsed.map((item) => ({ ...item, ...normalizeEntry(item, item.word, item.targetLanguage || "English"), extractionSource: publicProviderLabel(item.extractionSource), ocrProvider: publicProviderLabel(item.ocrProvider) }))
      : [];
  } catch {
    state.dictionary = [];
  }
  renderDictionary();
}

function persistDictionary() {
  storageSet(DICTIONARY_STORAGE_KEY, JSON.stringify(state.dictionary));
  renderDictionary();
  renderAllSavedAnnotations();
  window.dispatchEvent(new CustomEvent("mutalaah:dictionary-change"));
}

function findSavedEntry(word) {
  const normalized = normalizeWord(word);
  return state.dictionary.find((entry) => normalizeWord(entry.word) === normalized || normalizeWord(entry.lemma) === normalized) || null;
}

let lookupCloseTimer = null;

function setLookupLoading(word, detail = "Checking the local dictionary.") {
  setDirectionalText(els.lookupWord, word || "Word", { useReaderPreference: true });
  els.lookupVocalized.textContent = "";
  els.lookupVocalized.classList.add("is-hidden");
  els.lookupPronunciation.textContent = "";
  els.lookupLemma.textContent = "";
  els.lookupLemma.classList.add("is-hidden");
  els.lookupPartOfSpeech.textContent = "";
  els.lookupPartOfSpeech.classList.add("is-hidden");
  els.lookupGrammarLabel.textContent = "";
  els.lookupGrammarLabel.classList.add("is-hidden");
  if (els.lookupRegisterLabel) {
    els.lookupRegisterLabel.textContent = "";
    els.lookupRegisterLabel.classList.add("is-hidden");
  }
  // Clear all previous word fields & reset scroll so stale details never flash
  els.lookupMeaning.textContent = "";
  els.lookupTranslation.textContent = "";
  els.lookupTargetLanguage.textContent = "";
  els.lookupExamples.replaceChildren();
  els.lookupExamplesSection.classList.add("is-hidden");
  els.arabicMorphologyGrid.replaceChildren();
  els.lookupArabicMorphologySection.classList.add("is-hidden");
  els.lookupVerbFormsSection.classList.add("is-hidden");
  els.lookupSynonyms.replaceChildren();
  els.lookupSynonymsSection.classList.add("is-hidden");
  els.lookupContext.textContent = "";
  els.lookupLocation.textContent = "";
  els.lookupContextSection.classList.add("is-hidden");
  els.lookupSource.textContent = "";
  const ocrDetails = els.lookupRecognitionSection?.querySelector("details");
  if (ocrDetails) ocrDetails.open = false;
  els.lookupContent.scrollTop = 0;

  els.lookupLoading.classList.remove("is-hidden");
  const d = typeof getUiDict === "function" ? getUiDict() : {};
  els.lookupLoadingTitle.textContent = typeof d.lookingUpWord === "function" ? d.lookingUpWord(word) : `Looking up “${word}”…`;
  els.lookupLoadingDetail.textContent = detail === "Checking the local dictionary." ? (d.wordLoadingSub || detail) : detail;
  els.lookupContent.classList.add("is-hidden");
  els.lookupError.classList.add("is-hidden");
  els.lookupRetryButton.classList.add("is-hidden");
  document.querySelector("#lookupDeepMorphologyBtn")?.classList.add("is-hidden");
  els.lookupSaveButton.disabled = true;
  els.lookupSaveButton.classList.remove("is-saved");
  els.lookupStarButton.classList.remove("is-active");
}

function openLookupPanel() {
  hideToast();
  if (lookupCloseTimer !== null) {
    clearTimeout(lookupCloseTimer);
    lookupCloseTimer = null;
  }
  els.lookupBackdrop.classList.remove("is-hidden");
  els.lookupBackdrop.setAttribute("aria-hidden", "false");
  els.lookupContent.scrollTop = 0;
  requestAnimationFrame(() => els.lookupPanel.classList.add("is-open"));
}

function closeLookupPanel() {
  state.currentLookupRequest?.abort();
  state.currentLookupRequest = null;
  els.lookupPanel.classList.remove("is-open");
  if (lookupCloseTimer !== null) clearTimeout(lookupCloseTimer);
  lookupCloseTimer = window.setTimeout(() => {
    lookupCloseTimer = null;
    els.lookupBackdrop.classList.add("is-hidden");
    els.lookupBackdrop.setAttribute("aria-hidden", "true");
  }, 180);
  clearActiveWordHighlight();
}


const _clientTelemetryQueue = [];
let _clientTelemetryTimer = null;

function flushClientTelemetry({ useBeacon = false } = {}) {
  clearTimeout(_clientTelemetryTimer);
  _clientTelemetryTimer = null;
  if (!_clientTelemetryQueue.length || isPublicWeb()) return;
  const batch = _clientTelemetryQueue.splice(0, 60);
  const body = JSON.stringify({ events: batch });
  try {
    if (useBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/admin/telemetry/client", new Blob([body], { type: "application/json" }));
      return;
    }
    void apiFetch("/api/admin/telemetry/client", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => {});
  } catch {
    // Telemetry is strictly best-effort and never interrupts reading.
  }
}

function recordClientCacheMetric({ tag, cacheHit, pageNumber = 0 }) {
  if (isPublicWeb()) return;
  _clientTelemetryQueue.push({
    eventType: "cache",
    tag: String(tag || (cacheHit ? "page_cache_hit" : "cache_miss")),
    bookHash: state.serverPdfHash || "",
    bookTitle: state.pdfFile?.name || "",
    pageNumber: Number(pageNumber || 0),
    cacheHit: Boolean(cacheHit),
    latencyMs: 0,
  });
  if (_clientTelemetryQueue.length >= 12) {
    flushClientTelemetry();
  } else if (_clientTelemetryTimer === null) {
    _clientTelemetryTimer = window.setTimeout(() => flushClientTelemetry(), 12000);
  }
}

async function resolveWordLookup(word, context, signal, { allowPrepared = true, pageNumber = null, forceDeepAi = false } = {}) {
  if (!forceDeepAi && allowPrepared && state.preparedBook) {
    const targetNorm = normalizeWord(word);
    const targetLoose = arabicLooseKey(word);
    const validPageNum = Number.isFinite(Number(pageNumber)) && Number(pageNumber) >= 1 ? Number(pageNumber) : null;
    if (validPageNum) {
      const cachedPage = await getCachedPageGlossary(validPageNum, state.translationLanguage);
      const bundleHit = findWordInGlossaryMap(cachedPage?.words, word, state.translationLanguage);
      if (bundleHit && bundleHit.meaning) {
        return { ...bundleHit, word, source: "Offline Book Pack" };
      }
    }
    const vocabList = Array.isArray(state.preparedBook.vocabulary) ? state.preparedBook.vocabulary : [];
    const candidates = vocabList.filter((e) => {
      const langOk = (e.targetLanguage || "English").toLowerCase() === (state.translationLanguage || "English").toLowerCase();
      const wn = normalizeWord(e.word);
      const wl = arabicLooseKey(e.word);
      return langOk && ((targetNorm && wn === targetNorm) || (targetLoose && wl === targetLoose));
    });
    const exact = candidates.find((e) => cleanWord(e.word) === cleanWord(word));
    const entry = exact || candidates[0] || vocabList.find((e) => (targetLoose && arabicLooseKey(e.word) === targetLoose));
    if (entry) return { ...entry, word, source: entry.source || "Offline Book Pack" };
  }
  const cacheKey = `${normalizeWord(word)}:${state.documentLanguage}:${state.translationLanguage}:${state.lookupProvider}:${state.geminiModel}:${state.arabicDialect}`;
  if (!forceDeepAi) {
    const cached = state.lookupCache.get(cacheKey);
    if (cached && isValidMeaningEntry(cached)) return cached;
  }

  const validPage = Number.isFinite(Number(pageNumber)) && Number(pageNumber) >= 1 ? Number(pageNumber) : null;

  if (!forceDeepAi) {
    const savedEntry = findSavedEntry(word);
    if (savedEntry && isValidMeaningEntry(savedEntry)) {
      recordClientCacheMetric({ tag: "dict_hit", cacheHit: true, pageNumber: validPage || 0 });
      state.lookupCache.set(cacheKey, savedEntry);
      return savedEntry;
    }

    // 1. Check already-cached page glossary in memory / IndexedDB (0 ms, 0 AI calls!)
    if (validPage && !state.preparedBook) {
      const cachedPage = await getCachedPageGlossary(validPage, state.translationLanguage);
      const hit = findWordInGlossaryMap(cachedPage?.words, word, state.translationLanguage);
      if (hit && isValidMeaningEntry(hit)) {
        console.info(`[Mutalaah] Page ${validPage} cache HIT for "${word}" (0 API calls).`);
        recordClientCacheMetric({ tag: "page_cache_hit", cacheHit: true, pageNumber: validPage });
        state.lookupCache.set(cacheKey, hit);
        return hit;
      }
      console.info(
        `[Mutalaah] Page ${validPage} cache MISS for "${word}" (norm="${normalizeWord(word)}", loose="${arabicLooseKey(word)}", cachedKeys=${cachedPage?.words ? Object.keys(cachedPage.words).length : 0}, lang="${state.translationLanguage}", bookKey="${getCurrentBookKey()}").`,
      );
    }
  }

  const provider = state.lookupProvider;
  const localEntry = !forceDeepAi ? lookupLocalEntry(word, state.translationLanguage) : null;
  const arabicWord = isArabicText(word);

  if (provider === "local") {
    return localEntry || createFallbackEntry(word, state.translationLanguage);
  }

  // Built-in stopword lexicon resolves instantly with 0 AI calls
  if (localEntry && localEntry.translation) {
    recordClientCacheMetric({ tag: "lexicon_hit", cacheHit: true, pageNumber: validPage || 0 });
    return localEntry;
  }
  if (!forceDeepAi && validPage && !state.preparedBook) {
    recordClientCacheMetric({ tag: "cache_miss", cacheHit: false, pageNumber: validPage });
  }

  const hasGemini = Boolean(state.geminiApiKey || state.geminiConfigured);

  // 2. Full-Page Sliding-Window Coordination (zero half-page calls):
  //    - If a full-page preload is ALREADY in flight for this page, await it (0 extra API calls).
  //    - Otherwise fall straight through to a fast single-word lookup (~0.8s) and let the
  //      sliding-window preloader (when enabled) fill the rest of this page + next 5 pages.
  if (
    !forceDeepAi
    && hasGemini
    && !state.preparedBook
    && validPage
  ) {
    const glossaryId = makePageGlossaryId(validPage, state.translationLanguage);
    const inFlight = state.pageBundleRequests.get(glossaryId);
    // Deduplicate concurrent clicks on the exact same word
    if (state.inFlightWordLookups.has(cacheKey)) {
      return state.inFlightWordLookups.get(cacheKey);
    }

    if (inFlight?.promise) {
      const norm = normalizeWord(cleanWord(word));
      const loose = arabicLooseKey(cleanWord(word));
      const inFullPage = !inFlight.keys || inFlight.keys.has(norm) || (loose && inFlight.keys.has(loose));
      if (inFullPage) {
        els.lookupLoadingDetail.textContent = state.uiLang === "ar"
          ? "جارٍ جلب المعنى من ذاكرة الصفحة…"
          : "Loading word from page cache…";
        await inFlight.promise;
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const freshPage = await getCachedPageGlossary(validPage, state.translationLanguage);
        const hit = findWordInGlossaryMap(freshPage?.words, word, state.translationLanguage);
        if (hit && hit.meaning) {
          console.info(`[Mutalaah] Page ${validPage} in-flight full-page HIT for "${word}" (0 extra API calls).`);
          state.lookupCache.set(cacheKey, hit);
          return hit;
        }
        console.warn(`[Mutalaah] Page ${validPage} MISS after full-page preload finished for "${word}" (falling back to single-word AI).`);
      }
    } else if (state.autoPrefetchNextPages) {
      const attemptKey = `${getCurrentBookKey()}:${validPage}:${state.translationLanguage || "English"}`;
      if (!state.nextPagesPrefetchAttempted.has(attemptKey)) {
        // Defer slightly (150ms) so this single-word click registers in inFlightWordLookups first
        scheduleNextPagesPrefetch(validPage, { delayMs: 150 });
      }
    }
  }

  if (provider === "gemini") {
    els.lookupLoadingDetail.textContent = "Asking Mutalaah AI…";
    if (!hasGemini) {
      return localEntry || createFallbackEntry(word, state.translationLanguage);
    }
    const wordReq = lookupWithAI({
      word,
      context,
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      dialect: state.arabicDialect,
      bookTitle: getCurrentBookTitleForAi(),
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
      bypassCache: Boolean(forceDeepAi),
      signal,
    });
    state.inFlightWordLookups.set(cacheKey, wordReq);
    let result;
    try {
      result = await wordReq;
    } finally {
      if (state.inFlightWordLookups.get(cacheKey) === wordReq) {
        state.inFlightWordLookups.delete(cacheKey);
      }
    }
    state.lookupCache.set(cacheKey, result);
    if (validPage && !state.preparedBook) void mergeWordIntoPageGlossary(validPage, word, result, state.translationLanguage);
    return result;
  }

  if (localEntry && (localEntry.translation || !hasGemini)) return localEntry;

  if (hasGemini) {
    try {
      els.lookupLoadingDetail.textContent = arabicWord
        ? "Asking Mutalaah AI for the Arabic lemma, root, contextual meaning, and morphology."
        : "Asking Mutalaah AI for a contextual definition and translation.";
      const wordReq = lookupWithAI({
        word,
        context,
        sourceLanguage: state.documentLanguage,
        targetLanguage: state.translationLanguage,
        dialect: state.arabicDialect,
        bookTitle: getCurrentBookTitleForAi(),
        apiKey: state.geminiApiKey,
        model: state.geminiModel,
        bypassCache: Boolean(forceDeepAi),
        signal,
      });
      state.inFlightWordLookups.set(cacheKey, wordReq);
      let result;
      try {
        result = await wordReq;
      } finally {
        if (state.inFlightWordLookups.get(cacheKey) === wordReq) {
          state.inFlightWordLookups.delete(cacheKey);
        }
      }
      state.lookupCache.set(cacheKey, result);
      if (validPage && !state.preparedBook) void mergeWordIntoPageGlossary(validPage, word, result, state.translationLanguage);
      return result;
    } catch (error) {
      if (signal.aborted) throw error;
      if (localEntry) return localEntry;
      if (arabicWord) {
        const fallback = createFallbackEntry(word, state.translationLanguage);
        fallback.meaning = error instanceof Error
          ? `Lookup failed: ${publicServiceMessage(error.message)}`
          : "Lookup failed. Tap Try again or check your connection.";
        return fallback;
      }
      els.lookupLoadingDetail.textContent = "Mutalaah AI was unavailable. Trying the free English dictionary.";
    }
  }

  if (arabicWord) return createFallbackEntry(word, state.translationLanguage);

  try {
    els.lookupLoadingDetail.textContent = "Checking the free English dictionary.";
    const result = await lookupFreeDictionary(word, state.translationLanguage, signal);
    state.lookupCache.set(cacheKey, result);
    return result;
  } catch (error) {
    if (signal.aborted) throw error;
    const fallback = createFallbackEntry(word, state.translationLanguage);
    fallback.meaning = error instanceof Error ? `${fallback.meaning} (${publicServiceMessage(error.message)})` : fallback.meaning;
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
  bboxRatio = null,
  documentName = "",
  sourceKind = "",
  preparedWordId = null,
  forceDeepAi = false,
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
  els.lookupRecognitionProvider.textContent = publicProviderLabel(ocrProvider || extractionSource || "Word source");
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
    extractionSource: publicProviderLabel(extractionSource),
    ocrProvider: publicProviderLabel(ocrProvider),
    ocrConfidence: normalizeOcrConfidence(ocrConfidence),
    polygon,
    bboxRatio,
    documentName: documentName || state.pdfFile?.name || "",
    sourceKind: sourceKind || "",
    preparedWordId,
  };
  state.currentLookupEntry = null;

  try {
    const entry = await resolveWordLookup(clean, context, controller.signal, {
      allowPrepared: Boolean(preparedWordId),
      pageNumber,
      forceDeepAi: Boolean(forceDeepAi),
    });
    if (sequence !== state.lookupSequence || controller.signal.aborted) return;
    const normalized = normalizeEntry(entry, clean, state.translationLanguage);
    if (entry?.fromPageBundle) normalized.fromPageBundle = true;
    state.currentLookupEntry = normalized;
    renderLookupEntry(state.currentLookupEntry, state.currentLookupContext);
  } catch (error) {
    if (controller.signal.aborted) return;
    renderLookupError(error instanceof Error ? error.message : "The word could not be looked up.");
  }
}

function renderLookupError(message) {
  els.lookupLoading.classList.add("is-hidden");
  els.lookupContent.classList.add("is-hidden");
  els.lookupError.textContent = publicServiceMessage(message);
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
  els.lookupRecognitionProvider.textContent = publicProviderLabel(contextInfo.ocrProvider || contextInfo.extractionSource || "Word source");
  els.lookupRecognitionConfidence.textContent = formatOcrConfidence(contextInfo.ocrConfidence);
  els.lookupCorrectionInput.value = contextInfo.preparedWordId ? contextInfo.word : normalizedEntry.word;
  els.applyCorrectionButton.disabled = true;
  if (els.rereadLookupWordButton) {
    const canManualReread = Boolean(
      !state.preparedBook
      && contextInfo.pageNumber
      && contextInfo.bboxRatio
      && (state.geminiApiKey || state.geminiConfigured || state.ocrEngine === "tesseract"),
    );
    els.rereadLookupWordButton.classList.toggle("is-hidden", !canManualReread);
    els.rereadLookupWordButton.disabled = false;
    els.rereadLookupWordButton.textContent = state.uiLang === "ar"
      ? "إعادة قراءة بالذكاء"
      : (state.uiLang === "ur" ? "AI سے دوبارہ پڑھیں" : "Re-read with AI");
  }
  els.lookupLoading.classList.add("is-hidden");
  els.lookupError.classList.add("is-hidden");
  els.lookupRetryButton.classList.add("is-hidden");
  els.lookupContent.classList.remove("is-hidden");
  els.lookupContent.scrollTop = 0;

  setDirectionalText(els.lookupWord, normalizedEntry.word, { useReaderPreference: true, language: normalizedEntry.language });
  setDirectionalText(els.lookupVocalized, normalizedEntry.vocalizedForm || "", { useReaderPreference: true, language: normalizedEntry.language });
  els.lookupVocalized.classList.toggle("is-hidden", !normalizedEntry.vocalizedForm || normalizedEntry.vocalizedForm === normalizedEntry.word);
  els.lookupPronunciation.textContent = normalizedEntry.pronunciation || "";
  const dUi = typeof getUiDict === "function" ? getUiDict() : {};
  setDirectionalText(els.lookupLemma, normalizedEntry.lemma ? `${dUi.lemmaPrefix || "Lemma:"} ${normalizedEntry.lemma}` : "", { useReaderPreference: true });
  els.lookupLemma.classList.toggle("is-hidden", !normalizedEntry.lemma || normalizeWord(normalizedEntry.lemma) === normalizeWord(normalizedEntry.word));
  els.lookupPartOfSpeech.textContent = normalizedEntry.partOfSpeech || "unknown";
  els.lookupPartOfSpeech.classList.remove("is-hidden");
  setDirectionalText(els.lookupGrammarLabel, normalizedEntry.grammarLabel || "", { useReaderPreference: true, language: normalizedEntry.language });
  els.lookupGrammarLabel.classList.toggle("is-hidden", !normalizedEntry.grammarLabel);
  if (els.lookupRegisterLabel) {
    const regText = String(normalizedEntry.register || "").trim();
    setDirectionalText(els.lookupRegisterLabel, regText, { useReaderPreference: true, language: "Arabic" });
    els.lookupRegisterLabel.classList.toggle("is-hidden", !regText);
  }

  setDirectionalText(els.lookupMeaning, normalizedEntry.meaning);
  const tLangRaw = normalizedEntry.targetLanguage || state.translationLanguage;
  els.lookupTargetLanguage.textContent = dUi.transLangLabels?.[tLangRaw] || tLangRaw;
  setDirectionalText(els.lookupTranslation, normalizedEntry.translation || dUi.translationUnavailable || (import.meta.env?.VITE_MUTALAAH_PUBLIC_WEB === "1" ? (typeof localStorage !== "undefined" && localStorage.getItem("mutalaah.cloud.auth.v1") ? "Translation is temporarily unavailable right now." : "Sign in to your account to view translations.") : "Translation unavailable in the current lookup mode."));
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
    for (const [key, englishLabel, arabicLabel, urduLabel] of ARABIC_MORPHOLOGY_FIELDS) {
      const value = morphology[key];
      if (!value) continue;
      const row = document.createElement("div");
      const term = document.createElement("dt");
      if (state.uiLang === "ar") {
        term.innerHTML = `<span lang="ar" dir="rtl">${arabicLabel}</span>`;
      } else if (state.uiLang === "ur") {
        term.innerHTML = `<span lang="ur" dir="rtl">${urduLabel || arabicLabel}</span><small lang="ar" dir="rtl">${arabicLabel}</small>`;
      } else {
        term.innerHTML = `<span>${englishLabel}</span><small lang="ar" dir="rtl">${arabicLabel}</small>`;
      }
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
  if (contextInfo.extractionSource) locationParts.push(publicProviderLabel(contextInfo.extractionSource));
  els.lookupLocation.textContent = locationParts.join(" · ");
  els.lookupSource.textContent = publicProviderLabel(normalizedEntry.source) || "Lookup";

  els.lookupSaveButton.disabled = false;
  els.lookupSaveButton.classList.toggle("is-saved", Boolean(saved));
  const savedLbl = dUi.btnSavedDict || "Saved in Dictionary";
  const addLbl = dUi.btnAddDict || "Add to Dictionary";
  els.lookupSaveButton.innerHTML = saved
    ? `<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg> ${savedLbl}`
    : `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg> ${addLbl}`;

  // Offer optional deep morphology/examples fetch for compact Page Bundle entries
  const actionsWrap = els.lookupSaveButton?.parentElement;
  if (actionsWrap) {
    let deepBtn = actionsWrap.querySelector("#lookupDeepMorphologyBtn");
    if (!deepBtn) {
      deepBtn = document.createElement("button");
      deepBtn.id = "lookupDeepMorphologyBtn";
      deepBtn.type = "button";
      deepBtn.className = "secondary-button is-hidden";
      deepBtn.addEventListener("click", () => {
        if (state.currentLookupContext) {
          void beginWordLookup({ ...state.currentLookupContext, forceDeepAi: true });
        }
      });
      actionsWrap.insertBefore(deepBtn, els.lookupSaveButton);
    }
    const isBroken = !isValidMeaningEntry(normalizedEntry);
    const canFetchDeep = Boolean(!state.preparedBook && (state.geminiApiKey || state.geminiConfigured));
    if (isBroken) {
      deepBtn.textContent = state.uiLang === "ar"
        ? "إعادة جلب بالذكاء"
        : state.uiLang === "ur"
          ? "AI سے دوبارہ حاصل کریں"
          : "Re-fetch with AI";
    } else if (entry?.fromPageBundle) {
      deepBtn.textContent = state.uiLang === "ar"
        ? "تصريف وأمثلة"
        : state.uiLang === "ur"
          ? "مکمل صرف و مثالیں"
          : "Full morphology";
    } else {
      deepBtn.textContent = state.uiLang === "ar"
        ? "تحديث بالذكاء"
        : state.uiLang === "ur"
          ? "AI سے تازہ کریں"
          : "Refresh AI";
    }
    deepBtn.classList.toggle("is-hidden", !canFetchDeep);
  }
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
    bboxRatio: state.currentLookupContext?.bboxRatio || existing?.bboxRatio || null,
    pdfHash: state.serverPdfHash || existing?.pdfHash || "",
    documentName: state.currentLookupContext?.documentName || existing?.documentName || "",
    sourceKind: state.currentLookupContext?.sourceKind || existing?.sourceKind || "",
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

function summarizeCardGloss(entry) {
  const isNonEn = entry.targetLanguage && entry.targetLanguage !== "English";
  const raw = String(
    (isNonEn && entry.translation)
      ? entry.translation
      : (entry.meaning || entry.translation || ""),
  ).trim();
  if (!raw) return "";
  const concise = raw.split(/\s+[—–]\s+|\s*\(/)[0].trim().replace(/[;:,]+$/, "");
  return concise.length >= 3 ? concise : raw;
}

function createDictionaryCard(entry) {
  const normalizedEntry = { ...entry, ...normalizeEntry(entry, entry.word, entry.targetLanguage || "English") };
  const card = document.createElement("article");
  card.className = "dictionary-card dict-minimal-card";
  card.tabIndex = 0;
  card.dataset.language = isArabicEntry(normalizedEntry) ? "Arabic" : normalizedEntry.language;

  const header = document.createElement("div");
  header.className = "dictionary-card-header";

  const word = document.createElement("strong");
  word.className = "dict-card-word";
  setDirectionalText(word, normalizedEntry.vocalizedForm || normalizedEntry.word, { useReaderPreference: true, language: normalizedEntry.language });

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
  header.append(word, actions);

  const gloss = document.createElement("p");
  gloss.className = "dict-card-gloss";
  setDirectionalText(gloss, summarizeCardGloss(normalizedEntry) || "—");

  const footer = document.createElement("div");
  footer.className = "dict-card-meta-row";

  const tags = document.createElement("div");
  tags.className = "dict-card-tags";
  if (normalizedEntry.partOfSpeech && normalizedEntry.partOfSpeech !== "unknown") {
    const pos = document.createElement("span");
    pos.className = "dict-tag dict-tag-pos";
    pos.textContent = normalizedEntry.partOfSpeech;
    tags.appendChild(pos);
  }
  const rootVal = normalizedEntry.arabicMorphology?.root || normalizedEntry.root || "";
  if (rootVal) {
    const rootTag = document.createElement("span");
    rootTag.className = "dict-tag dict-tag-root";
    setDirectionalText(rootTag, rootVal, { language: "Arabic" });
    tags.appendChild(rootTag);
  }
  footer.appendChild(tags);

  if (normalizedEntry.pageNumber) {
    const pageEl = document.createElement("span");
    pageEl.className = "dict-card-page";
    pageEl.textContent = `p. ${normalizedEntry.pageNumber}`;
    footer.appendChild(pageEl);
  }

  card.append(header, gloss, footer);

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

function isQuranEntry(entry) {
  return entry?.sourceKind === "quran"
    || String(entry?.documentName || "").startsWith("القرآن")
    || String(entry?.extractionSource || "").includes("القرآن");
}

function renderDictionary() {
  if (typeof updateDictionaryReviewBadge === "function") updateDictionaryReviewBadge();
  const count = state.dictionary.length;
  const badgeText = count > 99 ? "99+" : String(count);
  els.dictionaryCountBadge.textContent = badgeText;
  els.dictionaryCountBadge.classList.toggle("is-hidden", count === 0);
  const quranBadge = document.querySelector("#quranDictCountBadge");
  if (quranBadge) {
    quranBadge.textContent = badgeText;
    quranBadge.classList.toggle("is-hidden", count === 0);
  }
  const dDict = typeof getUiDict === "function" ? getUiDict() : {};
  els.dictionarySummary.textContent = typeof dDict.savedWordsCount === "function" ? dDict.savedWordsCount(count) : `${count} saved ${count === 1 ? "word" : "words"}`;

  const query = normalizeWord(els.dictionarySearchInput?.value || "");
  const filter = els.dictionaryFilterSelect?.value || "current-book";
  const currentDocName = state.pdfFile?.name || "";
  const filtered = state.dictionary.filter((entry) => {
    const matchesQuery = !query || [entry.word, entry.lemma, entry.meaning, entry.translation]
      .some((value) => normalizeWord(value).includes(query));
    const matchesBook = filter !== "current-book" || Boolean(currentDocName && entry.documentName === currentDocName);
    const matchesFilter = filter === "current-book" || filter === "all"
      || (filter === "quran" && isQuranEntry(entry))
      || (filter === "starred" && entry.starred)
      || (filter === "verbs" && isVerbEntry(entry))
      || (filter === "arabic" && isArabicEntry(entry));
    return matchesQuery && matchesBook && matchesFilter;
  });

  els.dictionaryList.replaceChildren();
  for (const entry of filtered) els.dictionaryList.appendChild(createDictionaryCard(entry));
  els.dictionaryEmpty.classList.toggle("is-hidden", filtered.length > 0);
  if (!filtered.length && count > 0) {
    els.dictionaryEmpty.querySelector("strong").textContent = dDict.dictNoMatchTitle || "No matching words";
    els.dictionaryEmpty.querySelector("p").textContent = dDict.dictNoMatchDesc || "Try a different search or filter.";
  } else {
    els.dictionaryEmpty.querySelector("strong").textContent = dDict.dictEmptyTitle || "No saved words yet";
    els.dictionaryEmpty.querySelector("p").textContent = dDict.dictEmptyDesc || "Turn on Word lookup (L), tap a word in the PDF, and add it to your dictionary.";
  }
}

function openDictionary({ toggle = false, defaultFilter = "" } = {}) {
  hideToast();
  const isAlreadyOpen = !els.dictionaryPanel.classList.contains("is-hidden");
  if (toggle && isAlreadyOpen) {
    els.dictionaryPanel.classList.add("is-hidden");
    return;
  }
  closeAllSideDrawers(els.dictionaryPanel, { keepTranscript: false });
  if (defaultFilter && els.dictionaryFilterSelect) {
    els.dictionaryFilterSelect.value = defaultFilter;
  } else if (!state.pdfFile && els.dictionaryFilterSelect?.value === "current-book") {
    els.dictionaryFilterSelect.value = "all";
  }
  els.dictionaryPanel.classList.remove("is-hidden");
  renderDictionary();
  window.setTimeout(() => els.dictionarySearchInput.focus(), 60);
}

function downloadBlob(filename, type, content) {
  void saveBlobCrossPlatform(filename, type, content).catch((error) => {
    console.error("Could not save file", error);
    showToast(error instanceof Error ? error.message : "Could not save the exported file.", { kind: "error" });
  });
}

function exportDictionaryJson() {
  downloadBlob("mutalaah-dictionary.json", "application/json;charset=utf-8", JSON.stringify(state.dictionary, null, 2));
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
  downloadBlob("mutalaah-dictionary.csv", "text/csv;charset=utf-8", `\uFEFF${[header, ...rows].join("\n")}`);
}

async function testPageOcrProvider() {
  if (isPublicWeb() && !publicCloudActive()) { state.pageOcrAvailable = false; return; }
  els.testPageOcrButton.disabled = true;
  els.pageOcrStatus.textContent = "Checking page OCR…";
  els.pageOcrStatus.dataset.kind = "info";
  try {
    const response = await apiFetch(OCR_PROVIDERS_STATUS_API, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(readApiError(payload, `Page OCR status failed with ${response.status}.`));
    state.pageOcrStatus = payload;
    const selected = state.pageOcrProvider === "auto" ? payload.defaultProvider : state.pageOcrProvider;
    const provider = payload.providers?.[selected];
    if (!provider?.packageInstalled) {
      throw new Error(
        selected === "surya"
          ? "Surya OCR is not installed. Run 'pip install surya-ocr' in the backend."
          : "The cloud recognition service is not installed.",
      );
    }
    if (!provider?.configured) {
      throw new Error("Page recognition is not configured. Check the service configuration.");
    }
    const isLocalProvider = provider.cloud === false || selected === "surya";
    const used = Object.values(payload.usage || {}).reduce((sum, value) => sum + Number(value || 0), 0);
    const limit = Number(payload.monthlyPageLimit || 0);
    const usageLabel = isLocalProvider
      ? "local (no cloud limit)"
      : (limit > 0 ? `${used}/${limit} cloud pages this month` : `${used} cloud pages this month`);
    state.pageOcrAvailable = true;
    els.pageOcrStatus.textContent = isPublicWeb() ? "Ready · Mutalaah AI" : `Ready · ${publicProviderLabel(provider.label)} · ${usageLabel}`;
    els.pageOcrStatus.dataset.kind = "success";
  } catch (error) {
    state.pageOcrAvailable = false;
    els.pageOcrStatus.textContent = error instanceof Error ? publicServiceMessage(error.message) : "Page OCR is not configured.";
    els.pageOcrStatus.dataset.kind = "error";
  } finally {
    els.testPageOcrButton.disabled = false;
  }
}

async function testNuqtaConnection() {
  if (isPublicWeb()) return;
  els.testNuqtaButton.disabled = true;
  els.nuqtaStatus.textContent = "Checking local Nuqta…";
  els.nuqtaStatus.dataset.kind = "info";
  try {
    const response = await apiFetch(OCR_STATUS_API, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(readApiError(payload, `Nuqta status failed with ${response.status}.`));

    if (!payload.ollamaReachable) {
      throw new Error("Ollama is not running.");
    }

    const selected = (els.nuqtaModelInput.value.trim() || DEFAULT_NUQTA_MODEL).toLocaleLowerCase();
    const models = Array.isArray(payload.models) ? payload.models : [];
    const installed = models.some((model) => {
      const name = String(model || "").toLocaleLowerCase();
      return name === selected || name.includes("nuqta-arabic-ocr-0.8b");
    });
    if (!installed) {
      throw new Error("Ollama is connected, but the Nuqta 0.8B model is not downloaded yet.");
    }

    els.nuqtaStatus.textContent = "Ready · Nuqta 0.8B is installed locally";
    els.nuqtaStatus.dataset.kind = "success";
  } catch (error) {
    els.nuqtaStatus.textContent = error instanceof Error ? publicServiceMessage(error.message) : "Nuqta is not available.";
    els.nuqtaStatus.dataset.kind = "error";
  } finally {
    els.testNuqtaButton.disabled = false;
  }
}

async function testGeminiConnection() {
  const key = els.geminiApiKeyInput.value.trim();
  if (!key && !state.geminiConfigured) {
    els.geminiStatus.textContent = "AI is not configured. Set up an access key or contact your administrator.";
    els.geminiStatus.dataset.kind = "error";
    return;
  }

  els.testGeminiButton.disabled = true;
  els.geminiStatus.textContent = "Testing…";
  els.geminiStatus.dataset.kind = "info";
  try {
    const useArabicTest = state.documentLanguage === "Arabic";
    const result = await lookupWithAI({
      word: useArabicTest ? "يَتَعَلَّمُ" : "learn",
      context: useArabicTest ? "يَتَعَلَّمُ الطَّالِبُ كَلِمَاتٍ جَدِيدَةً مِنَ الْكِتَابِ." : "People learn new words while reading.",
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      apiKey: key || "",
      model: els.geminiModelInput.value.trim() || DEFAULT_GEMINI_MODEL,
    });
    els.geminiStatus.textContent = `Connected · ${result.word} (${result.source})`;
    els.geminiStatus.dataset.kind = "success";
  } catch (error) {
    els.geminiStatus.textContent = error instanceof Error ? publicServiceMessage(error.message) : "Connection failed.";
    els.geminiStatus.dataset.kind = "error";
  } finally {
    els.testGeminiButton.disabled = false;
  }
}

function returnToSetup() {
  clearTimeout(state.progressSaveTimer);
  clearTimeout(state.prefetchOcrTimer);
  state.prefetchOcrTimer = null;
  state.prefetchOcrTargetPage = null;
  clearTimeout(state.tashkilTimer);
  state.tashkilTimer = null;
  state.tashkilTargetPage = null;
  stopNextPagesPrefetch({ clearAttempted: true });
  if (state.activePageRaf !== null) { cancelAnimationFrame(state.activePageRaf); state.activePageRaf = null; }
  const finalProgress = saveCurrentReadingProgress();
  state.currentBookId = null;
  state.preparedBook = null;
  syncPreparedReaderSettings();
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
  setTashkilMode(false);
  setDrawMode(false);
  clearAbLoop();
  closeLookupPanel();
  els.settingsPanel.classList.add("is-hidden");
  els.dictionaryPanel.classList.add("is-hidden");
  releaseObjectUrls();
  els.readerScreen.classList.add("is-hidden");
  els.setupScreen.classList.remove("is-hidden");
  if (els.startButton) els.startButton.disabled = false;
  validateSetup();
  void finalProgress.finally(() => renderLibrary());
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


// --- 1-Click Offline .mutalaah Book Pack Unpacker (pure browser, zero dependencies) ---
async function inflateRawBytes(compressed) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser does not support native ZIP decompression (DecompressionStream).");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  void writer.write(compressed).then(() => writer.close()).catch(() => {});
  const outBuf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(outBuf);
}

async function unpackMutalaahZip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  if (bytes.length < 22) throw new Error("Invalid .mutalaah pack (file is too small).");

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let off = bytes.length - 22; off >= minOffset; off -= 1) {
    if (view.getUint32(off, true) === 0x06054b50) {
      eocdOffset = off;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("Not a valid .mutalaah ZIP archive.");

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");
  const files = new Map();

  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("Corrupted .mutalaah archive central directory.");
    }
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupted entry header for ${name}.`);
    }
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

    let unpacked;
    if (method === 0) {
      unpacked = rawSlice.slice();
    } else if (method === 8) {
      unpacked = await inflateRawBytes(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${name}.`);
    }
    files.set(name, unpacked);
  }

  const manifestBytes = files.get("manifest.json");
  const pdfBytes = files.get("book.pdf");
  if (!manifestBytes || !pdfBytes) {
    throw new Error("Incomplete .mutalaah pack (missing manifest.json or book.pdf).");
  }

  const manifest = JSON.parse(decoder.decode(manifestBytes));
  const pages = files.has("pages.json") ? JSON.parse(decoder.decode(files.get("pages.json"))) : {};
  const vocabulary = files.has("vocabulary.json") ? JSON.parse(decoder.decode(files.get("vocabulary.json"))) : [];
  const bundles = files.has("bundles.json") ? JSON.parse(decoder.decode(files.get("bundles.json"))) : [];
  const srtBytes = files.get("lesson.srt") || null;

  let packSha256 = String(manifest.packSha256 || "");
  if (!packSha256 && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", arrayBuffer);
    packSha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  if (!manifest.pdfSha256 && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", pdfBytes);
    manifest.pdfSha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  return {
    manifest,
    packSha256: packSha256 || `local-${Date.now()}`,
    pdfBlob: new Blob([pdfBytes], { type: "application/pdf" }),
    srtBlob: srtBytes ? new Blob([srtBytes], { type: "text/plain;charset=utf-8" }) : null,
    pages,
    vocabulary: Array.isArray(vocabulary) ? vocabulary : [],
    bundles: Array.isArray(bundles) ? bundles : [],
  };
}

async function importOfflinePackFile(file) {
  if (!file) return;
  showToast(`Importing offline pack “${file.name}”…`, { persistent: true });
  try {
    const buf = await file.arrayBuffer();
    const pack = await unpackMutalaahZip(buf);
    const bookId = await savePreparedBook(pack);

    // Restore bundled page glossaries & tashkil directly into IndexedDB for 0ms offline lookups
    let restoredBundles = 0;
    for (const b of pack.bundles || []) {
      if (!b || typeof b !== "object") continue;
      const pNum = Number(b.page || 0);
      if (pNum < 1) continue;
      if (b.kind === "glossary" && b.words && Object.keys(b.words).length) {
        const lang = b.targetLanguage || pack.manifest.targetLanguage || "English";
        await savePageBundle({
          id: `glossary:v5:${bookId}:p${pNum}:${lang}`,
          kind: "glossary",
          bookId,
          page: pNum,
          targetLanguage: lang,
          complete: Boolean(b.complete),
          words: b.words,
          updatedAt: b.updatedAt || new Date().toISOString(),
        });
        restoredBundles += 1;
      } else if (b.kind === "tashkil" && Array.isArray(b.vocalizedLines) && b.vocalizedLines.length) {
        const digest = b.digest || simpleTextDigest(b.vocalizedLines.join("\n"));
        await savePageBundle({
          id: `tashkil:v2:${bookId}:p${pNum}:${digest}`,
          kind: "tashkil",
          bookId,
          page: pNum,
          digest,
          vocalizedLines: b.vocalizedLines,
          updatedAt: b.updatedAt || new Date().toISOString(),
        });
      }
    }

    await renderLibrary();
    const ocrCount = Object.keys(pack.pages || {}).length;
    showToast(
      `Imported “${pack.manifest.title}” offline (${ocrCount} OCR pages · ${pack.vocabulary.length} words · ${restoredBundles} page glossaries).`,
      { kind: "success", duration: 4200 },
    );
    await openSavedBook(bookId);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not import offline book pack.", { kind: "error", duration: 6000 });
  }
}

async function exportCurrentBookOfflinePack() {
  if (!state.pdfFile) {
    showToast("Open a PDF book first to export an offline pack.", { kind: "warning" });
    return;
  }
  const btn = document.querySelector("#exportOfflinePackReaderBtn");
  const prevLabel = btn?.textContent || "Export Pack";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Packing…";
  }
  showToast("Building 1-click offline .mutalaah pack…", { persistent: true });
  try {
    const bookKey = getCurrentBookKey();
    const pageCount = getPdfPageCount();
    const defaultLang = state.translationLanguage || "English";
    const bundlesToPack = [];
    const vocabByKey = new Map();

    const addVocab = (rawWord, rawObj, lang) => {
      const clean = cleanWord(rawWord || rawObj?.word || rawObj?.v || "");
      if (!clean || !rawObj || typeof rawObj !== "object") return;
      const m = String(rawObj.m || rawObj.meaning || "").trim();
      const t = String(rawObj.t || rawObj.translation || (lang === "English" ? m : "")).trim();
      if (!m && !t) return;
      const tLang = String(lang || rawObj.targetLanguage || defaultLang).trim();
      const k = `${normalizeWord(clean)}::${tLang.toLowerCase()}`;
      if (vocabByKey.has(k)) return;
      vocabByKey.set(k, {
        ...normalizeBundleWordEntry(clean, rawObj, tLang),
        source: "Offline Book Pack",
      });
    };

    for (let p = 1; p <= pageCount; p += 1) {
      const gb = await getCachedPageGlossary(p, defaultLang);
      if (gb?.words && Object.keys(gb.words).length) {
        bundlesToPack.push({
          kind: "glossary",
          page: p,
          targetLanguage: gb.targetLanguage || defaultLang,
          complete: Boolean(gb.complete),
          words: gb.words,
          updatedAt: gb.updatedAt || new Date().toISOString(),
        });
        const seen = new Set();
        for (const [k, v] of Object.entries(gb.words)) {
          if (!v || seen.has(v)) continue;
          seen.add(v);
          addVocab(v.v || k, v, gb.targetLanguage || defaultLang);
        }
      }
    }

    const docName = state.pdfFile.name || "";
    for (const d of state.dictionary) {
      if (!d.documentName || d.documentName === docName) {
        addVocab(d.word, d, d.targetLanguage || defaultLang);
      }
    }

    const form = new FormData();
    form.append("pdf", state.pdfFile, state.pdfFile.name);
    if (state.srtFile) form.append("srt", state.srtFile, state.srtFile.name);
    form.append("pdf_hash", state.serverPdfHash || "");
    form.append("title", (state.pdfFile.name || "book").replace(/\.pdf$/i, ""));
    form.append("pdf_name", state.pdfFile.name || "book.pdf");
    form.append("target_language", defaultLang);
    form.append(
      "vocabulary_file",
      new Blob([JSON.stringify([...vocabByKey.values()])], { type: "application/json" }),
      "vocabulary.json",
    );
    form.append(
      "bundles_file",
      new Blob([JSON.stringify(bundlesToPack)], { type: "application/json" }),
      "bundles.json",
    );

    const resp = await apiFetch("/api/admin/pack/export", { method: "POST", body: form });
    if (!resp.ok) {
      const payload = await resp.json().catch(() => ({}));
      throw new Error(readApiError(payload, `Offline pack export failed (HTTP ${resp.status}).`));
    }
    const blob = await resp.blob();
    const cleanTitle = (state.pdfFile.name || "mutalaah-book").replace(/\.pdf$/i, "");
    await saveBlobCrossPlatform(`${cleanTitle}.mutalaah`, "application/octet-stream", blob);
    const ocrPages = resp.headers.get("X-Mutalaah-Pack-Pages") || "0";
    showToast(`Saved ${cleanTitle}.mutalaah (${formatBytes(blob.size)} · ${ocrPages} OCR pages · ${vocabByKey.size} words).`, { kind: "success", duration: 4200 });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not export offline pack.", { kind: "error", duration: 5500 });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}

els.addBookButton?.addEventListener("click", () => els.pdfInput?.click());
els.emptyAddBookButton?.addEventListener("click", () => els.pdfInput?.click());
document.querySelector("#heroAddBookButton")?.addEventListener("click", () => els.pdfInput?.click());
const offlinePackInputEl = document.querySelector("#offlinePackInput");
document.querySelector("#importOfflinePackButton")?.addEventListener("click", () => offlinePackInputEl?.click());
offlinePackInputEl?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) void importOfflinePackFile(file);
});
document.querySelector("#exportOfflinePackReaderBtn")?.addEventListener("click", () => {
  void exportCurrentBookOfflinePack();
});
els.pdfInput?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (/\.mutalaah$/i.test(file.name)) {
    void importOfflinePackFile(file);
    return;
  }
  // Reopening the exact PDF of an installed prepared book must reuse its word maps.
  if (getRuntimeKind() === "web" && file.size <= MAX_PACK_BYTES && globalThis.crypto?.subtle) {
    try {
      const candidates = (await listBooks()).filter(b=>b.prepared && b.hasPdfBlob && b.pdfSize===file.size);
      if (candidates.length) {
        const hash = await sha256File(file);
        const match = candidates.find(b=>b.prepared.pdfSha256===hash);
        if (match) { await openSavedBook(match.id); return; }
      }
    } catch(error) { console.warn("Prepared PDF matching unavailable",error); }
  }
  state.pdfFile = file;
  state.mediaFile = null;
  state.srtFile = null;
  void startSession({ fromLibrary: false });
});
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

function applyPendingMediaSeek() {
  if (!state.mediaRestorePending) return;
  const duration = els.mediaElement.duration;
  const restoreTime = Number(state.pendingRestoreMediaTime || 0);
  if (!Number.isFinite(duration) || duration <= 0) return;
  if (restoreTime > 0 && restoreTime < duration) {
    if (Math.abs((els.mediaElement.currentTime || 0) - restoreTime) > 1.5) {
      try {
        els.mediaElement.currentTime = restoreTime;
      } catch {
        // Retry on canplay
      }
    }
  } else {
    state.mediaRestorePending = false;
    state.pendingRestoreMediaTime = 0;
  }
}

els.mediaElement.addEventListener("loadedmetadata", () => {
  const duration = els.mediaElement.duration;
  els.durationLabel.textContent = formatTime(duration, duration >= 3600);
  els.seekInput.max = Number.isFinite(duration) ? String(duration) : "100";
  applyPendingMediaSeek();
  updateCaption();
});

els.mediaElement.addEventListener("canplay", () => {
  applyPendingMediaSeek();
});

els.mediaElement.addEventListener("seeked", () => {
  if (!state.mediaRestorePending) return;
  const restoreTime = Number(state.pendingRestoreMediaTime || 0);
  if (Math.abs((els.mediaElement.currentTime || 0) - restoreTime) <= 2.5) {
    state.mediaRestorePending = false;
    state.pendingRestoreMediaTime = 0;
    scheduleProgressSave();
    updateCaption();
  }
});

els.mediaElement.addEventListener("error", () => {
  if (!state.mediaFile) return;
  showToast("Could not play this media file in the browser. You can keep reading the PDF or replace the file in Settings.", { duration: 5000, kind: "warning" });
  syncPlayButton();
});

els.mediaElement.addEventListener("timeupdate", () => {
  updateCaption();
  const now = Date.now();
  if (now - state.lastMediaSaveAt >= 5000) {
    state.lastMediaSaveAt = now;
    scheduleProgressSave();
  }
});
els.mediaElement.addEventListener("play", syncPlayButton);
els.mediaElement.addEventListener("pause", () => {
  syncPlayButton();
  void saveCurrentReadingProgress();
});
els.mediaElement.addEventListener("seeked", () => {
  void saveCurrentReadingProgress();
});
els.mediaElement.addEventListener("ended", () => {
  syncPlayButton();
  void saveCurrentReadingProgress();
});
els.mediaElement.addEventListener("ratechange", () => {
  const matching = [...els.speedSelect.options].find((option) => Number(option.value) === els.mediaElement.playbackRate);
  if (matching) els.speedSelect.value = matching.value;
});

els.zoomOutButton.addEventListener("click", () => changePdfZoom(-0.1));
els.zoomInButton.addEventListener("click", () => changePdfZoom(0.1));

els.pdfScroll.addEventListener("wheel", (event) => {
  // Always allow mouse-wheel & trackpad scrolling even while Draw/Interact mode is active.
  if (!event.ctrlKey || !state.pdfBackend) return;
  event.preventDefault();
  changePdfZoom(event.deltaY < 0 ? 0.1 : -0.1, event.clientX, event.clientY);
}, { passive: false });

els.settingsButton.addEventListener("click", () => {
  hideToast();
  const willOpen = els.settingsPanel.classList.contains("is-hidden");
  closeAllSideDrawers(els.settingsPanel, { keepTranscript: true });
  els.settingsPanel.classList.toggle("is-hidden", !willOpen);
});
els.closeSettingsButton.addEventListener("click", () => els.settingsPanel.classList.add("is-hidden"));
els.attachMediaButton?.addEventListener("click", async () => {
  if (typeof window.showOpenFilePicker === "function") {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "Video or Audio",
            accept: {
              "video/*": [".mp4", ".mkv", ".webm", ".mov", ".m4v"],
              "audio/*": [".mp3", ".m4a", ".wav", ".ogg"],
            },
          },
        ],
      });
      if (handle) {
        const file = await handle.getFile();
        await attachMediaToCurrentBook(file, handle);
      }
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      // Fall back to standard file input if picker is unavailable/blocked
    }
  }
  els.attachMediaInput?.click();
});
els.attachMediaInput?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) void attachMediaToCurrentBook(file);
  event.target.value = "";
});
els.removeMediaButton?.addEventListener("click", () => void removeMediaFromCurrentBook());

els.reconnectMediaBtn?.addEventListener("click", async () => {
  if (state.pendingMediaHandle) {
    const file = await resolveFileFromHandle(state.pendingMediaHandle);
    if (file) {
      await attachMediaToCurrentBook(file, state.pendingMediaHandle);
      return;
    }
  }
  els.attachMediaButton?.click();
});
els.dismissReconnectBtn?.addEventListener("click", () => {
  els.reconnectMediaBanner?.classList.add("is-hidden");
});

els.attachSrtButton?.addEventListener("click", () => els.attachSrtInput?.click());
els.attachSrtInput?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) void attachSrtToCurrentBook(file);
  event.target.value = "";
});
els.removeSrtButton?.addEventListener("click", () => void removeSrtFromCurrentBook());
els.fontSizeInput?.addEventListener("input", () => applyFontSize(els.fontSizeInput.value));
els.opacityInput?.addEventListener("input", () => applyOpacity(els.opacityInput.value));
els.widthInput?.addEventListener("input", () => applyCaptionWidth(els.widthInput.value));
els.offsetMinusButton?.addEventListener("click", () => updateOffset(-0.25));
els.offsetPlusButton?.addEventListener("click", () => updateOffset(0.25));
els.cueTimingToggle?.addEventListener("change", () => {
  els.cueTime?.classList.toggle("is-hidden", !els.cueTimingToggle.checked);
});
els.fullscreenButton.addEventListener("click", toggleFullscreen);

els.lookupModeButton.addEventListener("click", () => setLookupMode(!state.lookupMode));
els.tashkilToggleButton?.addEventListener("click", () => setTashkilMode(!state.tashkilMode));
els.annotationsToggleButton?.addEventListener("click", () => setShowSavedAnnotations(!state.showSavedAnnotations));
els.heatmapToggleButton?.addEventListener("click", () => openDedicatedHeatmapPage());
els.railHeatmapBtn?.addEventListener("click", () => openDedicatedHeatmapPage());
els.outlineToggleButton?.addEventListener("click", () => setOutlineOpen(!state.outlineOpen));
els.closeOutlineButton?.addEventListener("click", () => setOutlineOpen(false));
els.jumpPageForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const raw = Number(els.jumpPageInput?.value);
  if (!Number.isFinite(raw) || raw < 1) return;
  goToPdfPage(Math.round(raw));
  if (els.jumpPageInput) els.jumpPageInput.value = "";
  setOutlineOpen(false);
});
els.dictionaryButton.addEventListener("click", () => openDictionary({ toggle: true }));
els.closeDictionaryButton.addEventListener("click", () => { els.dictionaryPanel.classList.add("is-hidden"); els.dictionaryPanel.setAttribute("aria-hidden", "true"); });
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
    || cleanWord(els.lookupCorrectionInput.value) === cleanWord(current);
});
els.lookupCorrectionInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    applyLookupCorrection();
  }
});
els.applyCorrectionButton.addEventListener("click", applyLookupCorrection);
els.rereadLookupWordButton?.addEventListener("click", manualRereadCurrentLookupWord);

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
  if ((state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) void prefetchPageWordMaps(state.currentPage);
});
els.pageOcrProviderSelect.addEventListener("change", () => {
  state.pageOcrProvider = els.pageOcrProviderSelect.value;
  storageSet("captionReader.pageOcrProvider", state.pageOcrProvider);
  resetPageWordMaps();
  els.pageOcrStatus.textContent = "";
  delete els.pageOcrStatus.dataset.kind;
  void testPageOcrProvider();
  void setupNativeOverlayUi();
  setupReviewUi();
  registerPwaServiceWorker();
  if ((state.lookupMode || state.sentenceMode) && pageOcrModeEnabled()) void prefetchPageWordMaps(state.currentPage);
});
els.testPageOcrButton.addEventListener("click", testPageOcrProvider);
els.rescanCurrentPageButton.addEventListener("click", async () => {
  if (state.preparedBook || isPublicWeb()) { showToast(state.preparedBook ? "This page is already prepared. No rescan is needed." : "Cloud page recognition is not enabled in this web release."); return; }
  state.zoomAnchorPage = null;
  syncActivePageFromViewport({ triggerPrefetch: false });
  els.rescanCurrentPageButton.disabled = true;
  state.pageWordMaps.delete(state.currentPage);
  state.pageTashkilMaps.delete(state.currentPage);
  const staleGlossaryId = makePageGlossaryId(state.currentPage, state.translationLanguage);
  state.pageBundles.delete(staleGlossaryId);
  state.pageBundleRequests.delete(staleGlossaryId);
  state.nextPagesPrefetchAttempted.delete(`${getCurrentBookKey()}:${state.currentPage}:${state.translationLanguage || "English"}`);
  void deletePageBundle(staleGlossaryId);
  try {
    await ensurePageWordMap(state.currentPage, getPageWrapper(state.currentPage), { force: true });
    if (state.tashkilMode) {
      void ensurePageTashkil(state.currentPage, getPageWrapper(state.currentPage));
    }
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
  state.pageBundles.clear();
  state.pageBundleRequests.clear();
  state.inFlightWordLookups.clear();
  state.lookupCache.clear();
  stopNextPagesPrefetch({ clearAttempted: true });
  if (state.autoPrefetchNextPages && state.pdfBackend) {
    scheduleNextPagesPrefetch(state.currentPage || 1, { delayMs: 300 });
  }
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
els.prefetchNext5Toggle?.addEventListener("change", () => {
  if (!canUseProFeatures()) { els.prefetchNext5Toggle.checked = false; state.autoPrefetchNextPages = false; showProLockedNotice(); return; }
  state.autoPrefetchNextPages = Boolean(els.prefetchNext5Toggle.checked);
  storageSet("captionReader.autoPrefetchNextPages", String(state.autoPrefetchNextPages));
  if (state.autoPrefetchNextPages) {
    if (state.pdfBackend && !state.preparedBook) {
      scheduleNextPagesPrefetch(state.currentPage || 1, { immediate: true });
      showToast(
        state.uiLang === "ar"
          ? "تم تفعيل التجهيز التلقائي للـ 5 صفحات القادمة."
          : "Auto-preloading word maps & meanings for the next 5 pages.",
        { duration: 2400 },
      );
    }
  } else {
    stopNextPagesPrefetch({ clearAttempted: false });
    showToast(
      state.uiLang === "ar"
        ? "تم إيقاف التجهيز التلقائي للصفحات القادمة."
        : "Auto-preload for next 5 pages turned off.",
      { duration: 1800 },
    );
  }
});
els.geminiApiKeyInput.addEventListener("input", () => {
  state.geminiApiKey = els.geminiApiKeyInput.value.trim();
  sessionSet("captionReader.geminiApiKey", state.geminiApiKey);
  updateGeminiOptionState();
});
els.arabicDialectSelect?.addEventListener("change", () => {
  saveDialectForCurrentBook(els.arabicDialectSelect.value || "auto");
  state.lookupCache.clear();
  state.pageBundles.clear();
  state.pageBundleRequests.clear();
  state.inFlightWordLookups.clear();
  stopNextPagesPrefetch({ clearAttempted: true });
  if (state.autoPrefetchNextPages && state.pdfBackend) {
    scheduleNextPagesPrefetch(state.currentPage || 1, { delayMs: 300 });
  }
  const label = els.arabicDialectSelect.selectedOptions?.[0]?.textContent || state.arabicDialect;
  showToast(state.uiLang === "ar" ? `تم ضبط لهجة الكتاب: ${label}` : `Book register set: ${label}`, { duration: 2400 });
});
els.geminiModelInput.addEventListener("change", () => {
  if (!canChangeAiModel()) { els.geminiModelInput.value = state.geminiModel; return; }
  state.geminiModel = normalizeAiModel(els.geminiModelInput.value.trim() || DEFAULT_GEMINI_MODEL);
  els.geminiModelInput.value = state.geminiModel;
  storageSet("captionReader.geminiModel", state.geminiModel);
  state.lookupCache.clear();
  state.pageBundles.clear();
  state.pageBundleRequests.clear();
  state.inFlightWordLookups.clear();
  stopNextPagesPrefetch({ clearAttempted: true });
  if (state.autoPrefetchNextPages && state.pdfBackend) {
    scheduleNextPagesPrefetch(state.currentPage || 1, { delayMs: 300 });
  }
  showToast(state.uiLang === "ar" ? `تم تغيير النموذج إلى ${state.geminiModel}` : `AI model set to ${state.geminiModel}`, { duration: 2200 });
});
els.toggleApiKeyButton.addEventListener("click", () => {
  const showing = els.geminiApiKeyInput.type === "text";
  els.geminiApiKeyInput.type = showing ? "password" : "text";
  const d = getUiDict();
  els.toggleApiKeyButton.textContent = showing ? (d.showBtn || "Show") : (d.hideBtn || "Hide");
});
els.testGeminiButton.addEventListener("click", testGeminiConnection);

// (Unified keyboard handler installed in v36)


els.pdfScroll.addEventListener("wheel", () => { state.zoomAnchorPage = null; }, { passive: true });
els.pdfScroll.addEventListener("touchstart", () => { state.zoomAnchorPage = null; }, { passive: true });
els.pdfScroll.addEventListener("pointerdown", () => { state.zoomAnchorPage = null; }, { passive: true });
window.addEventListener("keydown", (event) => {
  if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) {
    state.zoomAnchorPage = null;
  }
}, { passive: true });
els.pdfScroll.addEventListener("scroll", () => {
  scheduleActivePageSync();
  scheduleProgressSave();
}, { passive: true });

window.addEventListener("beforeunload", () => {
  void saveCurrentReadingProgress();
  releaseObjectUrls();
  void terminateOcrWorker();
  void closeServerPdfSession();
});
let lastLayoutWidth = window.innerWidth;
window.addEventListener("resize", () => {
  const activeEl = document.activeElement;
  const isEditingText = activeEl instanceof HTMLElement && (
    activeEl.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName)
  );
  // Ignore virtual keyboard height-only resizes on Android/iOS tablets so the keyboard never closes
  if (isEditingText || Math.abs(window.innerWidth - lastLayoutWidth) < 24) return;
  lastLayoutWidth = window.innerWidth;
  clearTimeout(window.__captionReaderResizeTimer);
  window.__captionReaderResizeTimer = setTimeout(rerenderPdfAtZoom, 220);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!els.mediaElement.paused) updateCaption();
    void saveCurrentReadingProgress();
    flushClientTelemetry({ useBeacon: true });
  }
});


/* === v16: Dark Mode, Bookmarks, Interactive Transcript, Box-to-Mutalaah AI & Fawaid === */
function syncTranscriptDockLayout() {
  const isOpen = Boolean(els.transcriptPanel && !els.transcriptPanel.classList.contains("is-hidden"));
  els.readerScreen.classList.remove("transcript-docked");
  els.readerScreen.classList.toggle("transcript-open", isOpen);
  els.transcriptButton?.classList.toggle("is-active", isOpen);
}

function closeAllSideDrawers(except = null, { keepTranscript = false } = {}) {
  for (const panel of [els.settingsPanel, els.dictionaryPanel, els.bookmarksPanel, els.transcriptPanel, els.fawaidPanel]) {
    if (!panel || panel === except) continue;
    if (keepTranscript && panel === els.transcriptPanel) continue;
    panel.classList.add("is-hidden");
  }
  syncTranscriptDockLayout();
}

const APP_THEMES = [
  {
    id: "obsidian",
    isDark: true,
    swatches: ["#09090B", "#17171C", "#818CF8"],
    names: { ar: "أوبسيديان", en: "Obsidian", ur: "اوبسیڈین" },
    desc: { ar: "داكن فاحم بلمسات نيلية", en: "Obsidian noir & indigo", ur: "گہرا سیاہ اور نیلا" },
  },
];

function getThemeDef(id) {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

function setThemeMode(mode, { announce = false } = {}) {
  const def = APP_THEMES[0];
  const valid = "obsidian";
  state.themeMode = valid;
  state.darkMode = true;
  document.body.dataset.theme = valid;
  document.body.classList.remove("dark-mode", "dim-mode", "navy-mode");
  document.body.classList.add("obsidian-mode");
  storageSet("captionReader.themeMode", valid);
  if (typeof refreshTashkilThemeColor === "function") refreshTashkilThemeColor();
  els.darkModeButton?.classList.toggle("is-active", def.isDark);
  els.darkModeButton?.setAttribute("aria-pressed", String(def.isDark));
  els.homeDarkModeButton?.setAttribute("aria-pressed", String(def.isDark));
  const settingsThemeName = document.querySelector("#settingsThemeName");
  if (settingsThemeName) {
    const lang = state.uiLang || "ar";
    settingsThemeName.textContent = def.names[lang] || def.names.ar;
  }
  if (announce) {
    const lang = state.uiLang || "ar";
    showToast(def.names[lang] || def.names.ar, { duration: 1500 });
  }
}

function cycleThemeMode() {
  openThemePickerModal();
}

function setBoxMode(enabled) {
  if (enabled && !canUseProFeatures()) { showProLockedNotice(); enabled = false; }
  state.boxMode = Boolean(enabled);
  if (state.boxMode && state.lookupMode) setLookupMode(false);
  if (state.boxMode && state.drawMode) setDrawMode(false);
  els.boxModeButton?.classList.toggle("is-active", state.boxMode);
  els.boxModeButton?.setAttribute("aria-pressed", String(state.boxMode));
  document.querySelectorAll(".pdf-page").forEach((page) => {
    page.classList.toggle("box-select-enabled", state.boxMode);
  });
  if (state.boxMode) {
    closeAllSideDrawers(null, { keepTranscript: true });
    showToast("Box mode on: drag around any passage on the PDF to explain & save to Fawaid.", { duration: 3200 });
  }
}

// --- Bookmarks ---
function loadBookmarks() {
  try {
    const parsed = JSON.parse(storageGet(BOOKMARKS_STORAGE_KEY, "[]"));
    state.bookmarks = Array.isArray(parsed) ? parsed : [];
  } catch {
    state.bookmarks = [];
  }
  renderBookmarks();
}

function persistBookmarks() {
  storageSet(BOOKMARKS_STORAGE_KEY, JSON.stringify(state.bookmarks));
  renderBookmarks();
  window.dispatchEvent(new CustomEvent("mutalaah:study-change"));
}

function renderBookmarks() {
  const docName = state.pdfFile?.name || "";
  const bookItems = state.bookmarks.filter((b) => !docName || b.documentName === docName);
  if (els.bookmarksCountBadge) {
    els.bookmarksCountBadge.textContent = bookItems.length > 99 ? "99+" : String(bookItems.length);
    els.bookmarksCountBadge.classList.toggle("is-hidden", bookItems.length === 0);
  }
  const dBm = typeof getUiDict === "function" ? getUiDict() : {};
  if (els.bookmarksSummary) {
    els.bookmarksSummary.textContent = typeof dBm.bookmarksCount === "function" ? dBm.bookmarksCount(bookItems.length) : `${bookItems.length} bookmarks`;
  }
  if (!els.bookmarksList || !els.bookmarksEmpty) return;
  els.bookmarksList.replaceChildren();
  els.bookmarksEmpty.classList.toggle("is-hidden", bookItems.length > 0);

  for (const bm of bookItems) {
    const card = document.createElement("article");
    card.className = "dictionary-card";
    const header = document.createElement("div");
    header.className = "dictionary-card-header";
    const group = document.createElement("div");
    group.className = "dictionary-word-group";
    const title = document.createElement("strong");
    title.textContent = bm.title || `Page ${bm.page}`;
    const meta = document.createElement("span");
    const parts = [`p. ${bm.page}`];
    if (Number(bm.mediaTime) > 0) parts.push(`▶ ${formatTime(bm.mediaTime, bm.mediaTime >= 3600)}`);
    meta.textContent = parts.join(" · ");
    group.append(title, meta);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "card-icon-button danger-icon";
    del.title = "Delete bookmark";
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>';
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      state.bookmarks = state.bookmarks.filter((item) => item.id !== bm.id);
      persistBookmarks();
    });
    header.append(group, del);
    card.appendChild(header);
    card.addEventListener("click", () => {
      goToPdfPage(bm.page);
      if (state.mediaFile && Number.isFinite(Number(bm.mediaTime)) && Number(bm.mediaTime) >= 0) {
        els.mediaElement.currentTime = Number(bm.mediaTime);
        updateCaption();
      }
      els.bookmarksPanel.classList.add("is-hidden");
    });
    els.bookmarksList.appendChild(card);
  }
}

// --- Interactive Flowing Y-Direction Subtitle Transcript ---
function renderTranscript() {
  if (!els.transcriptList || !els.transcriptEmpty) return;
  const query = normalizeWord(els.transcriptSearchInput?.value || "");
  const cues = state.cues || [];
  const dTr = typeof getUiDict === "function" ? getUiDict() : {};
  if (els.transcriptSummary) {
    els.transcriptSummary.textContent = typeof dTr.linesCount === "function" ? dTr.linesCount(cues.length) : `${cues.length} lines`;
  }
  els.transcriptList.replaceChildren();
  if (!cues.length) {
    els.transcriptEmpty.classList.remove("is-hidden");
    return;
  }
  els.transcriptEmpty.classList.add("is-hidden");

  const sampleText = cues.slice(0, 12).map((c) => c.text).join(" ");
  const transcriptDir = getTextDirection(sampleText, "auto");
  const flow = document.createElement("div");
  flow.className = "transcript-flow-body";
  flow.dir = transcriptDir;
  flow.lang = transcriptDir === "rtl" ? "ar" : "en";

  const fragment = document.createDocumentFragment();
  let currentParagraph = document.createElement("p");
  currentParagraph.className = "transcript-paragraph";
  let cuesInParagraph = 0;
  let prevEnd = null;

  cues.forEach((cue, index) => {
    if (query && !normalizeWord(cue.text).includes(query)) return;
    const cleanText = cue.text.replace(/\s+/g, " ").trim();
    if (!cleanText) return;

    const hasLongGap = prevEnd !== null && (cue.start - prevEnd) >= 2.6;
    if (cuesInParagraph > 0 && (hasLongGap || cuesInParagraph >= 6)) {
      fragment.appendChild(currentParagraph);
      currentParagraph = document.createElement("p");
      currentParagraph.className = "transcript-paragraph";
      cuesInParagraph = 0;
    }

    if (cuesInParagraph > 0) {
      currentParagraph.appendChild(document.createTextNode(" "));
    }

    const span = document.createElement("span");
    span.className = "transcript-span" + (index === state.activeCueIndex ? " is-active" : "");
    span.dataset.cueIndex = String(index);
    span.title = formatTime(cue.start, cue.start >= 3600);
    span.textContent = cleanText;
    span.addEventListener("click", () => {
      if (!state.mediaFile) {
        showToast("Attach a video or audio file in Settings to play.", { kind: "warning" });
        return;
      }
      els.mediaElement.currentTime = Math.max(0, cue.start + state.subtitleOffset);
      state.lastAutoPausedCueIndex = -1;
      updateCaption();
      if (els.mediaElement.paused) void els.mediaElement.play().catch(() => {});
    });

    currentParagraph.appendChild(span);
    cuesInParagraph += 1;
    prevEnd = cue.end;
  });

  if (cuesInParagraph > 0) {
    fragment.appendChild(currentParagraph);
  }

  flow.appendChild(fragment);
  els.transcriptList.appendChild(flow);
}

function syncActiveTranscriptCue(cueIndex) {
  if (!els.transcriptList || els.transcriptPanel?.classList.contains("is-hidden")) return;
  els.transcriptList.querySelectorAll(".transcript-span.is-active").forEach((el) => el.classList.remove("is-active"));
  const active = els.transcriptList.querySelector(`.transcript-span[data-cue-index="${cueIndex}"]`);
  if (active) {
    active.classList.add("is-active");
    if (!state.transcriptHovered) {
      active.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

els.transcriptList?.addEventListener("mouseenter", () => {
  state.transcriptHovered = true;
  if (els.transcriptFlowHint) {
    const d = getUiDict();
    els.transcriptFlowHint.textContent = d.trFlowPaused || "Scrolling paused while hovering · Click any phrase to jump";
    els.transcriptFlowHint.classList.add("is-paused");
  }
});

els.transcriptList?.addEventListener("mouseleave", () => {
  state.transcriptHovered = false;
  if (els.transcriptFlowHint) {
    const d = getUiDict();
    els.transcriptFlowHint.textContent = d.trFlowHint || "Hover text to pause scrolling · Click any phrase to jump";
    els.transcriptFlowHint.classList.remove("is-paused");
  }
  if (state.activeCueIndex >= 0) syncActiveTranscriptCue(state.activeCueIndex);
});

// --- Fawaid (Notes) & Bounding Box Explanation ---
function loadFawaid() {
  try {
    const parsed = JSON.parse(storageGet(FAWAID_STORAGE_KEY, "[]"));
    state.fawaid = Array.isArray(parsed) ? parsed : [];
  } catch {
    state.fawaid = [];
  }
  renderFawaid();
}

function persistFawaid() {
  storageSet(FAWAID_STORAGE_KEY, JSON.stringify(state.fawaid));
  renderFawaid();
  window.dispatchEvent(new CustomEvent("mutalaah:study-change"));
}

function renderFawaid() {
  const count = state.fawaid.length;
  if (els.fawaidCountBadge) {
    els.fawaidCountBadge.textContent = count > 99 ? "99+" : String(count);
    els.fawaidCountBadge.classList.toggle("is-hidden", count === 0);
  }
  const dFw = typeof getUiDict === "function" ? getUiDict() : {};
  if (els.fawaidSummary) {
    els.fawaidSummary.textContent = typeof dFw.notesCount === "function" ? dFw.notesCount(count) : `${count} saved notes`;
  }
  if (!els.fawaidList || !els.fawaidEmpty) return;

  const query = normalizeWord(els.fawaidSearchInput?.value || "");
  const filter = els.fawaidFilterSelect?.value || "current-book";
  const docName = state.pdfFile?.name || "";
  const filtered = state.fawaid.filter((item) => {
    const matchesBook = filter !== "current-book" || !docName || item.documentName === docName;
    const matchesQuery = !query || [item.title, item.extractedText, item.meaning, item.translation, item.personalNote]
      .some((v) => normalizeWord(v || "").includes(query));
    return matchesBook && matchesQuery;
  });

  els.fawaidList.replaceChildren();
  els.fawaidEmpty.classList.toggle("is-hidden", filtered.length > 0);

  for (const item of filtered) {
    const card = document.createElement("article");
    card.className = "dictionary-card";
    const header = document.createElement("div");
    header.className = "dictionary-card-header";
    const group = document.createElement("div");
    group.className = "dictionary-word-group";
    const title = document.createElement("strong");
    setDirectionalText(title, item.title || "Faidah");
    const meta = document.createElement("span");
    meta.textContent = [item.documentName, item.pageNumber ? `p. ${item.pageNumber}` : ""].filter(Boolean).join(" · ");
    group.append(title, meta);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "card-icon-button danger-icon";
    del.title = "Delete note";
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>';
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      state.fawaid = state.fawaid.filter((f) => f.id !== item.id);
      persistFawaid();
    });
    header.append(group, del);
    card.appendChild(header);

    if (item.extractedText) {
      const ex = document.createElement("div");
      ex.className = "fawaid-excerpt";
      setDirectionalText(ex, item.extractedText, { useReaderPreference: true });
      card.appendChild(ex);
    }
    if (item.meaning) {
      const p = document.createElement("p");
      setDirectionalText(p, item.meaning);
      card.appendChild(p);
    }
    if (item.personalNote) {
      const n = document.createElement("div");
      n.className = "dictionary-translation";
      n.textContent = `Note: ${item.personalNote}`;
      card.appendChild(n);
    }

    card.addEventListener("click", () => {
      if (item.pageNumber && (!item.documentName || item.documentName === state.pdfFile?.name)) {
        goToPdfPage(item.pageNumber);
        els.fawaidPanel.classList.add("is-hidden");
      }
    });
    els.fawaidList.appendChild(card);
  }
}

function closeBoxLookupModal() {
  els.boxLookupPanel?.classList.remove("is-open");
  window.setTimeout(() => {
    els.boxLookupBackdrop?.classList.add("is-hidden");
    els.boxLookupBackdrop?.setAttribute("aria-hidden", "true");
  }, 160);
}

async function runBoxExplanation(wrapper, pageNumber, rectPx) {
  const canvas = wrapper.querySelector("canvas");
  if (!canvas) {
    showToast("Wait for this page to finish rendering.", { kind: "warning" });
    return;
  }
  const cRect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / Math.max(1, cRect.width);
  const scaleY = canvas.height / Math.max(1, cRect.height);

  const sx = clampNumber(Math.floor((rectPx.left - cRect.left) * scaleX), 0, canvas.width - 1);
  const sy = clampNumber(Math.floor((rectPx.top - cRect.top) * scaleY), 0, canvas.height - 1);
  const sw = clampNumber(Math.ceil(rectPx.width * scaleX), 1, canvas.width - sx);
  const sh = clampNumber(Math.ceil(rectPx.height * scaleY), 1, canvas.height - sy);

  const crop = document.createElement("canvas");
  crop.width = sw;
  crop.height = sh;
  const ctx = crop.getContext("2d", { alpha: false });
  if (!ctx) return;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const imageBase64 = crop.toDataURL("image/png");

  if (state.pauseOnLookup && !els.mediaElement.paused) els.mediaElement.pause();
  state.currentBoxResult = null;
  state.currentBoxPage = pageNumber;

  els.boxModalHeading.textContent = `Page ${pageNumber} selection`;
  els.boxLookupLoading.classList.remove("is-hidden");
  els.boxLookupError.classList.add("is-hidden");
  els.boxLookupContent.classList.add("is-hidden");
  els.boxSaveFawaidButton.disabled = true;
  els.boxLookupBackdrop.classList.remove("is-hidden");
  els.boxLookupBackdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => els.boxLookupPanel.classList.add("is-open"));

  try {
    const result = await explainBoxWithGemini({
      imageBase64,
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      dialect: state.arabicDialect,
      bookTitle: getCurrentBookTitleForAi(),
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
    });
    state.currentBoxResult = result;
    els.boxModalHeading.textContent = result.title || `Page ${pageNumber} explanation`;
    setDirectionalText(els.boxExtractedText, result.extractedText || "—", { useReaderPreference: true });
    setDirectionalText(els.boxMeaningText, result.meaning || "—");
    setDirectionalText(els.boxTranslationText, result.translation || "—");
    setDirectionalText(els.boxNotesText, result.notes || "");
    els.boxNotesSection.classList.toggle("is-hidden", !result.notes);
    els.fawaidTitleInput.value = result.title || `Page ${pageNumber} note`;
    els.fawaidPersonalNoteInput.value = "";
    els.boxLookupLoading.classList.add("is-hidden");
    els.boxLookupContent.classList.remove("is-hidden");
    els.boxSaveFawaidButton.disabled = false;
  } catch (error) {
    els.boxLookupLoading.classList.add("is-hidden");
    els.boxLookupError.textContent = error instanceof Error ? publicServiceMessage(error.message) : "Could not explain the selected box.";
    els.boxLookupError.classList.remove("is-hidden");
  }
}

// Pointer drag handlers for Box mode on PDF pages
els.pdfPages.addEventListener("pointerdown", (event) => {
  if (!state.boxMode || event.button !== 0) return;
  const wrapper = event.target instanceof Element ? event.target.closest(".pdf-page") : null;
  if (!wrapper) return;
  event.preventDefault();
  const wRect = wrapper.getBoundingClientRect();
  const startX = event.clientX - wRect.left;
  const startY = event.clientY - wRect.top;
  const rectEl = document.createElement("div");
  rectEl.className = "box-select-rect";
  rectEl.style.left = `${startX}px`;
  rectEl.style.top = `${startY}px`;
  rectEl.style.width = "0px";
  rectEl.style.height = "0px";
  wrapper.appendChild(rectEl);
  state.boxDrag = { wrapper, wRect, startX, startY, curX: startX, curY: startY, rectEl };
});

window.addEventListener("pointermove", (event) => {
  if (!state.boxDrag) return;
  const { wRect, startX, startY, rectEl } = state.boxDrag;
  const curX = clampNumber(event.clientX - wRect.left, 0, wRect.width);
  const curY = clampNumber(event.clientY - wRect.top, 0, wRect.height);
  state.boxDrag.curX = curX;
  state.boxDrag.curY = curY;
  const left = Math.min(startX, curX);
  const top = Math.min(startY, curY);
  const width = Math.abs(curX - startX);
  const height = Math.abs(curY - startY);
  rectEl.style.left = `${left}px`;
  rectEl.style.top = `${top}px`;
  rectEl.style.width = `${width}px`;
  rectEl.style.height = `${height}px`;
});

window.addEventListener("pointerup", () => {
  if (!state.boxDrag) return;
  const { wrapper, wRect, startX, startY, curX, curY, rectEl } = state.boxDrag;
  state.boxDrag = null;
  rectEl.remove();
  const width = Math.abs(curX - startX);
  const height = Math.abs(curY - startY);
  if (width < 18 || height < 14) return;
  const pageNumber = Number(wrapper.dataset.pageNumber) || state.currentPage || 1;
  void runBoxExplanation(wrapper, pageNumber, {
    left: wRect.left + Math.min(startX, curX),
    top: wRect.top + Math.min(startY, curY),
    width,
    height,
  });
});

// Wire v16 buttons & events
els.darkModeButton?.addEventListener("click", cycleThemeMode);
els.homeDarkModeButton?.addEventListener("click", cycleThemeMode);
els.boxModeButton?.addEventListener("click", () => setBoxMode(!state.boxMode));

els.bookmarksButton?.addEventListener("click", () => {
  closeAllSideDrawers(els.bookmarksPanel, { keepTranscript: false });
  els.bookmarksPanel.classList.toggle("is-hidden");
  if (!els.bookmarksPanel.classList.contains("is-hidden")) renderBookmarks();
});
els.closeBookmarksButton?.addEventListener("click", () => els.bookmarksPanel.classList.add("is-hidden"));
els.addBookmarkForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const title = (els.bookmarkTitleInput?.value || "").trim() || `Page ${state.currentPage}`;
  const mediaTime = state.mediaFile && Number.isFinite(els.mediaElement.currentTime)
    ? els.mediaElement.currentTime
    : 0;
  state.bookmarks.unshift({
    id: `bm-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    documentName: state.pdfFile?.name || "",
    title,
    page: state.currentPage || 1,
    mediaTime,
    createdAt: new Date().toISOString(),
  });
  if (els.bookmarkTitleInput) els.bookmarkTitleInput.value = "";
  persistBookmarks();
  showToast(`Saved bookmark “${title}”.`, { kind: "success" });
});

els.transcriptButton?.addEventListener("click", () => {
  closeAllSideDrawers(els.transcriptPanel);
  els.transcriptPanel.classList.toggle("is-hidden");
  syncTranscriptDockLayout();
  if (!els.transcriptPanel.classList.contains("is-hidden")) {
    renderTranscript();
    syncActiveTranscriptCue(state.activeCueIndex);
  }
});
els.closeTranscriptButton?.addEventListener("click", () => {
  els.transcriptPanel.classList.add("is-hidden");
  syncTranscriptDockLayout();
});
document.querySelector("#toggleTranscriptExpandBtn")?.addEventListener("click", (event) => {
  const expanded = els.transcriptPanel.classList.toggle("is-expanded");
  event.currentTarget.classList.toggle("is-active", expanded);
  event.currentTarget.setAttribute("aria-pressed", String(expanded));
  if (expanded) {
    document.querySelector("#transcriptSearchRow")?.classList.remove("is-hidden");
    document.querySelector("#toggleTranscriptSearchBtn")?.classList.add("is-active");
  }
  requestAnimationFrame(() => syncActiveTranscriptCue(state.activeCueIndex));
});
document.querySelector("#toggleTranscriptSearchBtn")?.addEventListener("click", (event) => {
  const row = document.querySelector("#transcriptSearchRow");
  if (!row) return;
  const showing = !row.classList.toggle("is-hidden");
  event.currentTarget.classList.toggle("is-active", showing);
  if (showing) {
    els.transcriptPanel.classList.add("is-expanded");
    document.querySelector("#toggleTranscriptExpandBtn")?.classList.add("is-active");
    document.querySelector("#toggleTranscriptExpandBtn")?.setAttribute("aria-pressed", "true");
    window.setTimeout(() => els.transcriptSearchInput?.focus(), 40);
  } else if (els.transcriptSearchInput) {
    els.transcriptSearchInput.value = "";
    renderTranscript();
  }
});
els.transcriptSearchInput?.addEventListener("input", renderTranscript);

els.fawaidButton?.addEventListener("click", () => {
  closeAllSideDrawers(els.fawaidPanel, { keepTranscript: false });
  els.fawaidPanel.classList.toggle("is-hidden");
  if (!els.fawaidPanel.classList.contains("is-hidden")) renderFawaid();
});
els.closeFawaidButton?.addEventListener("click", () => els.fawaidPanel.classList.add("is-hidden"));
els.fawaidSearchInput?.addEventListener("input", renderFawaid);
els.fawaidFilterSelect?.addEventListener("change", renderFawaid);
els.closeBoxLookupButton?.addEventListener("click", closeBoxLookupModal);
els.boxLookupBackdrop?.addEventListener("click", (event) => {
  if (event.target === els.boxLookupBackdrop) closeBoxLookupModal();
});
els.boxSaveFawaidButton?.addEventListener("click", () => {
  if (!state.currentBoxResult) return;
  const note = {
    id: `fawaid-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title: (els.fawaidTitleInput?.value || "").trim() || state.currentBoxResult.title || `Page ${state.currentBoxPage}`,
    extractedText: state.currentBoxResult.extractedText || "",
    translation: state.currentBoxResult.translation || "",
    meaning: state.currentBoxResult.meaning || "",
    notes: state.currentBoxResult.notes || "",
    personalNote: (els.fawaidPersonalNoteInput?.value || "").trim(),
    documentName: state.pdfFile?.name || "",
    pageNumber: state.currentBoxPage || state.currentPage || 1,
    savedAt: new Date().toISOString(),
  };
  state.fawaid.unshift(note);
  persistFawaid();
  closeBoxLookupModal();
  showToast(`Saved “${note.title}” to Fawaid.`, { kind: "success" });
});
els.exportFawaidJsonButton?.addEventListener("click", () => {
  downloadBlob("mutalaah-fawaid.json", "application/json;charset=utf-8", JSON.stringify(state.fawaid, null, 2));
});
els.exportFawaidMdButton?.addEventListener("click", exportObsidianMarkdown);
els.clearFawaidButton?.addEventListener("click", () => {
  if (!state.fawaid.length) return;
  if (window.confirm("Delete all saved Fawaid notes?")) {
    state.fawaid = [];
    persistFawaid();
    showToast("Fawaid cleared.");
  }
});

els.holdSubtitleToggle?.addEventListener("change", () => {
  state.holdSubtitle = els.holdSubtitleToggle.checked;
  storageSet("captionReader.holdSubtitle", String(state.holdSubtitle));
});
els.autoPauseCueToggle?.addEventListener("change", () => {
  state.autoPauseCue = els.autoPauseCueToggle.checked;
  storageSet("captionReader.autoPauseCue", String(state.autoPauseCue));
  state.lastAutoPausedCueIndex = -1;
});

// (Unified keyboard handler installed in v36)


// (All app initialization consolidated in bootstrapMutalaahApp() at end of file)


/* === v22: Draw/Highlight, Blank Notebook Pages, Two-Page Spread, Obsidian Export, Full Backup, A-B Loop === */
function getCurrentBookKey() {
  return state.currentBookId || state.pdfFile?.name || "default-book";
}

function getPageAvailableWidth() {
  const scrollEl = els.pdfScroll;
  let innerWidth = window.innerWidth - 28;
  if (scrollEl && scrollEl.clientWidth > 0) {
    const cs = window.getComputedStyle(scrollEl);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    innerWidth = Math.max(260, scrollEl.clientWidth - padX);
  }
  if (state.viewMode === "spread" || state.spreadMode) {
    const gap = innerWidth >= 720 ? 14 : 8;
    return Math.max(180, Math.min(680, Math.floor((innerWidth - gap) / 2)));
  }
  if (state.viewMode === "flow-horizontal") {
    const availH = Math.max(420, (scrollEl?.clientHeight || window.innerHeight) - 130);
    return Math.max(320, Math.min(820, Math.round(availH * 0.72)));
  }
  return Math.max(280, Math.min(920, innerWidth));
}

// --- 1. Highlight & Draw on PDF (and Blank Pages) ---
function loadDrawings() {
  try {
    const parsed = JSON.parse(storageGet(DRAWINGS_STORAGE_KEY, "{}"));
    state.drawings = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    state.drawings = {};
  }
}

function persistDrawings() {
  storageSet(DRAWINGS_STORAGE_KEY, JSON.stringify(state.drawings));
}

function getPageStrokes(pageId) {
  const bookKey = getCurrentBookKey();
  return state.drawings?.[bookKey]?.[pageId] || [];
}

function setPageStrokes(pageId, strokes) {
  const bookKey = getCurrentBookKey();
  if (!state.drawings[bookKey]) state.drawings[bookKey] = {};
  if (strokes.length) state.drawings[bookKey][pageId] = strokes;
  else delete state.drawings[bookKey][pageId];
  persistDrawings();
}

function buildSvgPathD(points) {
  if (!points || !points.length) return "";
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.5).toFixed(1)} ${(y + 0.5).toFixed(1)}`;
  }
  if (points.length === 2) {
    return `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)} L ${points[1][0].toFixed(1)} ${points[1][1].toFixed(1)}`;
  }
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    d += ` Q ${x1.toFixed(1)} ${y1.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
  return d;
}

// Traditional Arabic Qalam (38-degree angled chisel nib) SVG ribbon builder
function buildQalamRibbonD(points, nibWidth = 10, angleDeg = 38) {
  if (!points || !points.length) return "";
  const angle = -Number(angleDeg || 38) * (Math.PI / 180);
  const half = Math.max(2, Number(nibWidth || 10)) * 0.65;
  const dx = Math.cos(angle) * half;
  const dy = Math.sin(angle) * half;

  if (points.length === 1) {
    const [x, y] = points[0];
    const d2x = -dy * 0.45;
    const d2y = dx * 0.45;
    return `M ${(x - dx - d2x).toFixed(1)} ${(y - dy - d2y).toFixed(1)} L ${(x + dx - d2x).toFixed(1)} ${(y + dy - d2y).toFixed(1)} L ${(x + dx + d2x).toFixed(1)} ${(y + dy + d2y).toFixed(1)} L ${(x - dx + d2x).toFixed(1)} ${(y - dy + d2y).toFixed(1)} Z`;
  }

  const leftPts = [];
  const rightPts = [];
  for (const [x, y] of points) {
    leftPts.push([x - dx, y - dy]);
    rightPts.push([x + dx, y + dy]);
  }
  let d = `M ${leftPts[0][0].toFixed(1)} ${leftPts[0][1].toFixed(1)}`;
  for (let i = 1; i < leftPts.length; i += 1) {
    d += ` L ${leftPts[i][0].toFixed(1)} ${leftPts[i][1].toFixed(1)}`;
  }
  for (let i = rightPts.length - 1; i >= 0; i -= 1) {
    d += ` L ${rightPts[i][0].toFixed(1)} ${rightPts[i][1].toFixed(1)}`;
  }
  return `${d} Z`;
}

const SHAPE_TOOLS = new Set(["line", "arrow", "rect", "ellipse", "triangle", "diamond", "star"]);

const DRAW_SIZE_PRESETS = {
  highlight: { sm: 10, md: 18, lg: 28, xl: 42 },
  pen: { sm: 1.5, md: 2.8, lg: 5.0, xl: 8.5 },
  qalam: { sm: 5.5, md: 9.5, lg: 15, xl: 23 },
  eraser: { sm: 14, md: 26, lg: 44, xl: 72 },
  shape: { sm: 1.6, md: 2.8, lg: 4.8, xl: 7.5 },
};

function getToolSizeCategory(tool = state.drawTool) {
  if (tool === "highlight") return "highlight";
  if (tool === "qalam") return "qalam";
  if (tool === "eraser") return "eraser";
  if (SHAPE_TOOLS.has(tool)) return "shape";
  return "pen";
}

function getActiveToolSizeValue(tool = state.drawTool) {
  const cat = getToolSizeCategory(tool);
  const preset = state.drawSizes?.[cat] || "md";
  return DRAW_SIZE_PRESETS[cat]?.[preset] ?? DRAW_SIZE_PRESETS[cat].md;
}

function loadDrawSizes() {
  try {
    const parsed = JSON.parse(storageGet(DRAW_SIZES_STORAGE_KEY, "{}"));
    if (parsed && typeof parsed === "object") {
      state.drawSizes = {
        highlight: parsed.highlight || "md",
        pen: parsed.pen || "md",
        eraser: parsed.eraser || "md",
        shape: parsed.shape || "md",
      };
    }
  } catch {
    state.drawSizes = { highlight: "md", pen: "md", eraser: "md", shape: "md" };
  }
}

function persistDrawSizes() {
  storageSet(DRAW_SIZES_STORAGE_KEY, JSON.stringify(state.drawSizes));
}

function updateShapeElementGeometry(el, item) {
  const x1 = Number(item.x1 || 0);
  const y1 = Number(item.y1 || 0);
  const x2 = Number(item.x2 || 0);
  const y2 = Number(item.y2 || 0);

  if (item.tool === "line") {
    el.setAttribute("x1", x1.toFixed(1));
    el.setAttribute("y1", y1.toFixed(1));
    el.setAttribute("x2", x2.toFixed(1));
    el.setAttribute("y2", y2.toFixed(1));
  } else if (item.tool === "arrow") {
    const line = el.querySelector("line");
    const head = el.querySelector("polygon");
    if (line) {
      line.setAttribute("x1", x1.toFixed(1));
      line.setAttribute("y1", y1.toFixed(1));
      line.setAttribute("x2", x2.toFixed(1));
      line.setAttribute("y2", y2.toFixed(1));
    }
    if (head) {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const baseLen = 14 + Number(item.width || 2.8) * 1.8;
      const len = Math.min(baseLen + 10, Math.max(10, Math.hypot(x2 - x1, y2 - y1) * 0.28));
      const a1 = angle - Math.PI / 6.5;
      const a2 = angle + Math.PI / 6.5;
      const p1x = x2 - len * Math.cos(a1);
      const p1y = y2 - len * Math.sin(a1);
      const p2x = x2 - len * Math.cos(a2);
      const p2y = y2 - len * Math.sin(a2);
      head.setAttribute("points", `${x2.toFixed(1)},${y2.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`);
    }
  } else if (item.tool === "rect") {
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    el.setAttribute("x", x.toFixed(1));
    el.setAttribute("y", y.toFixed(1));
    el.setAttribute("width", w.toFixed(1));
    el.setAttribute("height", h.toFixed(1));
  } else if (item.tool === "ellipse") {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    el.setAttribute("cx", cx.toFixed(1));
    el.setAttribute("cy", cy.toFixed(1));
    el.setAttribute("rx", rx.toFixed(1));
    el.setAttribute("ry", ry.toFixed(1));
  } else if (item.tool === "triangle") {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    const midX = (minX + maxX) / 2;
    el.setAttribute("points", `${midX.toFixed(1)},${minY.toFixed(1)} ${maxX.toFixed(1)},${maxY.toFixed(1)} ${minX.toFixed(1)},${maxY.toFixed(1)}`);
  } else if (item.tool === "diamond") {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    el.setAttribute("points", `${midX.toFixed(1)},${minY.toFixed(1)} ${maxX.toFixed(1)},${midY.toFixed(1)} ${midX.toFixed(1)},${maxY.toFixed(1)} ${minX.toFixed(1)},${midY.toFixed(1)}`);
  } else if (item.tool === "star") {
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
    const pts = [];
    for (let i = 0; i < 10; i += 1) {
      const rScale = i % 2 === 0 ? 1 : 0.42;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push(`${(cx + Math.cos(a) * rx * rScale).toFixed(1)},${(cy + Math.sin(a) * ry * rScale).toFixed(1)}`);
    }
    el.setAttribute("points", pts.join(" "));
  }
}

function createDrawElement(item) {
  const ns = "http://www.w3.org/2000/svg";
  const color = item.color || "#facc15";

  if (item.tool === "line") {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", String(item.width || 2.8));
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("stroke-opacity", "0.92");
    if (item.dashed) line.setAttribute("stroke-dasharray", "8 6");
    line.setAttribute("vector-effect", "non-scaling-stroke");
    updateShapeElementGeometry(line, item);
    return line;
  }

  if (item.tool === "arrow") {
    const group = document.createElementNS(ns, "g");
    const line = document.createElementNS(ns, "line");
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", String(item.width || 2.8));
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("stroke-opacity", "0.92");
    line.setAttribute("vector-effect", "non-scaling-stroke");
    const head = document.createElementNS(ns, "polygon");
    head.setAttribute("fill", color);
    head.setAttribute("fill-opacity", "0.92");
    group.append(line, head);
    updateShapeElementGeometry(group, item);
    return group;
  }

  if (item.tool === "rect") {
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("rx", "4");
    rect.setAttribute("fill", color);
    rect.setAttribute("fill-opacity", item.filled ? "0.35" : "0.06");
    rect.setAttribute("stroke", color);
    rect.setAttribute("stroke-width", String(item.width || 2.6));
    rect.setAttribute("stroke-opacity", "0.92");
    if (item.dashed) rect.setAttribute("stroke-dasharray", "8 6");
    rect.setAttribute("vector-effect", "non-scaling-stroke");
    updateShapeElementGeometry(rect, item);
    return rect;
  }

  if (item.tool === "ellipse") {
    const el = document.createElementNS(ns, "ellipse");
    el.setAttribute("fill", color);
    el.setAttribute("fill-opacity", item.filled ? "0.35" : "0.06");
    el.setAttribute("stroke", color);
    el.setAttribute("stroke-width", String(item.width || 2.6));
    el.setAttribute("stroke-opacity", "0.92");
    if (item.dashed) el.setAttribute("stroke-dasharray", "8 6");
    el.setAttribute("vector-effect", "non-scaling-stroke");
    updateShapeElementGeometry(el, item);
    return el;
  }

  if (["triangle", "diamond", "star"].includes(item.tool)) {
    const poly = document.createElementNS(ns, "polygon");
    poly.setAttribute("fill", color);
    poly.setAttribute("fill-opacity", item.filled ? "0.35" : "0.06");
    poly.setAttribute("stroke", color);
    poly.setAttribute("stroke-width", String(item.width || 2.6));
    poly.setAttribute("stroke-linejoin", "round");
    poly.setAttribute("stroke-opacity", "0.92");
    if (item.dashed) poly.setAttribute("stroke-dasharray", "8 6");
    poly.setAttribute("vector-effect", "non-scaling-stroke");
    updateShapeElementGeometry(poly, item);
    return poly;
  }

  if (item.tool === "qalam") {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", buildQalamRibbonD(item.points, item.width || 9.5, item.nibAngle || 38));
    path.setAttribute("fill", color);
    path.setAttribute("fill-opacity", "0.94");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "0.5");
    path.setAttribute("stroke-linejoin", "round");
    return path;
  }

  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", buildSvgPathD(item.points));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", color);
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("vector-effect", "non-scaling-stroke");
  if (item.tool === "highlight") {
    path.setAttribute("stroke-width", String(item.width || 18));
    path.setAttribute("stroke-opacity", "0.36");
  } else {
    path.setAttribute("stroke-width", String(item.width || 2.8));
    path.setAttribute("stroke-opacity", "0.92");
  }
  return path;
}

function renderDrawLayerForPage(pageId, container) {
  if (!container) return;
  let svg = container.querySelector(":scope > .draw-layer");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("draw-layer");
    svg.dataset.drawPageId = pageId;
    svg.setAttribute("viewBox", "0 0 1000 1000");
    svg.setAttribute("preserveAspectRatio", "none");
    container.appendChild(svg);
  }
  svg.replaceChildren();
  const strokes = getPageStrokes(pageId);
  for (const stroke of strokes) {
    svg.appendChild(createDrawElement(stroke));
  }
  container.classList.toggle("draw-enabled", state.drawMode);
  container.dataset.drawTool = state.drawTool;
}

function syncDrawModeUi() {
  els.drawModeButton?.classList.toggle("is-active", state.drawMode);
  els.drawModeButton?.setAttribute("aria-pressed", String(state.drawMode));
  els.drawToolbar?.classList.toggle("is-hidden", !state.drawMode);
  els.readerScreen.classList.toggle("draw-docked", state.drawMode);
  syncDrawSections();
  syncDrawDockLayout();
  els.drawStraightToggle?.classList.toggle("is-active", state.drawStraight);
  els.drawStraightToggle?.setAttribute("aria-pressed", String(state.drawStraight));
  els.drawFillToggle?.classList.toggle("is-active", state.drawFillShapes);
  els.drawFillToggle?.setAttribute("aria-pressed", String(state.drawFillShapes));
  els.drawDashedToggle?.classList.toggle("is-active", state.drawDashedShapes);
  els.drawDashedToggle?.setAttribute("aria-pressed", String(state.drawDashedShapes));
  document.querySelectorAll(".pdf-page").forEach((page) => {
    page.classList.toggle("draw-enabled", state.drawMode);
    page.dataset.drawTool = state.drawTool;
  });
  els.drawToolbar?.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tool === state.drawTool);
  });
  els.drawToolbar?.querySelectorAll("[data-color]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.color === state.drawColor);
  });
  els.drawNavGroup?.querySelectorAll("[data-draw-nav]").forEach((btn) => {
    const isInteract = btn.dataset.drawNav === "interact";
    btn.classList.toggle("is-active", isInteract === state.drawInteractMode);
  });
  els.readerScreen.classList.toggle("draw-interact-locked", state.drawMode && state.drawInteractMode);
  els.readerScreen.classList.toggle("draw-scroll-mode", state.drawMode && !state.drawInteractMode);
  const cat = getToolSizeCategory(state.drawTool);
  const activePreset = state.drawSizes?.[cat] || "md";
  els.drawSizeGroup?.querySelectorAll("[data-size-preset]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.sizePreset === activePreset);
  });
  if (state.drawTool !== "eraser") {
    document.querySelectorAll(".eraser-cursor-ring").forEach((el) => el.remove());
  }
}

function setDrawMode(enabled) {
  state.drawMode = Boolean(enabled);
  if (state.drawMode) {
    if (state.lookupMode) setLookupMode(false);
    if (state.boxMode) setBoxMode(false);
    if (state.sentenceMode) setSentenceMode(false);
    closeAllSideDrawers(null, { keepTranscript: true });
  } else {
    document.querySelectorAll(".eraser-cursor-ring").forEach((el) => el.remove());
  }
  syncDrawModeUi();
  requestAnimationFrame(() => syncDrawDockLayout());
}

function pointToSegmentDistance(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = clampNumber(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function isDrawItemHit(item, nx, ny, hitRadius = 26) {
  if (SHAPE_TOOLS.has(item.tool)) {
    const { x1 = 0, y1 = 0, x2 = 0, y2 = 0 } = item;
    if (item.tool === "line" || item.tool === "arrow") {
      return pointToSegmentDistance(nx, ny, x1, y1, x2, y2) <= hitRadius;
    }
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    if (item.tool === "rect") {
      return (
        pointToSegmentDistance(nx, ny, minX, minY, maxX, minY) <= hitRadius
        || pointToSegmentDistance(nx, ny, maxX, minY, maxX, maxY) <= hitRadius
        || pointToSegmentDistance(nx, ny, maxX, maxY, minX, maxY) <= hitRadius
        || pointToSegmentDistance(nx, ny, minX, maxY, minX, minY) <= hitRadius
      );
    }
    if (["triangle", "diamond", "star"].includes(item.tool)) {
      return nx >= minX - hitRadius && nx <= maxX + hitRadius && ny >= minY - hitRadius && ny <= maxY + hitRadius;
    }
    if (item.tool === "ellipse") {
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const rx = Math.max(1, (maxX - minX) / 2);
      const ry = Math.max(1, (maxY - minY) / 2);
      const norm = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
      return Math.abs(norm - 1) * Math.min(rx, ry) <= hitRadius;
    }
  }
  const pts = item.points || [];
  if (pts.length === 2) {
    return pointToSegmentDistance(nx, ny, pts[0][0], pts[0][1], pts[1][0], pts[1][1]) <= hitRadius;
  }
  return pts.some(([px, py]) => Math.hypot(px - nx, py - ny) <= hitRadius);
}

function eraseStrokesNearPoint(pageId, svg, nx, ny) {
  const strokes = getPageStrokes(pageId);
  if (!strokes.length) return;
  const hitRadius = getActiveToolSizeValue("eraser");
  const remaining = strokes.filter((item) => !isDrawItemHit(item, nx, ny, hitRadius));
  if (remaining.length !== strokes.length) {
    setPageStrokes(pageId, remaining);
    const container = svg.parentElement;
    if (container) renderDrawLayerForPage(pageId, container);
  }
}

function updateEraserCursorRing(svg, nx, ny) {
  if (!svg) return;
  let ring = svg.querySelector(":scope > .eraser-cursor-ring");
  if (!ring) {
    ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    ring.classList.add("eraser-cursor-ring");
    svg.appendChild(ring);
  }
  const r = getActiveToolSizeValue("eraser");
  ring.setAttribute("cx", nx.toFixed(1));
  ring.setAttribute("cy", ny.toFixed(1));
  ring.setAttribute("r", String(r));
}

function snapStraightPoint(startX, startY, curX, curY) {
  const dx = curX - startX;
  const dy = curY - startY;
  if (Math.abs(dy) < 22) return [curX, startY];
  if (Math.abs(dx) < 22) return [startX, curY];
  return [curX, curY];
}

function snap45Point(startX, startY, curX, curY) {
  const dx = curX - startX;
  const dy = curY - startY;
  const dist = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [
    clampNumber(startX + dist * Math.cos(angle), 0, 1000),
    clampNumber(startY + dist * Math.sin(angle), 0, 1000),
  ];
}

function pointInSvgPolygon(px, py, polygonPts) {
  let inside = false;
  for (let i = 0, j = polygonPts.length - 1; i < polygonPts.length; j = i, i += 1) {
    const [xi, yi] = polygonPts[i];
    const [xj, yj] = polygonPts[j];
    const intersect = ((yi > py) !== (yj > py))
      && (px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

els.pdfPages.addEventListener("pointermove", (event) => {
  if (!state.drawMode || state.drawTool !== "eraser") return;
  const svg = event.target instanceof Element ? event.target.closest(".draw-layer") : null;
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  const nx = clampNumber(((event.clientX - rect.left) / Math.max(1, rect.width)) * 1000, 0, 1000);
  const ny = clampNumber(((event.clientY - rect.top) / Math.max(1, rect.height)) * 1000, 0, 1000);
  updateEraserCursorRing(svg, nx, ny);
});

els.pdfPages.addEventListener("pointerleave", () => {
  document.querySelectorAll(".eraser-cursor-ring").forEach((el) => el.remove());
});

let drawMultiTouchActive = false;
let drawTwoFingerLast = null;

function cancelActiveDrawStroke() {
  const active = state.activeDrawStroke;
  if (!active) return;
  state.activeDrawStroke = null;
  if (active.pathEl) active.pathEl.remove();
  if (active.shapeEl) active.shapeEl.remove();
  if (active.polyEl) active.polyEl.remove();
}

// Smooth 2-finger touch scrolling on mobile/tablet even while in Draw (Interact) mode
els.pdfScroll?.addEventListener("touchstart", (event) => {
  if (!state.drawMode || !state.drawInteractMode) return;
  if (event.touches.length >= 2) {
    drawMultiTouchActive = true;
    cancelActiveDrawStroke();
    const t0 = event.touches[0];
    const t1 = event.touches[1];
    drawTwoFingerLast = {
      x: (t0.clientX + t1.clientX) / 2,
      y: (t0.clientY + t1.clientY) / 2,
    };
  }
}, { passive: true });

els.pdfScroll?.addEventListener("touchmove", (event) => {
  if (!state.drawMode || !state.drawInteractMode) return;
  if (event.touches.length >= 2) {
    drawMultiTouchActive = true;
    cancelActiveDrawStroke();
    const t0 = event.touches[0];
    const t1 = event.touches[1];
    const cx = (t0.clientX + t1.clientX) / 2;
    const cy = (t0.clientY + t1.clientY) / 2;
    if (drawTwoFingerLast) {
      const dx = cx - drawTwoFingerLast.x;
      const dy = cy - drawTwoFingerLast.y;
      els.pdfScroll.scrollLeft -= dx;
      els.pdfScroll.scrollTop -= dy;
    }
    drawTwoFingerLast = { x: cx, y: cy };
    event.preventDefault();
  }
}, { passive: false });

const resetDrawTwoFinger = (event) => {
  if (!event.touches || event.touches.length < 2) {
    drawTwoFingerLast = null;
  }
  if (!event.touches || event.touches.length === 0) {
    drawMultiTouchActive = false;
  }
};
els.pdfScroll?.addEventListener("touchend", resetDrawTwoFinger, { passive: true });
els.pdfScroll?.addEventListener("touchcancel", resetDrawTwoFinger, { passive: true });

// Mouse click-drag panning in Draw Scroll mode (touch uses native 60fps scrolling)
let drawMousePan = null;
els.pdfScroll?.addEventListener("pointerdown", (event) => {
  if (!state.drawMode || state.drawInteractMode) return;
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest("button, input, textarea, select, .pdf-text-note.is-editing")) return;
  drawMousePan = {
    x: event.clientX,
    y: event.clientY,
    scrollLeft: els.pdfScroll.scrollLeft,
    scrollTop: els.pdfScroll.scrollTop,
  };
  els.pdfScroll.classList.add("is-panning");
});
window.addEventListener("pointermove", (event) => {
  if (!drawMousePan) return;
  els.pdfScroll.scrollLeft = drawMousePan.scrollLeft - (event.clientX - drawMousePan.x);
  els.pdfScroll.scrollTop = drawMousePan.scrollTop - (event.clientY - drawMousePan.y);
});
const stopDrawMousePan = () => {
  if (!drawMousePan) return;
  drawMousePan = null;
  els.pdfScroll?.classList.remove("is-panning");
};
window.addEventListener("pointerup", stopDrawMousePan);
window.addEventListener("pointercancel", stopDrawMousePan);

els.pdfPages.addEventListener("pointerdown", (event) => {
  if (!state.drawMode || !state.drawInteractMode || drawMultiTouchActive || !event.isPrimary || event.button !== 0) return;
  const svg = event.target instanceof Element ? event.target.closest(".draw-layer") : null;
  if (!svg) return;
  if (state.drawTool !== "text") event.preventDefault();
  const pageId = svg.dataset.drawPageId;
  state.lastDrawnPageId = pageId;
  const rect = svg.getBoundingClientRect();
  const nx = clampNumber(((event.clientX - rect.left) / Math.max(1, rect.width)) * 1000, 0, 1000);
  const ny = clampNumber(((event.clientY - rect.top) / Math.max(1, rect.height)) * 1000, 0, 1000);

  if (state.drawTool === "eraser") {
    state.activeDrawStroke = { mode: "eraser", pageId, svg, rect };
    eraseStrokesNearPoint(pageId, svg, nx, ny);
    updateEraserCursorRing(svg, nx, ny);
    return;
  }

  if (state.drawTool === "lasso") {
    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.classList.add("lasso-polygon");
    poly.setAttribute("points", `${nx.toFixed(1)},${ny.toFixed(1)}`);
    svg.appendChild(poly);
    state.activeDrawStroke = { mode: "lasso", pageId, svg, rect, points: [[nx, ny]], polyEl: poly };
    return;
  }

  if (state.drawTool === "text") {
    // Stop bubbling so the document outside-click listener doesn't immediately close & delete the new box
    event.stopPropagation();
    finishEditingTextNotes();
    const pageW = Math.max(200, rect.width || 340);
    const minEditPx = Math.min(236, Math.max(180, pageW - 16));
    const responsiveW = clampNumber(Math.ceil((minEditPx / pageW) * 100), 34, 94);
    const safeX = clampNumber(nx / 10, 2, Math.max(2, 98 - responsiveW));
    const safeY = clampNumber(ny / 10, 2, 84);
    const noteColor = state.drawColor || "#1c1826";
    const note = {
      id: `tn-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      x: safeX,
      y: safeY,
      w: responsiveW,
      fontFamily: state.drawFontFamily,
      fontSize: state.drawFontSize,
      fontWeight: state.drawFontWeight,
      color: noteColor,
      text: "",
    };
    state.editingTextNoteId = note.id;
    setPageTextNotes(pageId, [...getPageTextNotes(pageId), note]);
    const container = svg.parentElement;
    if (container) {
      renderTextNotesForPage(pageId, container);
      const editable = container.querySelector(`.pdf-text-note[data-note-id="${note.id}"] .pdf-text-note-content`);
      if (editable) {
        editable.focus();
        window.setTimeout(() => {
          if (state.editingTextNoteId === note.id && document.contains(editable)) {
            editable.focus();
          }
        }, 40);
      }
    }
    return;
  }

  if (SHAPE_TOOLS.has(state.drawTool)) {
    const shape = {
      id: `sh-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      tool: state.drawTool,
      color: state.drawColor,
      width: getActiveToolSizeValue(state.drawTool),
      filled: state.drawFillShapes,
      dashed: state.drawDashedShapes,
      x1: nx,
      y1: ny,
      x2: nx,
      y2: ny,
    };
    const shapeEl = createDrawElement(shape);
    svg.appendChild(shapeEl);
    state.activeDrawStroke = { mode: "shape", pageId, svg, rect, shape, shapeEl };
    return;
  }

  const straightMode = state.drawStraight || event.shiftKey;
  const stroke = {
    id: `st-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    tool: state.drawTool,
    color: state.drawColor,
    width: getActiveToolSizeValue(state.drawTool),
    nibAngle: state.drawTool === "qalam" ? state.qalamAngle : undefined,
    points: [[nx, ny]],
  };
  const pathEl = createDrawElement(stroke);
  svg.appendChild(pathEl);
  state.activeDrawStroke = { mode: "draw", straightMode, startX: nx, startY: ny, pageId, svg, rect, stroke, pathEl };
});

window.addEventListener("pointermove", (event) => {
  if (!state.activeDrawStroke) return;
  const active = state.activeDrawStroke;
  let nx = clampNumber(((event.clientX - active.rect.left) / Math.max(1, active.rect.width)) * 1000, 0, 1000);
  let ny = clampNumber(((event.clientY - active.rect.top) / Math.max(1, active.rect.height)) * 1000, 0, 1000);

  if (active.mode === "eraser") {
    eraseStrokesNearPoint(active.pageId, active.svg, nx, ny);
    updateEraserCursorRing(active.svg, nx, ny);
    return;
  }

  if (active.mode === "lasso") {
    const pts = active.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(nx - last[0], ny - last[1]) >= 4) {
      pts.push([nx, ny]);
      active.polyEl.setAttribute("points", pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
    }
    return;
  }

  if (active.mode === "shape") {
    const { shape, shapeEl } = active;
    if (event.shiftKey) {
      if (shape.tool === "line" || shape.tool === "arrow") {
        [nx, ny] = snap45Point(shape.x1, shape.y1, nx, ny);
      } else {
        const dx = nx - shape.x1;
        const dy = ny - shape.y1;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        nx = clampNumber(shape.x1 + Math.sign(dx || 1) * side, 0, 1000);
        ny = clampNumber(shape.y1 + Math.sign(dy || 1) * side, 0, 1000);
      }
    }
    shape.x2 = nx;
    shape.y2 = ny;
    updateShapeElementGeometry(shapeEl, shape);
    return;
  }

  if (active.straightMode || event.shiftKey) {
    const [sx, sy] = snapStraightPoint(active.startX, active.startY, nx, ny);
    active.stroke.points = [[active.startX, active.startY], [sx, sy]];
    active.pathEl.setAttribute("d", buildSvgPathD(active.stroke.points));
    return;
  }

  const pts = active.stroke.points;
  const last = pts[pts.length - 1];
  const minDist = active.stroke.tool === "qalam" || active.stroke.tool === "pen" ? 1.2 : 2.2;
  if (!last || Math.hypot(nx - last[0], ny - last[1]) >= minDist) {
    pts.push([nx, ny]);
    const dAttr = active.stroke.tool === "qalam"
      ? buildQalamRibbonD(pts, active.stroke.width || 9.5, active.stroke.nibAngle || state.qalamAngle)
      : buildSvgPathD(pts);
    active.pathEl.setAttribute("d", dAttr);
  }
});

window.addEventListener("pointerup", () => {
  if (!state.activeDrawStroke) return;
  const active = state.activeDrawStroke;
  state.activeDrawStroke = null;
  if (active.mode === "draw") {
    const strokes = [...getPageStrokes(active.pageId), active.stroke];
    setPageStrokes(active.pageId, strokes);
  } else if (active.mode === "shape") {
    const { shape, shapeEl } = active;
    if (Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) < 6) {
      shapeEl.remove();
      return;
    }
    const strokes = [...getPageStrokes(active.pageId), shape];
    setPageStrokes(active.pageId, strokes);
  } else if (active.mode === "lasso") {
    active.polyEl.remove();
    if (active.points.length >= 3) {
      void convertLassoHandwritingToText(active.pageId, active.points);
    }
  }
});

// --- Movable & Resizable Typed Text Notes (from Lasso Handwriting-to-Text) ---
function loadTextNotes() {
  try {
    const parsed = JSON.parse(storageGet(TEXT_NOTES_STORAGE_KEY, "{}"));
    state.textNotes = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    state.textNotes = {};
  }
}

function persistTextNotes() {
  storageSet(TEXT_NOTES_STORAGE_KEY, JSON.stringify(state.textNotes));
}

function getPageTextNotes(pageId) {
  const bookKey = getCurrentBookKey();
  return state.textNotes?.[bookKey]?.[pageId] || [];
}

function setPageTextNotes(pageId, notes) {
  const bookKey = getCurrentBookKey();
  if (!state.textNotes[bookKey]) state.textNotes[bookKey] = {};
  if (notes.length) state.textNotes[bookKey][pageId] = notes;
  else delete state.textNotes[bookKey][pageId];
  persistTextNotes();
}

function renderTextNotesForPage(pageId, wrapper) {
  if (!wrapper) return;
  wrapper.querySelector(":scope > .typed-text-layer")?.remove();
  const notes = getPageTextNotes(pageId);
  if (!notes.length) return;

  const layer = document.createElement("div");
  layer.className = "typed-text-layer";

  const fontOptions = [
    ["Noto Naskh Arabic", "Naskh"],
    ["Amiri", "Amiri"],
    ["Scheherazade New", "Scheherazade"],
    ["Katibeh", "Katibeh (Thuluth)"],
    ["Rakkas", "Rakkas (Ruq'ah)"],
    ["Noto Kufi Arabic", "Noto Kufi"],
    ["Marhey", "Marhey"],
    ["Aref Ruqaa", "Ruqaa"],
    ["Reem Kufi", "Kufi"],
    ["Cairo", "Cairo"],
    ["Tajawal", "Tajawal"],
    ["Noto Nastaliq Urdu", "Nastaliq"],
    ["Inter", "Inter"],
  ];

  const pageClientW = Math.max(200, wrapper.clientWidth || 340);
  const minEditWPct = clampNumber(Math.ceil((Math.min(236, pageClientW - 12) / pageClientW) * 100), 26, 96);

  for (const note of notes) {
    const isEditing = state.editingTextNoteId === note.id || !String(note.text || "").trim();
    const box = document.createElement("div");
    box.className = "pdf-text-note" + (isEditing ? " is-editing" : "");
    box.dataset.noteId = note.id;
    const baseW = clampNumber(Number(note.w || 40), 16, 96);
    const effectiveW = isEditing ? Math.max(baseW, minEditWPct) : baseW;
    const clampedLeft = clampNumber(Number(note.x || 4), 1, Math.max(1, 99 - effectiveW));
    const clampedTop = clampNumber(Number(note.y || 4), 1, 90);
    box.style.left = `${clampedLeft}%`;
    box.style.top = `${clampedTop}%`;
    box.style.width = `${effectiveW}%`;
    if (note.h) box.style.minHeight = `${clampNumber(Number(note.h), 44, 600)}px`;

    const bar = document.createElement("div");
    bar.className = "pdf-text-note-bar";
    bar.title = "Drag to move";

    const grip = document.createElement("span");
    grip.className = "pdf-text-note-grip";
    grip.textContent = "⋮⋮";

    const controls = document.createElement("div");
    controls.className = "pdf-text-note-controls";

    const content = document.createElement("div");
    content.className = "pdf-text-note-content";
    content.contentEditable = isEditing ? "true" : "false";
    content.spellcheck = false;

    let tapCount = 0;
    let lastTapAt = 0;
    const enterEditMode = () => {
      if (box.classList.contains("is-editing")) return;
      document.querySelectorAll(".pdf-text-note.is-editing").forEach((other) => {
        if (other !== box) {
          other.classList.remove("is-editing");
          const otherContent = other.querySelector(".pdf-text-note-content");
          if (otherContent) otherContent.contentEditable = "false";
        }
      });
      state.editingTextNoteId = note.id;
      box.classList.add("is-editing");
      const editW = Math.max(clampNumber(Number(note.w || 40), 16, 96), minEditWPct);
      const editLeft = clampNumber(Number(note.x || 4), 1, Math.max(1, 99 - editW));
      box.style.width = `${editW}%`;
      box.style.left = `${editLeft}%`;
      content.contentEditable = "true";
      content.focus();
    };

    content.addEventListener("click", (e) => {
      e.stopPropagation();
      if (box.classList.contains("is-editing")) return;
      const now = Date.now();
      if (now - lastTapAt < 550) tapCount += 1;
      else tapCount = 1;
      lastTapAt = now;
      if (e.detail >= 3 || tapCount >= 3) {
        tapCount = 0;
        enterEditMode();
      }
    });
    const applyNoteTypography = () => {
      const safeSize = clampNumber(Number(note.fontSize || state.drawFontSize || 18), 11, 56);
      const fam = note.fontFamily || state.drawFontFamily || "Noto Naskh Arabic";
      const wt = Number(note.fontWeight || state.drawFontWeight || 600);
      note.fontSize = safeSize;
      note.fontFamily = fam;
      note.fontWeight = wt;
      content.style.fontSize = `${safeSize}px`;
      content.style.fontFamily = `"${fam}", "Noto Naskh Arabic", Inter, sans-serif`;
      content.style.fontWeight = String(wt);
      if (note.color) {
        content.style.setProperty("color", note.color, "important");
        content.style.caretColor = note.color;
      } else {
        content.style.removeProperty("color");
        content.style.caretColor = "";
      }
    };
    const applyFontSizePx = (px) => {
      note.fontSize = px;
      applyNoteTypography();
    };
    applyNoteTypography();
    setDirectionalText(content, note.text || "", { useReaderPreference: true });
    content.addEventListener("pointerdown", (e) => e.stopPropagation());
    content.addEventListener("input", () => {
      note.text = content.innerText.trim();
      persistTextNotes();
    });

    const smallerBtn = document.createElement("button");
    smallerBtn.type = "button";
    smallerBtn.className = "pdf-text-note-mini-btn";
    smallerBtn.textContent = "A−";
    smallerBtn.title = "Decrease text size";
    smallerBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    smallerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applyFontSizePx((note.fontSize || 16) - 2);
      persistTextNotes();
    });

    const largerBtn = document.createElement("button");
    largerBtn.type = "button";
    largerBtn.className = "pdf-text-note-mini-btn";
    largerBtn.textContent = "A+";
    largerBtn.title = "Increase text size";
    largerBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    largerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applyFontSizePx((note.fontSize || 16) + 2);
      persistTextNotes();
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "pdf-text-note-delete";
    del.title = "Delete text box";
    del.textContent = "×";
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      setPageTextNotes(pageId, getPageTextNotes(pageId).filter((n) => n.id !== note.id));
      renderTextNotesForPage(pageId, wrapper);
    });

    const fontSelect = document.createElement("select");
    fontSelect.className = "pdf-text-note-font-select";
    fontSelect.title = "Font family";
    for (const [val, label] of fontOptions) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      if ((note.fontFamily || state.drawFontFamily) === val) opt.selected = true;
      fontSelect.appendChild(opt);
    }
    fontSelect.addEventListener("pointerdown", (e) => e.stopPropagation());
    fontSelect.addEventListener("change", (e) => {
      e.stopPropagation();
      note.fontFamily = fontSelect.value;
      applyNoteTypography();
      persistTextNotes();
    });

    const boldBtn = document.createElement("button");
    boldBtn.type = "button";
    boldBtn.className = "pdf-text-note-mini-btn";
    boldBtn.textContent = "B";
    boldBtn.title = "Toggle bold weight";
    boldBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    boldBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      note.fontWeight = Number(note.fontWeight || 600) >= 700 ? 400 : 700;
      applyNoteTypography();
      persistTextNotes();
    });

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.className = "pdf-text-note-color-input";
    colorInput.value = /^#[0-9a-f]{6}$/i.test(String(note.color || "")) ? note.color : "#1c1826";
    colorInput.title = "Text color";
    colorInput.setAttribute("aria-label", "Text color");
    colorInput.addEventListener("pointerdown", (e) => e.stopPropagation());
    colorInput.addEventListener("click", (e) => e.stopPropagation());
    colorInput.addEventListener("input", (e) => {
      e.stopPropagation();
      note.color = colorInput.value || "#1c1826";
      state.drawColor = note.color;
      applyNoteTypography();
      persistTextNotes();
      syncDrawModeUi();
    });

    controls.append(colorInput, fontSelect, boldBtn, smallerBtn, largerBtn, del);
    bar.append(grip, controls);

    // Drag to move via header bar
    bar.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Element && event.target.closest("button, input, select")) return;
      event.preventDefault();
      event.stopPropagation();
      const wRect = wrapper.getBoundingClientRect();
      const startLeft = (Number(note.x || 5) / 100) * wRect.width;
      const startTop = (Number(note.y || 5) / 100) * wRect.height;
      const startClientX = event.clientX;
      const startClientY = event.clientY;

      const boxWpct = clampNumber((box.getBoundingClientRect().width / Math.max(1, wRect.width)) * 100, 14, 96);
      const onMove = (ev) => {
        const nextX = clampNumber(((startLeft + ev.clientX - startClientX) / Math.max(1, wRect.width)) * 100, 1, Math.max(1, 99 - boxWpct));
        const nextY = clampNumber(((startTop + ev.clientY - startClientY) / Math.max(1, wRect.height)) * 100, 1, 92);
        note.x = nextX;
        note.y = nextY;
        box.style.left = `${nextX}%`;
        box.style.top = `${nextY}%`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        persistTextNotes();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    // Corner resize handle
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "pdf-text-note-resize";
    resizeHandle.title = "Drag to resize";
    resizeHandle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const wRect = wrapper.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      const startWidth = boxRect.width;
      const startHeight = boxRect.height;
      const startClientX = event.clientX;
      const startClientY = event.clientY;

      const maxAllowedWpct = Math.max(24, 99 - clampNumber(Number(note.x || 2), 1, 80));
      const onMove = (ev) => {
        const nextWpx = Math.max(120, startWidth + (ev.clientX - startClientX));
        const nextHpx = Math.max(44, startHeight + (ev.clientY - startClientY));
        const nextWpct = clampNumber((nextWpx / Math.max(1, wRect.width)) * 100, 18, maxAllowedWpct);
        note.w = nextWpct;
        note.h = Math.round(nextHpx);
        box.style.width = `${nextWpct}%`;
        box.style.minHeight = `${note.h}px`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        persistTextNotes();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    box.append(bar, content, resizeHandle);
    layer.appendChild(box);
  }

  wrapper.appendChild(layer);
}

function findDrawContainerByPageId(pageId) {
  const svg = els.pdfPages.querySelector(`.draw-layer[data-draw-page-id="${pageId}"]`);
  return svg?.parentElement || null;
}

function renderPenStrokesToPng(penStrokes, aspectRatio = 0.75) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of penStrokes) {
    for (const [x, y] of stroke.points || []) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;

  const pad = 28;
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(1000, maxX + pad);
  const y1 = Math.min(1000, maxY + pad);

  const pageW = 1000;
  const pageH = Math.round(pageW / Math.max(0.4, aspectRatio));
  const cropW = Math.max(120, Math.round(((x1 - x0) / 1000) * pageW));
  const cropH = Math.max(80, Math.round(((y1 - y0) / 1000) * pageH));
  const scale = Math.min(2.2, Math.max(1.2, 900 / Math.max(cropW, cropH)));

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(cropW * scale);
  canvas.height = Math.round(cropH * scale);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#111111";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(3, 3.2 * scale);

  for (const stroke of penStrokes) {
    const pts = stroke.points || [];
    if (!pts.length) continue;
    ctx.beginPath();
    pts.forEach(([px, py], idx) => {
      const cx = ((px - x0) / 1000) * pageW * scale;
      const cy = ((py - y0) / 1000) * pageH * scale;
      if (idx === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    if (pts.length === 1) {
      const cx = ((pts[0][0] - x0) / 1000) * pageW * scale;
      const cy = ((pts[0][1] - y0) / 1000) * pageH * scale;
      ctx.lineTo(cx + 1, cy + 1);
    }
    ctx.stroke();
  }

  return {
    imageBase64: canvas.toDataURL("image/png"),
    bboxPct: {
      x: minX / 10,
      y: minY / 10,
      w: clampNumber((maxX - minX) / 10 + 8, 18, 80),
    },
  };
}

async function convertLassoHandwritingToText(targetPageId, lassoPoints) {
  const allItems = getPageStrokes(targetPageId);
  const selectedIds = new Set();
  const selectedStrokes = [];

  for (const item of allItems) {
    if (item.tool !== "pen" && item.tool !== "qalam") continue;
    const pts = item.points || [];
    if (!pts.length) continue;
    const hitsInside = pts.some(([px, py]) => pointInSvgPolygon(px, py, lassoPoints));
    if (hitsInside) {
      selectedIds.add(item.id);
      selectedStrokes.push(item);
    }
  }

  if (!selectedStrokes.length) {
    showToast("Encircle handwritten pen strokes with the lasso to convert them to text.", { kind: "warning" });
    return;
  }

  const container = findDrawContainerByPageId(targetPageId);
  const aspectRatio = container && container.clientHeight > 0
    ? container.clientWidth / container.clientHeight
    : 0.75;

  const rendered = renderPenStrokesToPng(selectedStrokes, aspectRatio);
  if (!rendered) {
    showToast("Could not prepare handwriting image.", { kind: "warning" });
    return;
  }

  showToast("Converting encircled handwriting to text…", { persistent: true });

  try {
    const result = await transcribeHandwritingWithGemini({
      imageBase64: rendered.imageBase64,
      sourceLanguage: state.documentLanguage,
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
    });

    const remainingItems = allItems.filter((item) => !selectedIds.has(item.id));
    setPageStrokes(targetPageId, remainingItems);
    if (container) renderDrawLayerForPage(targetPageId, container);

    const note = {
      id: `tn-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      x: rendered.bboxPct.x,
      y: rendered.bboxPct.y,
      w: rendered.bboxPct.w,
      fontFamily: state.drawFontFamily,
      fontSize: state.drawFontSize,
      fontWeight: state.drawFontWeight,
      color: state.drawColor || "#1c1826",
      text: result.text,
    };
    setPageTextNotes(targetPageId, [...getPageTextNotes(targetPageId), note]);
    if (container) renderTextNotesForPage(targetPageId, container);
    showToast("Converted to movable, resizable text.", { kind: "success" });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not convert handwriting.", { duration: 5500, kind: "error" });
  }
}

// --- 2. Blank Notebook Pages ---
function loadBlankPages() {
  try {
    const parsed = JSON.parse(storageGet(BLANK_PAGES_STORAGE_KEY, "{}"));
    state.blankPages = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    state.blankPages = {};
  }
}

function persistBlankPages() {
  storageSet(BLANK_PAGES_STORAGE_KEY, JSON.stringify(state.blankPages));
}

function getBookBlankPages(afterPage = null) {
  const bookKey = getCurrentBookKey();
  const list = Array.isArray(state.blankPages?.[bookKey]) ? state.blankPages[bookKey] : [];
  if (afterPage === null) return list;
  return list.filter((p) => Number(p.afterPage) === Number(afterPage));
}

function getBlankPageTemplate(blankPage) {
  if (["blank", "lined", "dotted"].includes(blankPage.template)) return blankPage.template;
  return blankPage.ruled === false ? "blank" : "lined";
}

function renderBlankTemplateToCanvas(canvas, template = "blank", pageWidthPt = 595.28, pageHeightPt = 841.89) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  // Match buildBlankPdfBytes() geometry & RGB colors pixel-for-pixel
  const sx = w / Math.max(1, pageWidthPt);
  const sy = h / Math.max(1, pageHeightPt);

  if (template === "lined") {
    ctx.strokeStyle = "rgb(214, 209, 227)"; // matches PDF 0.84 0.82 0.89 RG
    ctx.lineWidth = Math.max(1, 0.6 * ((sx + sy) / 2));
    const marginX = 42 * sx;
    ctx.beginPath();
    for (let yPt = 72; yPt <= pageHeightPt - 56; yPt += 28) {
      const yPx = Math.round(yPt * sy) + 0.5;
      ctx.moveTo(marginX, yPx);
      ctx.lineTo(w - marginX, yPx);
    }
    ctx.stroke();
  } else if (template === "dotted") {
    ctx.fillStyle = "rgb(191, 186, 209)"; // matches PDF 0.75 0.73 0.82 RG
    const radius = Math.max(1, 0.7 * ((sx + sy) / 2));
    for (let yPt = 56; yPt <= pageHeightPt - 48; yPt += 24) {
      const yPx = yPt * sy;
      for (let xPt = 44; xPt <= pageWidthPt - 44; xPt += 24) {
        ctx.beginPath();
        ctx.arc(xPt * sx, yPx, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function createBlankPageElement(blankPage, refPageNumber) {
  const tpl = getBlankPageTemplate(blankPage);
  blankPage.template = tpl;
  const wrapper = document.createElement("article");
  wrapper.className = "pdf-page blank-note-page";
  wrapper.dataset.template = tpl;
  wrapper.dataset.blankId = blankPage.id;
  wrapper.dataset.afterPage = String(blankPage.afterPage);
  wrapper.dataset.pageLabel = blankPage.title || `Page ${blankPage.afterPage}+`;

  const size = getPdfPageSize(refPageNumber) || { width: 595.28, height: 841.89 };
  const availableWidth = getPageAvailableWidth();
  const cssScale = (availableWidth / size.width) * state.zoom;
  const viewportWidth = size.width * cssScale;
  const viewportHeight = size.height * cssScale;
  const outputScale = Math.min(window.devicePixelRatio || 1, 1.75);

  wrapper.style.width = `${viewportWidth}px`;
  wrapper.style.height = `${viewportHeight}px`;
  wrapper.style.aspectRatio = "auto";
  wrapper.style.minHeight = "0";
  wrapper.style.marginInline = "auto";

  // Render an identical crisp PDF-style canvas sheet so inserted blank/lined/dotted
  // pages match existing notebook pages 1:1 across Light, Dark, Dim, Sepia & Navy modes
  const paperCanvas = document.createElement("canvas");
  paperCanvas.className = "pdf-canvas blank-page-canvas";
  paperCanvas.width = Math.max(1, Math.floor(viewportWidth * outputScale));
  paperCanvas.height = Math.max(1, Math.floor(viewportHeight * outputScale));
  paperCanvas.style.width = `${viewportWidth}px`;
  paperCanvas.style.height = `${viewportHeight}px`;
  renderBlankTemplateToCanvas(paperCanvas, tpl, size.width, size.height);

  // Floating hover-only controls (invisible unless hovered/focused)
  const header = document.createElement("div");
  header.className = "blank-page-header";

  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.className = "blank-page-title";
  titleInput.value = blankPage.title || `Notes after page ${blankPage.afterPage}`;
  titleInput.placeholder = "Page title…";
  titleInput.addEventListener("input", () => {
    blankPage.title = titleInput.value;
    wrapper.dataset.pageLabel = blankPage.title || `Page ${blankPage.afterPage}+`;
    persistBlankPages();
  });

  const actions = document.createElement("div");
  actions.className = "blank-page-actions";

  const dBp = typeof getUiDict === "function" ? getUiDict() : {};
  const tplLabels = { blank: dBp.tplBlank || "Blank", lined: dBp.tplLined || "Lined", dotted: dBp.tplGrid || "Dot Grid" };
  const tplOrder = ["blank", "lined", "dotted"];
  const ruleBtn = document.createElement("button");
  ruleBtn.type = "button";
  ruleBtn.className = "blank-page-btn";
  ruleBtn.textContent = tplLabels[tpl] || "Blank";
  ruleBtn.title = "Switch page style (Blank / Lined / Dot Grid)";
  ruleBtn.addEventListener("click", () => {
    const nextTpl = tplOrder[(tplOrder.indexOf(getBlankPageTemplate(blankPage)) + 1) % tplOrder.length];
    blankPage.template = nextTpl;
    blankPage.ruled = nextTpl === "lined";
    wrapper.dataset.template = nextTpl;
    ruleBtn.textContent = tplLabels[nextTpl];
    renderBlankTemplateToCanvas(paperCanvas, nextTpl, size.width, size.height);
    persistBlankPages();
  });

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "blank-page-btn danger";
  delBtn.textContent = dBp.deleteBtn || "Delete";
  delBtn.addEventListener("click", () => {
    if (!window.confirm("Delete this notebook page and its drawings?")) return;
    const bookKey = getCurrentBookKey();
    state.blankPages[bookKey] = getBookBlankPages().filter((p) => p.id !== blankPage.id);
    persistBlankPages();
    setPageStrokes(`b-${blankPage.id}`, []);
    setPageTextNotes(`b-${blankPage.id}`, []);
    state.pageObserver?.unobserve(wrapper);
    wrapper.remove();
    updatePageIndicatorDisplay(state.currentPage);
    scheduleProgressSave();
    showToast("Removed blank page.");
  });

  actions.append(ruleBtn, delBtn);
  header.append(titleInput, actions);

  const body = document.createElement("div");
  body.className = "blank-page-body";

  const textarea = document.createElement("textarea");
  textarea.className = "blank-page-textarea";
  textarea.dir = "auto";
  textarea.placeholder = "";
  textarea.value = blankPage.content || "";
  textarea.addEventListener("input", () => {
    blankPage.content = textarea.value;
    persistBlankPages();
  });

  body.appendChild(textarea);
  wrapper.append(paperCanvas, body, header);
  renderDrawLayerForPage(`b-${blankPage.id}`, wrapper);
  renderTextNotesForPage(`b-${blankPage.id}`, wrapper);
  return wrapper;
}

function insertBlankPageAfterCurrent({ template = "blank", title = "" } = {}) {
  if (!state.pdfBackend) return;
  const afterPage = state.currentPage || 1;
  const bookKey = getCurrentBookKey();
  if (!Array.isArray(state.blankPages[bookKey])) state.blankPages[bookKey] = [];
  const blankPage = {
    id: `bp-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    afterPage,
    title: String(title || "").trim() || `Notes after page ${afterPage}`,
    content: "",
    template,
    ruled: template === "lined",
    createdAt: new Date().toISOString(),
  };
  state.blankPages[bookKey].push(blankPage);
  persistBlankPages();

  const anchor = getPageWrapper(afterPage);
  const el = createBlankPageElement(blankPage, afterPage);
  if (anchor) {
    let insertAfter = anchor;
    while (insertAfter.nextElementSibling?.classList.contains("blank-note-page")
      && Number(insertAfter.nextElementSibling.dataset.afterPage) === afterPage) {
      insertAfter = insertAfter.nextElementSibling;
    }
    insertAfter.after(el);
  } else {
    els.pdfPages.appendChild(el);
  }
  state.pageObserver?.observe(el);
  updatePageIndicatorDisplay(afterPage, el);
  scheduleProgressSave();
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  window.setTimeout(() => {
    if (!state.drawMode) el.querySelector(".blank-page-textarea")?.focus();
  }, 260);
  showToast(`Inserted blank notebook page after page ${afterPage} (${getTotalStudyPageCount()} pages total).`, { kind: "success" });
}

// --- 3. Two-Page Spread & Continuous Flow Paper Modes ---
function isRtlSpreadBook() {
  if (state.textDirection === "ltr") return false;
  if (state.textDirection === "rtl") return true;
  return state.documentLanguage === "Arabic"
    || state.documentLanguage === "Urdu"
    || state.uiLang === "ar"
    || state.uiLang === "ur";
}

function setSpreadMode(enabled, { rerender = true } = {}) {
  if (typeof setViewMode === "function") {
    setViewMode(enabled ? "spread" : "single", { rerender });
  }
}

// --- 4. Obsidian Markdown Export ---
function exportObsidianMarkdown() {
  const docName = state.pdfFile?.name || "Mutalaah Study Notes";
  const bookTitle = docName.replace(/\.pdf$/i, "");
  const today = new Date().toISOString().slice(0, 10);
  const pageCount = getPdfPageCount();

  const bookFawaid = state.fawaid.filter((f) => !state.pdfFile || f.documentName === docName);
  const bookWords = state.dictionary.filter((w) => !state.pdfFile || w.documentName === docName);
  const bookBookmarks = state.bookmarks.filter((b) => !state.pdfFile || b.documentName === docName);
  const bookBlanks = getBookBlankPages().filter((p) => (p.content || "").trim().length > 0);

  const lines = [
    "---",
    `title: "${bookTitle.replace(/"/g, '\\"')}"`,
    `source: "${docName.replace(/"/g, '\\"')}"`,
    `progress: "Page ${state.currentPage || 1}${pageCount ? ` / ${pageCount}` : ""}"`,
    `exported: ${today}`,
    "tags:",
    "  - mutalaah",
    "  - study-notes",
    "---",
    "",
    `# ${bookTitle}`,
    "",
  ];

  if (bookFawaid.length) {
    lines.push("## Fawaid & Excerpts", "");
    for (const f of bookFawaid) {
      lines.push(`### ${f.title || "Faidah"} *(p. ${f.pageNumber || 1})*`);
      if (f.extractedText) {
        lines.push("> [!quote] Excerpt", `> ${f.extractedText.replace(/\n/g, "\n> ")}`, "");
      }
      if (f.meaning) lines.push(`**Meaning:** ${f.meaning}`, "");
      if (f.translation) lines.push(`**Translation:** ${f.translation}`, "");
      if (f.notes) lines.push(`**Grammar / Notes:** ${f.notes}`, "");
      if (f.personalNote) lines.push(`> [!note] Personal Reflection\n> ${f.personalNote.replace(/\n/g, "\n> ")}`, "");
      lines.push("---", "");
    }
  }

  if (bookWords.length) {
    lines.push("## Vocabulary (My Dictionary)", "");
    lines.push("| Word | Root | Meaning | Translation | Page |");
    lines.push("| :--- | :--- | :--- | :--- | :---: |");
    for (const w of bookWords) {
      const esc = (s) => String(s || "—").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      const root = w.root || w.arabicMorphology?.root || "—";
      lines.push(`| ${esc(w.vocalizedForm || w.word)} | ${esc(root)} | ${esc(w.meaning)} | ${esc(w.translation)} | ${w.pageNumber || "—"} |`);
    }
    lines.push("");
  }

  if (bookBlanks.length) {
    lines.push("## Notebook Pages", "");
    for (const bp of [...bookBlanks].sort((a, b) => a.afterPage - b.afterPage)) {
      lines.push(`### ${bp.title || `Notes after p. ${bp.afterPage}`} *(after p. ${bp.afterPage})*`, "", bp.content.trim(), "", "---", "");
    }
  }

  const bookTextNotesMap = state.textNotes?.[getCurrentBookKey()] || {};
  const convertedNotes = Object.entries(bookTextNotesMap)
    .flatMap(([pid, list]) => (list || []).map((n) => ({ page: pid.replace(/^p-/, ""), text: n.text })))
    .filter((n) => (n.text || "").trim().length > 0);
  if (convertedNotes.length) {
    lines.push("## Converted Handwriting Notes", "");
    for (const tn of convertedNotes) {
      lines.push(`- *(p. ${tn.page})* ${tn.text.trim()}`);
    }
    lines.push("");
  }

  if (bookBookmarks.length) {
    lines.push("## Bookmarks", "");
    for (const bm of bookBookmarks) {
      const ts = Number(bm.mediaTime) > 0 ? ` · \`${formatTime(bm.mediaTime, bm.mediaTime >= 3600)}\`` : "";
      lines.push(`- **${bm.title || `Page ${bm.page}`}** — p. ${bm.page}${ts}`);
    }
    lines.push("");
  }

  const slug = bookTitle.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") || "mutalaah-notes";
  downloadBlob(`${slug}-obsidian.md`, "text/markdown;charset=utf-8", lines.join("\n"));
  showToast(`Exported ${slug}-obsidian.md`, { kind: "success" });
}

// --- 5. Full Backup & Restore (.json) ---
function exportFullBackup() {
  const backup = {
    version: "mutalaah-backup-v1",
    exportedAt: new Date().toISOString(),
    data: {
      dictionary: state.dictionary,
      bookmarks: state.bookmarks,
      fawaid: state.fawaid,
      drawings: state.drawings,
      blankPages: state.blankPages,
      textNotes: state.textNotes,
      mediaTimestamps: readTimestampStore(),
      settings: {
        themeMode: state.themeMode,
        spreadMode: state.spreadMode,
        holdSubtitle: state.holdSubtitle,
        autoPauseCue: state.autoPauseCue,
        documentLanguage: state.documentLanguage,
        translationLanguage: state.translationLanguage,
      },
    },
  };
  const dateStr = new Date().toISOString().slice(0, 10);
  downloadBlob(`mutalaah-backup-${dateStr}.json`, "application/json;charset=utf-8", JSON.stringify(backup, null, 2));
  showToast("Full backup downloaded.", { kind: "success" });
}

async function restoreFullBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const data = parsed?.data || parsed;
    if (!data || typeof data !== "object") throw new Error("Invalid backup file format.");

    if (!window.confirm("Restore this backup? Current dictionary, Fawaid, bookmarks, drawings, and blank pages will be replaced.")) {
      return;
    }

    if (Array.isArray(data.dictionary)) {
      state.dictionary = data.dictionary;
      persistDictionary();
    }
    if (Array.isArray(data.bookmarks)) {
      state.bookmarks = data.bookmarks;
      persistBookmarks();
    }
    if (Array.isArray(data.fawaid)) {
      state.fawaid = data.fawaid;
      persistFawaid();
    }
    if (data.drawings && typeof data.drawings === "object") {
      state.drawings = data.drawings;
      persistDrawings();
    }
    if (data.blankPages && typeof data.blankPages === "object") {
      state.blankPages = data.blankPages;
      persistBlankPages();
    }
    if (data.textNotes && typeof data.textNotes === "object") {
      state.textNotes = data.textNotes;
      persistTextNotes();
    }
    if (data.mediaTimestamps && typeof data.mediaTimestamps === "object") {
      writeTimestampStore(data.mediaTimestamps);
    }
    if (data.settings && typeof data.settings === "object") {
      if (data.settings.themeMode) setThemeMode(data.settings.themeMode);
      if (typeof data.settings.spreadMode === "boolean") setSpreadMode(data.settings.spreadMode, { rerender: false });
    }
    if (state.pdfBackend) rerenderPdfAtZoom();
    showToast("Backup restored successfully!", { kind: "success" });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not restore backup.", { kind: "error" });
  }
}

// --- 6. A-B Loop ---
function syncAbLoopUi() {
  const hasA = state.loopA !== null;
  const hasB = state.loopB !== null;
  els.loopAButton?.classList.toggle("is-set", hasA);
  els.loopBButton?.classList.toggle("is-set", hasB);
  els.loopClearButton?.classList.toggle("is-hidden", !hasA && !hasB);
  if (els.loopRangeLabel) {
    if (hasA && hasB) {
      els.loopRangeLabel.textContent = `${formatTime(state.loopA, state.loopA >= 3600)}–${formatTime(state.loopB, state.loopB >= 3600)}`;
      els.loopRangeLabel.classList.remove("is-hidden");
    } else if (hasA) {
      els.loopRangeLabel.textContent = `${formatTime(state.loopA, state.loopA >= 3600)}–…`;
      els.loopRangeLabel.classList.remove("is-hidden");
    } else {
      els.loopRangeLabel.classList.add("is-hidden");
    }
  }
}

function clearAbLoop() {
  state.loopA = null;
  state.loopB = null;
  syncAbLoopUi();
}

// Wire v22 event listeners
els.drawModeButton?.addEventListener("click", () => setDrawMode(!state.drawMode));
els.closeDrawToolbarButton?.addEventListener("click", () => setDrawMode(false));
els.addBlankPageButton?.addEventListener("click", openAddPageModal);
els.drawInsertPageButton?.addEventListener("click", openAddPageModal);
els.spreadModeButton?.addEventListener("click", () => setSpreadMode(!state.spreadMode));

els.drawToolbar?.querySelectorAll("[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.drawTool = btn.dataset.tool || "highlight";
    syncDrawModeUi();
  });
});

function applyColorToActiveTextNote(hexColor) {
  const color = String(hexColor || "").trim();
  if (!color || !state.editingTextNoteId) return;
  const activeBox = document.querySelector(`.pdf-text-note[data-note-id="${state.editingTextNoteId}"]`);
  if (!activeBox) return;
  const contentEl = activeBox.querySelector(".pdf-text-note-content");
  const colorInput = activeBox.querySelector(".pdf-text-note-color-input");
  const pageEl = activeBox.closest(".pdf-page");
  const pageId = pageEl?.querySelector(":scope > .draw-layer")?.dataset.drawPageId;
  if (contentEl) {
    contentEl.style.setProperty("color", color, "important");
    contentEl.style.caretColor = color;
  }
  if (colorInput && /^#[0-9a-f]{6}$/i.test(color)) {
    colorInput.value = color;
  }
  if (pageId) {
    const notes = getPageTextNotes(pageId);
    const target = notes.find((n) => n.id === state.editingTextNoteId);
    if (target) {
      target.color = color;
      persistTextNotes();
    }
  }
}

els.drawToolbar?.querySelectorAll("[data-color]").forEach((btn) => {
  btn.addEventListener("pointerdown", (e) => {
    if (state.editingTextNoteId) e.preventDefault();
  });
  btn.addEventListener("click", () => {
    state.drawColor = btn.dataset.color || "#facc15";
    if (state.drawTool === "eraser") state.drawTool = "highlight";
    applyColorToActiveTextNote(state.drawColor);
    syncDrawModeUi();
  });
});

els.drawStraightToggle?.addEventListener("click", () => {
  state.drawStraight = !state.drawStraight;
  syncDrawModeUi();
});

els.drawSizeGroup?.querySelectorAll("[data-size-preset]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const preset = btn.dataset.sizePreset || "md";
    const cat = getToolSizeCategory(state.drawTool);
    state.drawSizes[cat] = preset;
    persistDrawSizes();
    syncDrawModeUi();
  });
});

els.drawUndoButton?.addEventListener("click", () => {
  const pageId = (state.lastDrawnPageId && getPageStrokes(state.lastDrawnPageId).length)
    ? state.lastDrawnPageId
    : `p-${state.currentPage || 1}`;
  const strokes = getPageStrokes(pageId);
  if (!strokes.length) {
    showToast("No strokes or shapes to undo on this page.");
    return;
  }
  const removed = strokes[strokes.length - 1];
  if (!Array.isArray(state.redoStacks[pageId])) state.redoStacks[pageId] = [];
  state.redoStacks[pageId].push(removed);
  setPageStrokes(pageId, strokes.slice(0, -1));
  const container = findDrawContainerByPageId(pageId);
  if (container) renderDrawLayerForPage(pageId, container);
});

els.drawClearPageButton?.addEventListener("click", () => {
  const pageId = (state.lastDrawnPageId && getPageStrokes(state.lastDrawnPageId).length)
    ? state.lastDrawnPageId
    : `p-${state.currentPage || 1}`;
  if (!getPageStrokes(pageId).length) return;
  if (!window.confirm("Clear all drawings, highlights, and shapes on this page?")) return;
  setPageStrokes(pageId, []);
  const container = findDrawContainerByPageId(pageId);
  if (container) renderDrawLayerForPage(pageId, container);
  showToast("Cleared drawings on this page.");
});

els.exportObsidianButton?.addEventListener("click", exportObsidianMarkdown);
els.exportBackupButton?.addEventListener("click", exportFullBackup);
els.restoreBackupButton?.addEventListener("click", () => els.restoreBackupInput?.click());
els.restoreBackupInput?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) void restoreFullBackup(file);
});

els.loopAButton?.addEventListener("click", () => {
  if (!state.mediaFile) return;
  const now = els.mediaElement.currentTime || 0;
  state.loopA = now;
  if (state.loopB !== null && state.loopB <= state.loopA) state.loopB = null;
  syncAbLoopUi();
  showToast(`Loop start A set to ${formatTime(now, now >= 3600)}`, { duration: 1500 });
});

els.loopBButton?.addEventListener("click", () => {
  if (!state.mediaFile) return;
  const now = els.mediaElement.currentTime || 0;
  if (state.loopA === null) {
    state.loopA = Math.max(0, now - 10);
  }
  if (now <= state.loopA + 0.3) {
    showToast("Set B after point A.", { kind: "warning" });
    return;
  }
  state.loopB = now;
  els.mediaElement.currentTime = state.loopA;
  syncAbLoopUi();
  showToast(`Looping ${formatTime(state.loopA, state.loopA >= 3600)} – ${formatTime(state.loopB, state.loopB >= 3600)}`, { kind: "success" });
});

els.loopClearButton?.addEventListener("click", () => {
  clearAbLoop();
  showToast("A–B loop cleared.", { duration: 1400 });
});

// (Unified keyboard handler installed in v36)


// (Drawings/blank pages/spread initialized in bootstrapMutalaahApp())


/* === v24: Create Blank PDF / Doodle Canvas / Notebook from Homescreen === */
const newNotebookEls = {
  openBtn: document.querySelector("#newNotebookButton"),
  emptyOpenBtn: document.querySelector("#emptyNewNotebookButton"),
  backdrop: document.querySelector("#newNotebookBackdrop"),
  panel: document.querySelector("#newNotebookPanel"),
  closeBtn: document.querySelector("#closeNewNotebookButton"),
  form: document.querySelector("#newNotebookForm"),
  titleInput: document.querySelector("#notebookTitleInput"),
  pagesSelect: document.querySelector("#notebookPagesSelect"),
  startModeSelect: document.querySelector("#notebookStartModeSelect"),
};

let selectedNotebookTemplate = "blank";

function buildBlankPdfBytes({ pageCount = 3, template = "blank" } = {}) {
  const count = clampNumber(Number(pageCount || 1), 1, 50);
  const width = 595.28;  // A4 width in pt
  const height = 841.89; // A4 height in pt

  let contentStream = "";
  if (template === "lined") {
    const cmds = ["q", "0.84 0.82 0.89 RG", "0.6 w"];
    for (let y = height - 72; y >= 56; y -= 28) {
      cmds.push(`42 ${y.toFixed(2)} m ${(width - 42).toFixed(2)} ${y.toFixed(2)} l S`);
    }
    cmds.push("Q");
    contentStream = cmds.join("\n") + "\n";
  } else if (template === "dotted") {
    const cmds = ["q", "0.75 0.73 0.82 RG", "1.4 w", "1 J"];
    for (let y = height - 56; y >= 48; y -= 24) {
      for (let x = 44; x <= width - 44; x += 24) {
        cmds.push(`${x.toFixed(1)} ${y.toFixed(1)} m ${x.toFixed(1)} ${(y + 0.1).toFixed(1)} l S`);
      }
    }
    cmds.push("Q");
    contentStream = cmds.join("\n") + "\n";
  }

  const encoder = new TextEncoder();
  const hasContent = contentStream.length > 0;
  const contentObjId = hasContent ? 3 + count : null;

  const objects = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  const kids = [];
  for (let i = 0; i < count; i += 1) {
    kids.push(`${3 + i} 0 R`);
  }
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${count} >>\nendobj\n`);

  for (let i = 0; i < count; i += 1) {
    const pageObjId = 3 + i;
    const contentsRef = hasContent ? ` /Contents ${contentObjId} 0 R` : "";
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources <<>>${contentsRef} >>\nendobj\n`,
    );
  }

  if (hasContent) {
    const streamLen = encoder.encode(contentStream).length;
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${contentStream}endstream\nendobj\n`,
    );
  }

  const header = "%PDF-1.4\n%\xFF\xFF\xFF\xFF\n";
  const parts = [encoder.encode(header)];
  let offset = parts[0].length;
  const offsets = [0];

  for (const objStr of objects) {
    offsets.push(offset);
    const bytes = encoder.encode(objStr);
    parts.push(bytes);
    offset += bytes.length;
  }

  const xrefOffset = offset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(encoder.encode(xrefLines.join("") + trailer));

  const totalLength = parts.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const arr of parts) {
    out.set(arr, pos);
    pos += arr.length;
  }
  return out;
}

function openNewNotebookModal() {
  if (!newNotebookEls.backdrop || !newNotebookEls.panel) return;
  const dateTag = new Date().toISOString().slice(0, 10);
  if (newNotebookEls.titleInput && !newNotebookEls.titleInput.value.trim()) {
    newNotebookEls.titleInput.value = `Notebook ${dateTag}`;
  }
  newNotebookEls.backdrop.classList.remove("is-hidden");
  newNotebookEls.backdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => {
    newNotebookEls.panel.classList.add("is-open");
    newNotebookEls.titleInput?.select();
  });
}

function closeNewNotebookModal() {
  if (!newNotebookEls.backdrop || !newNotebookEls.panel) return;
  newNotebookEls.panel.classList.remove("is-open");
  window.setTimeout(() => {
    newNotebookEls.backdrop.classList.add("is-hidden");
    newNotebookEls.backdrop.setAttribute("aria-hidden", "true");
  }, 160);
}

newNotebookEls.openBtn?.addEventListener("click", openNewNotebookModal);
newNotebookEls.emptyOpenBtn?.addEventListener("click", openNewNotebookModal);
newNotebookEls.closeBtn?.addEventListener("click", closeNewNotebookModal);
newNotebookEls.backdrop?.addEventListener("click", (event) => {
  if (event.target === newNotebookEls.backdrop) closeNewNotebookModal();
});

newNotebookEls.form?.querySelectorAll(".template-card").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedNotebookTemplate = btn.dataset.template || "blank";
    newNotebookEls.form.querySelectorAll(".template-card").forEach((b) => {
      b.classList.toggle("is-active", b === btn);
    });
  });
});

newNotebookEls.form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const rawTitle = (newNotebookEls.titleInput?.value || "").trim() || "Untitled Notebook";
  const safeName = rawTitle.replace(/[\\/:*?"<>|]+/g, "-").replace(/\.pdf$/i, "") + ".pdf";
  const pageCount = Number(newNotebookEls.pagesSelect?.value || 3);
  const startMode = newNotebookEls.startModeSelect?.value || "draw";

  const pdfBytes = buildBlankPdfBytes({ pageCount, template: selectedNotebookTemplate });
  const file = new File([pdfBytes], safeName, { type: "application/pdf" });
  selectedInsertTemplate = selectedNotebookTemplate || "blank";
  addPageEls.form?.querySelectorAll("[data-insert-template]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.insertTemplate === selectedInsertTemplate);
  });

  closeNewNotebookModal();
  if (newNotebookEls.titleInput) newNotebookEls.titleInput.value = "";

  state.pdfFile = file;
  state.mediaFile = null;
  state.srtFile = null;
  state.pendingCoverStyle = selectedNotebookCover || "";
  await startSession({ fromLibrary: false, autoScanFirstPage: false });

  if (startMode === "draw") {
    state.drawTool = "pen";
    state.drawColor = "#1e293b";
    setDrawMode(true);
  }
});


/* === v26: Movable Draw Toolbar, Interact/Scroll Mode, Add Page Modal, Export Annotated PDF === */

// 1. Movable Draw Toolbar
// Reserve physical reader space for the tools instead of overlaying the PDF.
function syncDrawDockLayout() {
  if (!state.drawMode || !els.drawToolbar || !els.readerScreen) return;
  const reader = els.readerScreen;
  const rect = reader.getBoundingClientRect();
  if (!rect.height) return;
  const header = reader.querySelector(".reader-toolbar");
  const headerBottom = Math.max(0, (header?.getBoundingClientRect().bottom || rect.top) - rect.top);
  reader.style.setProperty("--draw-dock-top", `${Math.ceil(headerBottom + 6)}px`);
  const dockBottom = Math.ceil(els.drawToolbar.getBoundingClientRect().bottom - rect.top + 6);
  reader.style.setProperty("--draw-dock-bottom", `${dockBottom}px`);
  const caption = els.captionOverlay;
  const captionVisible = caption && getComputedStyle(caption).display !== "none" && !reader.classList.contains("no-captions");
  const contentTop = captionVisible ? dockBottom + caption.getBoundingClientRect().height + 6 : dockBottom;
  reader.style.setProperty("--draw-content-top", `${Math.ceil(contentTop)}px`);
}
function syncDrawSections() {
  const studio = document.getElementById("drawStudioRow");
  const toggle = document.getElementById("drawStudioToggle");
  const d = getUiDict();
  for (const [row, button, open] of [[studio, toggle, state.studioOpen], [els.tashkeelRow, els.tashkeelBarToggle, state.tashkeelOpen]]) {
    if (!row || !button) continue;
    row.hidden = !open;
    row.classList.toggle("is-hidden", !open);
    button.classList.toggle("is-active", open);
    button.setAttribute("aria-pressed", String(open));
    button.setAttribute("aria-expanded", String(open));
  }
  if (toggle) toggle.textContent = state.studioOpen ? (d.dtStudioOpen || "Studio ▴") : (d.dtStudioClosed || "Studio ▾");
}
function initDrawDock() {
  const refresh = () => syncDrawDockLayout();
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(refresh);
    for (const element of [els.readerScreen, els.drawToolbar, els.readerScreen.querySelector(".reader-toolbar"), els.captionOverlay]) {
      if (element) observer.observe(element);
    }
  }
  window.addEventListener("resize", refresh);
  syncDrawSections();
}

// 2. Interact vs Scroll Mode Toggle
els.drawNavGroup?.querySelectorAll("[data-draw-nav]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.drawInteractMode = btn.dataset.drawNav === "interact";
    syncDrawModeUi();
    showToast(
      state.drawInteractMode ? "Interact mode: draw & write (wheel/trackpad still scrolls)" : "Scroll mode: touch & scroll pages freely",
      { duration: 1400 },
    );
  });
});

// 3. Add Page Modal (Blank / Lined / Dot Grid)
const addPageEls = {
  backdrop: document.querySelector("#addPageBackdrop"),
  panel: document.querySelector("#addPagePanel"),
  closeBtn: document.querySelector("#closeAddPageButton"),
  form: document.querySelector("#addPageForm"),
  titleInput: document.querySelector("#addPageTitleInput"),
};
let selectedInsertTemplate = "blank";

function openAddPageModal() {
  if (!state.pdfBackend || !addPageEls.backdrop || !addPageEls.panel) return;
  if (addPageEls.titleInput) {
    addPageEls.titleInput.value = "";
    addPageEls.titleInput.placeholder = `Notes after page ${state.currentPage || 1}`;
  }
  addPageEls.backdrop.classList.remove("is-hidden");
  addPageEls.backdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => addPageEls.panel.classList.add("is-open"));
}

function closeAddPageModal() {
  if (!addPageEls.backdrop || !addPageEls.panel) return;
  addPageEls.panel.classList.remove("is-open");
  window.setTimeout(() => {
    addPageEls.backdrop.classList.add("is-hidden");
    addPageEls.backdrop.setAttribute("aria-hidden", "true");
  }, 160);
}

addPageEls.closeBtn?.addEventListener("click", closeAddPageModal);
addPageEls.backdrop?.addEventListener("click", (event) => {
  if (event.target === addPageEls.backdrop) closeAddPageModal();
});
addPageEls.form?.querySelectorAll("[data-insert-template]").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedInsertTemplate = btn.dataset.insertTemplate || "blank";
    addPageEls.form.querySelectorAll("[data-insert-template]").forEach((b) => {
      b.classList.toggle("is-active", b === btn);
    });
  });
});
addPageEls.form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const title = (addPageEls.titleInput?.value || "").trim();
  closeAddPageModal();
  insertBlankPageAfterCurrent({ template: selectedInsertTemplate, title });
});

// 4. Export Annotated Notebook / PDF to Local Disk
function drawSvgItemsToCanvas(ctx, items, width, height) {
  const sx = width / 1000;
  const sy = height / 1000;
  const strokeScale = width / 800;

  for (const item of items || []) {
    ctx.save();
    const color = item.color || "#facc15";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (item.tool === "line") {
      ctx.globalAlpha = 1.0;
      ctx.lineWidth = Number(item.width || 2.8) * strokeScale;
      ctx.beginPath();
      ctx.moveTo(item.x1 * sx, item.y1 * sy);
      ctx.lineTo(item.x2 * sx, item.y2 * sy);
      ctx.stroke();
    } else if (item.tool === "arrow") {
      ctx.globalAlpha = 1.0;
      ctx.lineWidth = Number(item.width || 2.8) * strokeScale;
      const x1 = item.x1 * sx, y1 = item.y1 * sy, x2 = item.x2 * sx, y2 = item.y2 * sy;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const len = Math.min(28 * strokeScale, Math.max(12 * strokeScale, Math.hypot(x2 - x1, y2 - y1) * 0.25));
      const a1 = angle - Math.PI / 6.5;
      const a2 = angle + Math.PI / 6.5;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - len * Math.cos(a1), y2 - len * Math.sin(a1));
      ctx.lineTo(x2 - len * Math.cos(a2), y2 - len * Math.sin(a2));
      ctx.closePath();
      ctx.fill();
    } else if (item.tool === "rect") {
      const x = Math.min(item.x1, item.x2) * sx;
      const y = Math.min(item.y1, item.y2) * sy;
      const w = Math.abs(item.x2 - item.x1) * sx;
      const h = Math.abs(item.y2 - item.y1) * sy;
      ctx.globalAlpha = 0.08;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = Number(item.width || 2.6) * strokeScale;
      ctx.strokeRect(x, y, w, h);
    } else if (item.tool === "ellipse") {
      const cx = ((item.x1 + item.x2) / 2) * sx;
      const cy = ((item.y1 + item.y2) / 2) * sy;
      const rx = (Math.abs(item.x2 - item.x1) / 2) * sx;
      const ry = (Math.abs(item.y2 - item.y1) / 2) * sy;
      if (item.dashed) ctx.setLineDash([10 * strokeScale, 7 * strokeScale]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.globalAlpha = item.filled ? 0.35 : 0.06;
      ctx.fill();
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = Number(item.width || 2.6) * strokeScale;
      ctx.stroke();
    } else if (["triangle", "diamond", "star"].includes(item.tool)) {
      const minX = Math.min(item.x1, item.x2) * sx, maxX = Math.max(item.x1, item.x2) * sx;
      const minY = Math.min(item.y1, item.y2) * sy, maxY = Math.max(item.y1, item.y2) * sy;
      const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
      if (item.dashed) ctx.setLineDash([10 * strokeScale, 7 * strokeScale]);
      ctx.beginPath();
      if (item.tool === "triangle") {
        ctx.moveTo(midX, minY); ctx.lineTo(maxX, maxY); ctx.lineTo(minX, maxY); ctx.closePath();
      } else if (item.tool === "diamond") {
        ctx.moveTo(midX, minY); ctx.lineTo(maxX, midY); ctx.lineTo(midX, maxY); ctx.lineTo(minX, midY); ctx.closePath();
      } else {
        const rx = (maxX - minX) / 2, ry = (maxY - minY) / 2;
        for (let i = 0; i < 10; i += 1) {
          const rScale = i % 2 === 0 ? 1 : 0.42;
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const px = midX + Math.cos(a) * rx * rScale;
          const py = midY + Math.sin(a) * ry * rScale;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.globalAlpha = item.filled ? 0.35 : 0.06;
      ctx.fill();
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = Number(item.width || 2.6) * strokeScale;
      ctx.stroke();
    } else if (item.tool === "qalam" && Array.isArray(item.points) && item.points.length) {
      ctx.globalAlpha = 1.0;
      const path2d = new Path2D(buildQalamRibbonD(item.points, item.width || 9.5, item.nibAngle || 38));
      ctx.scale(sx, sy);
      ctx.fill(path2d);
    } else if (Array.isArray(item.points) && item.points.length) {
      ctx.globalAlpha = item.tool === "highlight" ? 0.42 : 1.0;
      ctx.lineWidth = Number(item.width || (item.tool === "highlight" ? 18 : 2.8)) * strokeScale;
      ctx.beginPath();
      item.points.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px * sx, py * sy);
        else ctx.lineTo(px * sx, py * sy);
      });
      if (item.points.length === 1) {
        ctx.lineTo(item.points[0][0] * sx + 0.5, item.points[0][1] * sy + 0.5);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawTextNotesToCanvas(ctx, notes, width, height) {
  const scale = width / 800;
  for (const note of notes || []) {
    const text = String(note.text || "").trim();
    if (!text) continue;
    const x = (Number(note.x || 5) / 100) * width;
    const y = (Number(note.y || 5) / 100) * height;
    const boxW = Math.max(140 * scale, (Number(note.w || 30) / 100) * width);
    const fontSize = Math.round(Number(note.fontSize || 16) * scale);
    const lineHeight = Math.round(fontSize * 1.45);
    const pad = Math.round(10 * scale);

    ctx.save();
    const fam = note.fontFamily || state.drawFontFamily || "Noto Naskh Arabic";
    const wt = Number(note.fontWeight || state.drawFontWeight || 600);
    ctx.font = `${wt} ${fontSize}px "${fam}", "Noto Naskh Arabic", Inter, sans-serif`;
    const isRtl = isArabicText(text);
    const rawLines = text.split(/\r?\n/);
    const wrapped = [];
    for (const rawLine of rawLines) {
      const words = rawLine.split(/\s+/);
      let current = "";
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > boxW - pad * 2 && current) {
          wrapped.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) wrapped.push(current);
    }

    // Merged seamlessly onto the page without box border or background fill
    ctx.fillStyle = note.color || "#1c1826";
    ctx.textBaseline = "top";
    ctx.direction = isRtl ? "rtl" : "ltr";
    ctx.textAlign = isRtl ? "right" : "left";
    const textX = isRtl ? x + boxW - pad : x + pad;
    wrapped.forEach((line, idx) => {
      ctx.fillText(line, textX, y + pad + idx * lineHeight);
    });
    ctx.restore();
  }
}

function dataUrlToUint8Array(dataUrl) {
  const b64 = dataUrl.split(",")[1] || "";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function buildJpegPagesPdfBytes(jpegPages) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let byteOffset = 0;

  const pushBytes = (arr) => {
    chunks.push(arr);
    byteOffset += arr.length;
  };
  const pushStr = (str) => pushBytes(encoder.encode(str));

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  const pageCount = jpegPages.length;
  // Obj 1: Catalog, Obj 2: Pages
  // For page i (0..N-1): Page obj = 3 + i*3, Image XObj = 4 + i*3, Content stream = 5 + i*3
  offsets.push(byteOffset);
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  const kids = [];
  for (let i = 0; i < pageCount; i += 1) kids.push(`${3 + i * 3} 0 R`);
  offsets.push(byteOffset);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pageCount} >>\nendobj\n`);

  for (let i = 0; i < pageCount; i += 1) {
    const { jpegBytes, widthPx, heightPx } = jpegPages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;

    const ptW = 595.28;
    const ptH = Math.round((heightPx / Math.max(1, widthPx)) * ptW * 100) / 100;

    offsets.push(byteOffset);
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );

    offsets.push(byteOffset);
    pushStr(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
    );
    pushBytes(jpegBytes);
    pushStr("\nendstream\nendobj\n");

    const streamStr = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(byteOffset);
    pushStr(`${contentObjId} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`);
  }

  const xrefStart = byteOffset;
  const totalObjs = 2 + pageCount * 3;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= totalObjs; i += 1) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(byteOffset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

function getSavedMeaningsForExportPage(pageNumber) {
  const docName = state.pdfFile?.name || "";
  return state.dictionary
    .filter((entry) =>
      Number(entry.pageNumber) === Number(pageNumber)
      && (entry.translation || entry.meaning)
      && (!entry.documentName || !docName || entry.documentName === docName),
    )
    .sort((a, b) => Number(a.bboxRatio?.y0 || 0) - Number(b.bboxRatio?.y0 || 0));
}

function wrapCanvasLines(ctx, text, maxWidth) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawSavedMeaningsToCanvas(ctx, meanings, pageOffsetX, pageW, pageH, marginW) {
  if (!meanings.length) return;
  const scale = pageW / 800;

  // 1. Subtle margin gutter background + divider
  ctx.save();
  ctx.fillStyle = "#f7f5f0";
  ctx.fillRect(0, 0, marginW, pageH);
  ctx.strokeStyle = "#dfd9cc";
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.beginPath();
  ctx.moveTo(marginW - 0.5, 0);
  ctx.lineTo(marginW - 0.5, pageH);
  ctx.stroke();

  const cardPad = Math.round(10 * scale);
  const cardMarginX = Math.round(12 * scale);
  const cardW = Math.max(120, marginW - cardMarginX * 2);
  const wordFontPx = Math.max(12, Math.round(15 * scale));
  const meaningFontPx = Math.max(11, Math.round(12.5 * scale));
  const lineGap = Math.round(meaningFontPx * 1.38);
  let lastBottomY = Math.round(14 * scale);

  for (const entry of meanings) {
    const label = String(entry.translation || entry.meaning || "").trim();
    if (!label) continue;
    const wordText = String(entry.vocalizedForm || entry.word || "").trim();
    const box = entry.bboxRatio;

    // Draw word underline directly on the PDF page
    let anchorY = lastBottomY;
    if (box) {
      const ux0 = pageOffsetX + Number(box.x0) * pageW;
      const uy0 = Number(box.y0) * pageH;
      const uw = Math.max(4, (Number(box.x1) - Number(box.x0)) * pageW);
      const uh = Math.max(4, (Number(box.y1) - Number(box.y0)) * pageH);
      anchorY = uy0;

      ctx.save();
      ctx.fillStyle = "rgba(45, 138, 92, 0.14)";
      ctx.fillRect(ux0, uy0, uw, uh);
      ctx.strokeStyle = "rgba(33, 118, 76, 0.85)";
      ctx.lineWidth = Math.max(1.5, 2.2 * scale);
      ctx.beginPath();
      ctx.moveTo(ux0, uy0 + uh);
      ctx.lineTo(ux0 + uw, uy0 + uh);
      ctx.stroke();
      ctx.restore();
    }

    // Measure wrapped meaning lines for margin card
    ctx.font = `500 ${meaningFontPx}px "Noto Naskh Arabic", Inter, sans-serif`;
    const meaningLines = wrapCanvasLines(ctx, label, cardW - cardPad * 2).slice(0, 4);
    const cardH = cardPad * 2 + Math.round(wordFontPx * 1.45) + meaningLines.length * lineGap + Math.round(4 * scale);
    const placedY = Math.min(Math.max(anchorY, lastBottomY + Math.round(8 * scale)), Math.max(lastBottomY, pageH - cardH - Math.round(10 * scale)));
    lastBottomY = placedY + cardH;

    // Draw subtle connector line from card to word
    if (box) {
      const targetX = pageOffsetX + Number(box.x0) * pageW;
      const targetY = Number(box.y0) * pageH + ((Number(box.y1) - Number(box.y0)) * pageH) / 2;
      ctx.save();
      ctx.strokeStyle = "rgba(33, 118, 76, 0.32)";
      ctx.lineWidth = Math.max(1, 1.2 * scale);
      ctx.setLineDash([4 * scale, 4 * scale]);
      ctx.beginPath();
      ctx.moveTo(cardMarginX + cardW, placedY + Math.min(cardH / 2, 22 * scale));
      ctx.lineTo(targetX, targetY);
      ctx.stroke();
      ctx.restore();
    }

    // Draw margin card
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#d9d2c4";
    ctx.lineWidth = Math.max(1, 1.2 * scale);
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(cardMarginX, placedY, cardW, cardH, Math.round(8 * scale));
    } else {
      ctx.rect(cardMarginX, placedY, cardW, cardH);
    }
    ctx.fill();
    ctx.stroke();

    const wordIsRtl = isArabicText(wordText);
    ctx.fillStyle = "#184e35";
    ctx.font = `700 ${wordFontPx}px "Noto Naskh Arabic", Amiri, Inter, sans-serif`;
    ctx.direction = wordIsRtl ? "rtl" : "ltr";
    ctx.textAlign = wordIsRtl ? "right" : "left";
    ctx.textBaseline = "top";
    const wordX = wordIsRtl ? cardMarginX + cardW - cardPad : cardMarginX + cardPad;
    ctx.fillText(wordText, wordX, placedY + cardPad, cardW - cardPad * 2);

    const meaningIsRtl = isArabicText(label);
    ctx.fillStyle = "#26232f";
    ctx.font = `500 ${meaningFontPx}px "Noto Naskh Arabic", Inter, sans-serif`;
    ctx.direction = meaningIsRtl ? "rtl" : "ltr";
    ctx.textAlign = meaningIsRtl ? "right" : "left";
    const mX = meaningIsRtl ? cardMarginX + cardW - cardPad : cardMarginX + cardPad;
    const mStartY = placedY + cardPad + Math.round(wordFontPx * 1.45);
    meaningLines.forEach((line, idx) => {
      ctx.fillText(line, mX, mStartY + idx * lineGap, cardW - cardPad * 2);
    });
    ctx.restore();
  }
  ctx.restore();
}

async function canvasToJpegUint8Array(canvas, quality = 0.96) {
  if (typeof canvas.convertToBlob === "function") {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob) return new Uint8Array(await blob.arrayBuffer());
  }
  return dataUrlToUint8Array(canvas.toDataURL("image/jpeg", quality));
}

async function fetchServerPageImageForExport(pageNumber, targetWidth = 2100) {
  const pageSize = getPdfPageSize(pageNumber) || { width: 595.28, height: 841.89 };
  const scale = clampNumber(targetWidth / Math.max(1, pageSize.width), 1.0, 3.6);
  const url = `${PDF_SERVER_API}/${encodeURIComponent(state.serverPdfSession)}/page/${pageNumber}?scale=${encodeURIComponent(scale.toFixed(3))}`;
  const resp = await apiFetch(url, { cache: "force-cache" });
  if (!resp.ok) throw new Error(`Could not render page ${pageNumber} (${resp.status}).`);
  const blob = await resp.blob();
  if (typeof createImageBitmap === "function") {
    return { bitmap: await createImageBitmap(blob), close: (b) => b.close?.() };
  }
  const decoded = await decodeImageBlob(blob);
  return { bitmap: decoded.source, close: decoded.cleanup };
}

async function renderPdfJsPageOffscreenForExport(pageNumber, scratchCanvas, targetWidth = 2100) {
  const page = await state.pdfDocument.getPage(pageNumber);
  const unscaled = page.getViewport({ scale: 1 });
  const scale = clampNumber(targetWidth / Math.max(1, unscaled.width), 1.0, 3.6);
  const viewport = page.getViewport({ scale });
  const w = Math.max(1, Math.round(viewport.width));
  const h = Math.max(1, Math.round(viewport.height));
  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  const ctx = scratchCanvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  await page.render({ canvas: null, canvasContext: ctx, viewport }).promise;
  page.cleanup?.();
  return { width: w, height: h };
}

async function exportAnnotatedPdf() {
  if (!state.pdfBackend) {
    showToast("Open a PDF or notebook first.", { kind: "warning" });
    return;
  }
  const pageElements = [...els.pdfPages.querySelectorAll(".pdf-page")];
  if (!pageElements.length) return;

  const totalPages = pageElements.length;
  const EXPORT_PAGE_W = 2100;
  const jpegPages = new Array(totalPages);

  // Reuse 2 offscreen canvases across the entire export (zero DOM mutation, zero GC thrash)
  const workCanvas = document.createElement("canvas");
  const scratchCanvas = document.createElement("canvas");

  // 4-way parallel sliding prefetch for server-rendered PDFs (skips /text & DOM layers)
  const serverPrefetchMap = new Map();
  const SERVER_PREFETCH_WINDOW = 4;
  const queueServerPrefetch = (startIdx) => {
    if (state.pdfBackend !== "server" || !state.serverPdfSession) return;
    let queued = 0;
    for (let j = startIdx; j < totalPages && queued < SERVER_PREFETCH_WINDOW; j += 1) {
      const el = pageElements[j];
      if (el.classList.contains("blank-note-page")) continue;
      if (el.dataset.rendered === "true" && el.querySelector("canvas")) continue;
      const pNum = Number(el.dataset.pageNumber);
      if (!Number.isFinite(pNum) || serverPrefetchMap.has(pNum)) continue;
      serverPrefetchMap.set(pNum, fetchServerPageImageForExport(pNum, EXPORT_PAGE_W));
      queued += 1;
    }
  };

  showToast(`Exporting 0 / ${totalPages} (0%)…`, { persistent: true });
  let lastProgressAt = performance.now();

  try {
    queueServerPrefetch(0);

    for (let idx = 0; idx < totalPages; idx += 1) {
      queueServerPrefetch(idx + 1);
      const now = performance.now();
      if (idx === 0 || idx === totalPages - 1 || now - lastProgressAt > 180) {
        const pct = Math.round(((idx + 1) / totalPages) * 100);
        showToast(`Exporting ${idx + 1} / ${totalPages} (${pct}%)…`, { persistent: true });
        lastProgressAt = now;
        await new Promise((r) => setTimeout(r, 0));
      }

      const el = pageElements[idx];
      const isBlank = el.classList.contains("blank-note-page");
      let hasAnnotations = false;

      if (isBlank) {
        const blankId = el.dataset.blankId;
        const pageId = `b-${blankId}`;
        const blankPage = getBookBlankPages().find((p) => p.id === blankId) || { template: el.dataset.template || "blank", content: "" };
        const tpl = getBlankPageTemplate(blankPage);
        const refSize = getPdfPageSize(Number(blankPage.afterPage || 1)) || { width: 595.28, height: 841.89 };
        const blankH = Math.max(400, Math.round((refSize.height / Math.max(1, refSize.width)) * EXPORT_PAGE_W));

        if (workCanvas.width !== EXPORT_PAGE_W || workCanvas.height !== blankH) {
          workCanvas.width = EXPORT_PAGE_W;
          workCanvas.height = blankH;
        }
        renderBlankTemplateToCanvas(workCanvas, tpl, refSize.width, refSize.height);
        const ctx = workCanvas.getContext("2d", { alpha: false });

        const typedText = String(blankPage.content || "").trim();
        if (typedText) {
          hasAnnotations = true;
          ctx.save();
          ctx.fillStyle = "#1f1c26";
          ctx.font = '500 28px "Noto Naskh Arabic", "Noto Sans Arabic", Inter, sans-serif';
          const isRtl = isArabicText(typedText);
          ctx.direction = isRtl ? "rtl" : "ltr";
          ctx.textAlign = isRtl ? "right" : "left";
          ctx.textBaseline = "top";
          const tx = isRtl ? workCanvas.width - 84 : 84;
          typedText.split(/\r?\n/).forEach((line, li) => {
            ctx.fillText(line, tx, 92 + li * 54, workCanvas.width - 168);
          });
          ctx.restore();
        }

        const strokes = getPageStrokes(pageId);
        const notes = getPageTextNotes(pageId);
        if (strokes.length || notes.length) hasAnnotations = true;
        drawSvgItemsToCanvas(ctx, strokes, workCanvas.width, workCanvas.height);
        drawTextNotesToCanvas(ctx, notes, workCanvas.width, workCanvas.height);
      } else {
        const pageNumber = Number(el.dataset.pageNumber);
        const pageId = `p-${pageNumber}`;
        const strokes = getPageStrokes(pageId);
        const notes = getPageTextNotes(pageId);
        const pageMeanings = getSavedMeaningsForExportPage(pageNumber);
        hasAnnotations = Boolean(strokes.length || notes.length || pageMeanings.length);

        const domCanvas = el.dataset.rendered === "true" ? el.querySelector("canvas") : null;
        let srcDrawable = domCanvas && domCanvas.width >= EXPORT_PAGE_W * 0.9 ? domCanvas : null;
        let cleanupSrc = null;

        if (!srcDrawable) {
          if (state.pdfBackend === "server" && state.serverPdfSession) {
            const fetched = await (serverPrefetchMap.get(pageNumber) || fetchServerPageImageForExport(pageNumber, EXPORT_PAGE_W));
            serverPrefetchMap.delete(pageNumber);
            srcDrawable = fetched.bitmap;
            cleanupSrc = () => fetched.close(fetched.bitmap);
          } else if (state.pdfDocument) {
            await renderPdfJsPageOffscreenForExport(pageNumber, scratchCanvas, EXPORT_PAGE_W);
            srcDrawable = scratchCanvas;
          } else {
            await renderPdfPage(pageNumber, el);
            srcDrawable = el.querySelector("canvas");
          }
        }

        if (!srcDrawable) continue;

        const srcW = srcDrawable.width || EXPORT_PAGE_W;
        const srcH = srcDrawable.height || Math.round(EXPORT_PAGE_W * 1.414);
        const scaleDown = srcW > EXPORT_PAGE_W ? EXPORT_PAGE_W / srcW : 1;
        const pageW = Math.max(1, Math.round(srcW * scaleDown));
        const pageH = Math.max(1, Math.round(srcH * scaleDown));
        const marginW = pageMeanings.length ? Math.round(pageW * 0.3) : 0;

        if (workCanvas.width !== pageW + marginW || workCanvas.height !== pageH) {
          workCanvas.width = pageW + marginW;
          workCanvas.height = pageH;
        }
        const ctx = workCanvas.getContext("2d", { alpha: false });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
        ctx.drawImage(srcDrawable, marginW, 0, pageW, pageH);
        if (cleanupSrc) cleanupSrc();

        if (strokes.length || notes.length) {
          ctx.save();
          ctx.translate(marginW, 0);
          if (strokes.length) drawSvgItemsToCanvas(ctx, strokes, pageW, pageH);
          if (notes.length) drawTextNotesToCanvas(ctx, notes, pageW, pageH);
          ctx.restore();
        }
        if (pageMeanings.length) {
          drawSavedMeaningsToCanvas(ctx, pageMeanings, marginW, pageW, pageH, marginW);
        }
      }

      const jpegBytes = await canvasToJpegUint8Array(workCanvas, 0.96);
      jpegPages[idx] = {
        jpegBytes,
        widthPx: workCanvas.width,
        heightPx: workCanvas.height,
      };
    }

    workCanvas.width = 1;
    workCanvas.height = 1;
    scratchCanvas.width = 1;
    scratchCanvas.height = 1;
    const finalJpegPages = jpegPages.filter(Boolean);
    if (!finalJpegPages.length) throw new Error("No pages were available to export.");
    const pdfBytes = buildJpegPagesPdfBytes(finalJpegPages);
    const baseName = (state.pdfFile?.name || "mutalaah-notebook").replace(/\.pdf$/i, "");
    const suggestedName = `${baseName}-exported.pdf`;

    if (typeof window.showSaveFilePicker === "function") {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: "PDF Document", accept: { "application/pdf": [".pdf"] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(pdfBytes);
        await writable.close();
        showToast(`Saved ${suggestedName} to disk!`, { kind: "success" });
        return;
      } catch (err) {
        if (err?.name === "AbortError") {
          hideToast();
          return;
        }
      }
    }

    downloadBlob(suggestedName, "application/pdf", pdfBytes);
    showToast(`Exported ${suggestedName}`, { kind: "success" });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not export PDF.", { duration: 5000, kind: "error" });
  }
}

els.drawExportPdfButton?.addEventListener("click", () => void exportAnnotatedPdf());
els.exportPdfButton?.addEventListener("click", () => void exportAnnotatedPdf());


/* === v27: Redo, Fill/Dash, Custom Color, Arabic Font Studio Controls === */
els.drawRedoButton?.addEventListener("click", () => {
  const pageId = state.lastDrawnPageId || `p-${state.currentPage || 1}`;
  const stack = state.redoStacks?.[pageId];
  if (!stack || !stack.length) {
    showToast("Nothing to redo on this page.");
    return;
  }
  const restored = stack.pop();
  setPageStrokes(pageId, [...getPageStrokes(pageId), restored]);
  const container = findDrawContainerByPageId(pageId);
  if (container) renderDrawLayerForPage(pageId, container);
});

els.drawFillToggle?.addEventListener("click", () => {
  state.drawFillShapes = !state.drawFillShapes;
  syncDrawModeUi();
});

els.drawDashedToggle?.addEventListener("click", () => {
  state.drawDashedShapes = !state.drawDashedShapes;
  syncDrawModeUi();
});

els.drawCustomColorInput?.addEventListener("input", () => {
  state.drawColor = els.drawCustomColorInput.value || "#1e293b";
  if (state.drawTool === "eraser") state.drawTool = "pen";
  applyColorToActiveTextNote(state.drawColor);
  syncDrawModeUi();
});

function applyNotebookTypographyPreference() {
  document.querySelectorAll(".blank-page-textarea").forEach((ta) => {
    ta.style.fontFamily = `"${state.drawFontFamily}", "Noto Naskh Arabic", Inter, sans-serif`;
    ta.style.fontSize = `${state.drawFontSize}px`;
    ta.style.fontWeight = String(state.drawFontWeight);
  });
}

els.drawFontFamilySelect?.addEventListener("change", () => {
  state.drawFontFamily = els.drawFontFamilySelect.value || "Noto Naskh Arabic";
  storageSet("captionReader.drawFontFamily", state.drawFontFamily);
  applyNotebookTypographyPreference();
});

els.drawFontSizeSelect?.addEventListener("change", () => {
  state.drawFontSize = Number(els.drawFontSizeSelect.value || 18);
  storageSet("captionReader.drawFontSize", String(state.drawFontSize));
  applyNotebookTypographyPreference();
});

els.drawFontWeightSelect?.addEventListener("change", () => {
  state.drawFontWeight = Number(els.drawFontWeightSelect.value || 600);
  storageSet("captionReader.drawFontWeight", String(state.drawFontWeight));
  applyNotebookTypographyPreference();
});

// (Typography restored in bootstrapMutalaahApp())

// (Undo/Redo handled in unified v36 keyboard handler)



/* === v28: Arabic Calligraphy Studio (Nib Angle, Practice Guides, Harakat, Kashida & Stamps) === */
document.addEventListener("focusin", (event) => {
  const el = event.target;
  if (el instanceof HTMLElement && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "INPUT")) {
    state.lastFocusedEditable = el;
  }
});

els.qalamAngleSelect?.addEventListener("change", () => {
  state.qalamAngle = Number(els.qalamAngleSelect.value || 38);
  storageSet("captionReader.qalamAngle", String(state.qalamAngle));
  state.drawTool = "qalam";
  syncDrawModeUi();
});

els.calligraphyGuidesToggle?.addEventListener("click", () => {
  state.calligraphyGuides = !state.calligraphyGuides;
  els.readerScreen.classList.toggle("calligraphy-guides-on", state.calligraphyGuides);
  els.calligraphyGuidesToggle.classList.toggle("is-active", state.calligraphyGuides);
  els.calligraphyGuidesToggle.setAttribute("aria-pressed", String(state.calligraphyGuides));
});

els.tashkeelBarToggle?.addEventListener("click", () => {
  state.tashkeelOpen = !state.tashkeelOpen;
  syncDrawSections();
  syncDrawDockLayout();
});

function insertTextIntoFocusedOrNewNote(str, { isStamp = false } = {}) {
  const target = state.lastFocusedEditable;
  if (target && document.contains(target) && (target.isContentEditable || target.tagName === "TEXTAREA" || target.tagName === "INPUT")) {
    target.focus();
    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      target.value = target.value.slice(0, start) + str + target.value.slice(end);
      target.selectionStart = target.selectionEnd = start + str.length;
      target.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    if (document.execCommand) {
      document.execCommand("insertText", false, str);
      return;
    }
  }

  // If no text box is focused and user clicked a Calligraphic Stamp, place it directly on the current page!
  if (isStamp && state.pdfBackend) {
    const pageId = state.lastDrawnPageId || `p-${state.currentPage || 1}`;
    const note = {
      id: `tn-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      x: 34,
      y: 12,
      w: 32,
      fontFamily: "Amiri",
      fontSize: 34,
      fontWeight: 700,
      text: str,
    };
    setPageTextNotes(pageId, [...getPageTextNotes(pageId), note]);
    const container = findDrawContainerByPageId(pageId);
    if (container) renderTextNotesForPage(pageId, container);
    showToast(`Placed ${str} on page.`, { duration: 1500 });
  } else {
    showToast("Click inside a Text box or Blank page first to insert Harakat.", { kind: "warning" });
  }
}

els.tashkeelRow?.querySelectorAll("[data-insert-char]").forEach((btn) => {
  btn.addEventListener("pointerdown", (e) => e.preventDefault());
  btn.addEventListener("click", () => {
    insertTextIntoFocusedOrNewNote(btn.dataset.insertChar || "", { isStamp: false });
  });
});

els.tashkeelRow?.querySelectorAll("[data-insert-stamp]").forEach((btn) => {
  btn.addEventListener("pointerdown", (e) => e.preventDefault());
  btn.addEventListener("click", () => {
    insertTextIntoFocusedOrNewNote(btn.dataset.insertStamp || "", { isStamp: true });
  });
});

// (Qalam angle restored in bootstrapMutalaahApp())


/* === v29: Sleek Draw Studio Row Toggle === */
document.querySelector("#drawStudioToggle")?.addEventListener("click", () => {
  state.studioOpen = !state.studioOpen;
  syncDrawSections();
  syncDrawDockLayout();
});

/* === v30/v31: Merge Text Block Back Into Page on Outside Click === */
function finishEditingTextNotes() {
  if (!state.editingTextNoteId) return;
  document.querySelectorAll(".pdf-text-note.is-editing").forEach((box) => {
    const contentEl = box.querySelector(".pdf-text-note-content");
    const textVal = (contentEl?.innerText || "").trim();
    box.classList.remove("is-editing");
    if (contentEl) {
      contentEl.contentEditable = "false";
      contentEl.blur();
    }
    // If left completely empty, remove the empty note cleanly
    if (!textVal && box.dataset.noteId) {
      const pageEl = box.closest(".pdf-page");
      const svg = pageEl?.querySelector(":scope > .draw-layer");
      const pid = svg?.dataset.drawPageId;
      if (pid) {
        setPageTextNotes(pid, getPageTextNotes(pid).filter((n) => n.id !== box.dataset.noteId));
        box.remove();
      }
    }
  });
  state.editingTextNoteId = null;
}

document.addEventListener("pointerdown", (event) => {
  if (!state.editingTextNoteId) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest(".pdf-text-note.is-editing") || target.closest("#drawToolbar") || target.closest("#colorWheelPopover")) return;
  finishEditingTextNotes();
});


/* === Gilaf / Artisanal Bookbinding Studio (غلاف) === */
function makeShamsaSvg(cx, cy, rOuter, rInner, points) {
  let pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = (i * Math.PI) / points - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

const GILAF_COVERS = [
  {
    id: "emerald-gold",
    name: "Qurtuba",
    ar: "القرطبي",
    motif: "shamsa",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.58" stroke-width="1.2"/>
      <rect x="29" y="19" width="152" height="242" rx="2" fill="none" stroke="currentColor" stroke-opacity="0.34" stroke-width="0.8"/>
      <path d="M29,42 C38,42 46,34 46,19 M181,42 C172,42 164,34 164,19 M29,238 C38,238 46,246 46,261 M181,238 C172,238 164,246 164,261" fill="none" stroke="currentColor" stroke-opacity="0.62" stroke-width="1.1"/>
      <path d="M29,34 Q39,34 39,19 M181,34 Q171,34 171,19 M29,246 Q39,246 39,261 M181,246 Q171,246 171,261" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="0.8"/>
      <polygon points="${makeShamsaSvg(105, 84, 34, 23, 12)}" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-opacity="0.72" stroke-width="1"/>
      <polygon points="${makeShamsaSvg(105, 84, 24, 15, 12)}" fill="none" stroke="currentColor" stroke-opacity="0.48" stroke-width="0.8"/>
      <circle cx="105" cy="84" r="10" fill="none" stroke="currentColor" stroke-opacity="0.65" stroke-width="0.9"/>
      <circle cx="105" cy="84" r="3" fill="currentColor" fill-opacity="0.78"/>
      <path d="M105,40 L109,46 L105,50 L101,46 Z M105,118 L109,122 L105,128 L101,122 Z" fill="currentColor" fill-opacity="0.62"/>
      <path d="M65,232 Q105,222 145,232 Q105,242 65,232 Z" fill="none" stroke="currentColor" stroke-opacity="0.42" stroke-width="0.9"/>
    </svg>`,
  },
  {
    id: "andalus-navy",
    name: "Andalus",
    ar: "الأندلسي",
    motif: "arch",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.52" stroke-width="1.2"/>
      <path d="M40,254 V108 C40,62 68,34 105,26 C142,34 170,62 170,108 V254 Z" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-opacity="0.68" stroke-width="1.2"/>
      <path d="M47,248 V110 C47,70 72,44 105,36 C138,44 163,70 163,110 V248 Z" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-width="0.8" stroke-dasharray="3 2"/>
      <line x1="105" y1="36" x2="105" y2="62" stroke="currentColor" stroke-opacity="0.58" stroke-width="0.9"/>
      <path d="M97,74 C97,65 105,60 105,60 C105,60 113,65 113,74 C113,82 105,88 105,88 C105,88 97,82 97,74 Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-opacity="0.78" stroke-width="1"/>
      <circle cx="105" cy="74" r="3" fill="currentColor" fill-opacity="0.8"/>
      <circle cx="44" cy="34" r="5" fill="none" stroke="currentColor" stroke-opacity="0.48" stroke-width="0.9"/>
      <circle cx="166" cy="34" r="5" fill="none" stroke="currentColor" stroke-opacity="0.48" stroke-width="0.9"/>
      <polygon points="${makeShamsaSvg(105, 224, 13, 7, 8)}" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="0.85"/>
    </svg>`,
  },
  {
    id: "mushaf-crimson",
    name: "Ottoman",
    ar: "العثماني",
    motif: "rosette",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.2"/>
      <rect x="30" y="20" width="150" height="240" rx="2" fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-width="0.8"/>
      <path d="M30,20 L54,20 L30,44 Z M180,20 L156,20 L180,44 Z M30,260 L54,260 L30,236 Z M180,260 L156,260 L180,236 Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-opacity="0.55" stroke-width="0.9"/>
      <path d="M105,36 C118,52 132,64 132,84 C132,104 118,116 105,132 C92,116 78,104 78,84 C78,64 92,52 105,36 Z" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.1"/>
      <polygon points="${makeShamsaSvg(105, 84, 18, 10, 8)}" fill="none" stroke="currentColor" stroke-opacity="0.65" stroke-width="0.9"/>
      <circle cx="105" cy="84" r="4" fill="currentColor" fill-opacity="0.75"/>
      <path d="M105,24 L109,30 L105,35 L101,30 Z M105,222 L111,232 L105,242 L99,232 Z" fill="currentColor" fill-opacity="0.58"/>
    </svg>`,
  },
  {
    id: "parchment-naskh",
    name: "Damascus",
    ar: "مخطوطة",
    motif: "manuscript",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="3" fill="none" stroke="currentColor" stroke-opacity="0.58" stroke-width="1.4"/>
      <rect x="29" y="19" width="152" height="242" rx="2" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.7"/>
      <rect x="33" y="23" width="144" height="234" rx="1" fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-width="0.7"/>
      <path d="M52,58 H158 M64,64 H146" stroke="currentColor" stroke-opacity="0.42" stroke-width="0.9"/>
      <polygon points="${makeShamsaSvg(105, 86, 22, 14, 8)}" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-opacity="0.62" stroke-width="1"/>
      <circle cx="105" cy="86" r="6" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="0.8"/>
      <path d="M52,226 H158 M68,232 H142" stroke="currentColor" stroke-opacity="0.42" stroke-width="0.9"/>
      <circle cx="38" cy="28" r="3" fill="currentColor" fill-opacity="0.4"/>
      <circle cx="172" cy="28" r="3" fill="currentColor" fill-opacity="0.4"/>
      <circle cx="38" cy="252" r="3" fill="currentColor" fill-opacity="0.4"/>
      <circle cx="172" cy="252" r="3" fill="currentColor" fill-opacity="0.4"/>
    </svg>`,
  },
  {
    id: "obsidian-gilt",
    name: "Obsidian",
    ar: "مُذهَّب",
    motif: "foil",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="25" y="15" width="160" height="250" rx="3" fill="none" stroke="currentColor" stroke-opacity="0.65" stroke-width="1"/>
      <path d="M34,24 H176 V256 H34 Z" fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-width="0.7"/>
      <path d="M25,44 L54,15 M185,44 L156,15 M25,236 L54,265 M185,236 L156,265" stroke="currentColor" stroke-opacity="0.55" stroke-width="0.9"/>
      <polygon points="${makeShamsaSvg(105, 84, 30, 14, 8)}" fill="none" stroke="currentColor" stroke-opacity="0.78" stroke-width="1.1"/>
      <rect x="91" y="70" width="28" height="28" transform="rotate(45 105 84)" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-opacity="0.6" stroke-width="0.9"/>
      <line x1="58" y1="230" x2="152" y2="230" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.9"/>
      <polygon points="105,224 111,230 105,236 99,230" fill="currentColor" fill-opacity="0.7"/>
    </svg>`,
  },
  {
    id: "kashmir-walnut",
    name: "Kashmir",
    ar: "كشميري",
    motif: "walnut",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="5" fill="none" stroke="currentColor" stroke-opacity="0.52" stroke-width="1.2"/>
      <rect x="30" y="20" width="150" height="240" rx="3" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="0.8"/>
      <path d="M105,44 C122,58 128,74 126,90 C124,104 115,114 105,114 C95,114 86,104 84,90 C82,74 88,58 105,44 Z" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.1"/>
      <path d="M105,58 C113,68 116,78 114,88 C112,96 108,101 105,101 C102,101 98,96 96,88 C94,78 97,68 105,58 Z" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="0.8"/>
      <path d="M105,66 V100" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.8"/>
      <path d="M36,42 C36,28 48,26 56,26 M174,42 C174,28 162,26 154,26 M36,238 C36,252 48,254 56,254 M174,238 C174,252 162,254 154,254" fill="none" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.2"/>
      <path d="M74,230 Q105,218 136,230" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1"/>
    </svg>`,
  },
  {
    id: "samarkand-teal",
    name: "Samarkand",
    ar: "سمرقندي",
    motif: "tile",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.56" stroke-width="1.2"/>
      <polygon points="40,22 170,22 178,30 178,250 170,258 40,258 32,250 32,30" fill="none" stroke="currentColor" stroke-opacity="0.38" stroke-width="0.9"/>
      <polygon points="${makeShamsaSvg(105, 84, 34, 21, 10)}" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-opacity="0.72" stroke-width="1"/>
      <polygon points="${makeShamsaSvg(105, 84, 19, 11, 10)}" fill="none" stroke="currentColor" stroke-opacity="0.58" stroke-width="0.85"/>
      <circle cx="105" cy="84" r="5" fill="currentColor" fill-opacity="0.68"/>
      <polygon points="${makeShamsaSvg(105, 228, 12, 6, 8)}" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="0.9"/>
    </svg>`,
  },
  {
    id: "sage-linen",
    name: "Sage Linen",
    ar: "كتّان",
    motif: "linen",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <line x1="28" y1="16" x2="28" y2="264" stroke="currentColor" stroke-opacity="0.38" stroke-width="1" stroke-dasharray="4 4"/>
      <rect x="36" y="20" width="144" height="240" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="1"/>
      <circle cx="108" cy="84" r="24" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-opacity="0.56" stroke-width="1"/>
      <circle cx="108" cy="84" r="15" fill="none" stroke="currentColor" stroke-opacity="0.38" stroke-width="0.8"/>
      <path d="M108,60 V108 M84,84 H132" stroke="currentColor" stroke-opacity="0.3" stroke-width="0.8"/>
      <circle cx="108" cy="84" r="4" fill="currentColor" fill-opacity="0.68"/>
    </svg>`,
  },
  {
    id: "terracotta-arch",
    name: "Alhambra",
    ar: "الحمراء",
    motif: "alhambra",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="14" width="162" height="252" rx="4" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.2"/>
      <path d="M36,256 V96 Q36,36 105,24 Q174,36 174,96 V256 Z" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-opacity="0.62" stroke-width="1.1"/>
      <polygon points="${makeShamsaSvg(105, 82, 24, 13, 8)}" fill="none" stroke="currentColor" stroke-opacity="0.72" stroke-width="1"/>
      <circle cx="105" cy="82" r="5" fill="currentColor" fill-opacity="0.65"/>
      <path d="M62,232 H148" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.9"/>
    </svg>`,
  },
  {
    id: "ivory-minimal",
    name: "Ivory Cloth",
    ar: "عاجي",
    motif: "ivory",
    artSvg: `<svg class="gilaf-art-svg" viewBox="0 0 200 280" preserveAspectRatio="none" aria-hidden="true">
      <rect x="34" y="22" width="146" height="236" rx="2" fill="none" stroke="currentColor" stroke-opacity="0.24" stroke-width="0.9"/>
      <line x1="68" y1="68" x2="146" y2="68" stroke="currentColor" stroke-opacity="0.42" stroke-width="1"/>
      <polygon points="107,56 113,62 107,68 101,62" fill="currentColor" fill-opacity="0.55"/>
      <line x1="78" y1="224" x2="136" y2="224" stroke="currentColor" stroke-opacity="0.36" stroke-width="0.9"/>
    </svg>`,
  },
];

let selectedNotebookCover = "emerald-gold";
let editingCoverBookId = null;

function getGilafMeta(coverId) {
  return GILAF_COVERS.find((c) => c.id === coverId) || null;
}

function buildGilafCoverElement(coverStyle, title = "", { mini = false } = {}) {
  const meta = getGilafMeta(coverStyle);
  const el = document.createElement("div");
  el.className = "book-gilaf" + (mini ? " is-mini" : "");
  el.dataset.cover = meta ? meta.id : "pdf-thumb";

  const spine = document.createElement("span");
  spine.className = "gilaf-spine";
  spine.innerHTML = '<i class="spine-band"></i><i class="spine-band"></i><i class="spine-band"></i><i class="spine-band"></i>';

  const texture = document.createElement("span");
  texture.className = "gilaf-texture";

  const sheen = document.createElement("span");
  sheen.className = "gilaf-sheen";

  el.append(spine, texture, sheen);

  if (meta?.artSvg) {
    const artWrap = document.createElement("div");
    artWrap.className = "gilaf-art-wrap";
    artWrap.innerHTML = meta.artSvg;
    el.appendChild(artWrap);
  } else {
    const fallback = document.createElement("div");
    fallback.className = "gilaf-fallback-icon";
    fallback.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 2.75h8l4 4V21.25H6z"/><path d="M14 2.75v4h4"/></svg>';
    el.appendChild(fallback);
  }

  if (!mini) {
    const cartouche = document.createElement("div");
    cartouche.className = "gilaf-cartouche";
    const titleEl = document.createElement("div");
    titleEl.className = "gilaf-title";
    setDirectionalText(titleEl, title || "Untitled");
    cartouche.appendChild(titleEl);
    el.appendChild(cartouche);

    const footer = document.createElement("div");
    footer.className = "gilaf-footer";
    footer.textContent = meta?.ar || "مطالعة";
    el.appendChild(footer);
  }

  return el;
}

function renderCoverPickerGrid(container, { selectedId = "emerald-gold", includePdfDefault = false, onSelect }) {
  if (!container) return;
  container.replaceChildren();

  const isAr = state.uiLang === "ar" || state.uiLang === "ur";
  const pdf1Label = state.uiLang === "ur" ? "کتاب کا صفحہ 1" : (state.uiLang === "ar" ? "صفحة الكتاب" : "PDF Page 1");
  const plainLabel = state.uiLang === "ur" ? "بغیر غلاف" : (state.uiLang === "ar" ? "بلا غلاف" : "Plain Page");
  const options = includePdfDefault
    ? [{ id: "", name: "PDF Page 1", ar: pdf1Label }, ...GILAF_COVERS]
    : [...GILAF_COVERS, { id: "", name: "Plain Page", ar: plainLabel }];

  for (const item of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cover-option-btn" + (selectedId === item.id ? " is-active" : "");
    btn.dataset.coverOption = item.id;

    const previewWrap = document.createElement("div");
    previewWrap.className = "cover-swatch-preview";
    previewWrap.appendChild(buildGilafCoverElement(item.id || "pdf-thumb", "", { mini: true }));

    const label = document.createElement("strong");
    label.textContent = isAr ? item.ar : item.name;

    btn.append(previewWrap, label);
    btn.addEventListener("click", () => {
      container.querySelectorAll(".cover-option-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      onSelect(item.id);
    });
    container.appendChild(btn);
  }
}

const coverPickerEls = {
  backdrop: document.querySelector("#coverPickerBackdrop"),
  panel: document.querySelector("#coverPickerPanel"),
  closeBtn: document.querySelector("#closeCoverPickerButton"),
  titleEl: document.querySelector("#coverPickerBookTitle"),
  existingGrid: document.querySelector("#existingCoverGrid"),
  notebookGrid: document.querySelector("#notebookCoverGrid"),
};

function openCoverPickerModal(book) {
  if (!coverPickerEls.backdrop || !coverPickerEls.panel || !book) return;
  editingCoverBookId = book.id;
  if (coverPickerEls.titleEl) {
    coverPickerEls.titleEl.textContent = book.title || book.pdfName || "Book";
  }
  renderCoverPickerGrid(coverPickerEls.existingGrid, {
    selectedId: book.coverStyle || "",
    includePdfDefault: true,
    onSelect: async (coverId) => {
      if (!editingCoverBookId) return;
      await updateBookProgress(editingCoverBookId, { coverStyle: coverId }).catch(() => {});
      closeCoverPickerModal();
      await renderLibrary();
      showToast(coverId ? "تم تحديث الغلاف" : "تم اختيار صفحة الكتاب", { duration: 1800 });
    },
  });
  coverPickerEls.backdrop.classList.remove("is-hidden");
  coverPickerEls.backdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => coverPickerEls.panel.classList.add("is-open"));
}

function closeCoverPickerModal() {
  if (!coverPickerEls.backdrop || !coverPickerEls.panel) return;
  editingCoverBookId = null;
  coverPickerEls.panel.classList.remove("is-open");
  window.setTimeout(() => {
    coverPickerEls.backdrop.classList.add("is-hidden");
    coverPickerEls.backdrop.setAttribute("aria-hidden", "true");
  }, 160);
}

coverPickerEls.closeBtn?.addEventListener("click", closeCoverPickerModal);
coverPickerEls.backdrop?.addEventListener("click", (event) => {
  if (event.target === coverPickerEls.backdrop) closeCoverPickerModal();
});

// (Cover picker grid rendered in bootstrapMutalaahApp())


/* === v34: Multi-Language Engine (Arabic Default, English, Urdu) & Theme Studio === */
const UI_STRINGS = {
  ar: {
    dir: "rtl",
    appTitle: "مطالعة",
    appSubtitle: "المكتبة والدروس الصوتية والمفردات",
    pageTitle: "مطالعة — المكتبة والدروس الصوتية والمفردات",
    shelfTitle: "المكتبة",
    emptyTitle: "مكتبتك هادئة وفارغة",
    emptySubtitle: "افتح كتاب PDF أو أنشئ دفتراً جديداً، وأرفق الدروس الصوتية والترجمة في أي وقت.",
    openPdf: "فتح ملف PDF",
    newNotebook: "دفتر جديد",
    addPdf: "إضافة PDF",
    quranSpaceBtn: "القرآن الكريم",
    appearanceEyebrow: "المظهر والسمات",
    themesTitle: "سمات التطبيق",
    settingsAppearance: "اللغة والمظهر",
    uiLanguageLabel: "لغة الواجهة",
    uiLanguageDesc: "تغيير لغة القوائم واتجاه التطبيق",
    chooseTheme: "اختيار سمة",
    settingsVocab: "البحث اللغوي",
    wordLookup: "معجم",
    sentenceShort: "جملة",
    boxShort: "مربع",
    wordLookupMenu: "بحث كلمة",
    sentenceLookupMenu: "تحليل جملة",
    boxExplainMenu: "شرح مربع",
    draw: "رسم",
    viewLabel: "العرض",
    viewSingle: "صفحة مفردة",
    viewSpread: "صفحتان متقابلتان",
    viewFlowV: "ورقة متصلة عمودياً",
    viewFlowH: "ورقة متصلة أفقياً",
    tashkil: "تشكيل",
    meanings: "إظهار المعاني",
    addPageShort: "+ صفحة",
    myDictionary: "معجمي",
    fawaid: "الفوائد",
    bookmarks: "العلامات",
    fullscreenShort: "ملء الشاشة",
    // New Notebook & Cover modals
    nbEyebrow: "استوديو الإنشاء",
    nbHeading: "دفتر جديد أو ملف PDF فارغ",
    nbTitleLabel: "العنوان",
    nbTitlePlaceholder: "مثلاً: فوائد النحو، رسوم، يوميات الدراسة",
    nbPageStyle: "نمط الصفحة",
    tplBlank: "فارغ",
    tplBlankDesc: "رسم وتخطيط",
    tplLined: "مسطّر",
    tplLinedDesc: "كتابة وملاحظات",
    tplGrid: "منقّط",
    tplGridDesc: "رسوم وتشجير",
    nbCoverLabel: "الغلاف",
    nbStartingPages: "عدد الصفحات",
    pages1: "صفحة واحدة",
    pages3: "3 صفحات",
    pages5: "5 صفحات",
    pages10: "10 صفحات",
    nbStartIn: "البدء في وضع",
    nbStartDraw: "وضع الرسم والكتابة",
    nbStartRead: "العرض العادي",
    nbCreateOpen: "إنشاء وفتح",
    coverEyebrow: "استوديو التجليد",
    coverHeading: "اختر غلاف الكتاب",
    // Draw toolbar
    dtDraw: "رسم",
    dtScroll: "تمرير",
    dtPen: "قلم",
    dtQalam: "قلم خط",
    dtHighlight: "تظليل",
    dtText: "نص",
    dtEraser: "ممحاة",
    dtLasso: "تحديد ذكي",
    dtStudioClosed: "أدوات ▾",
    dtStudioOpen: "أدوات ▴",
    dtAddPage: "+صفحة",
    dtLine: "خط",
    dtArrow: "سهم",
    dtRect: "مستطيل",
    dtCircle: "دائرة",
    dtTri: "مثلث",
    dtDia: "معين",
    dtStar: "نجمة",
    dtStraight: "مستقيم",
    dtFill: "تعبئة",
    dtDash: "متقطع",
    dtGuides: "أسطر الخط",
    fwRegular: "عادي",
    fwMedium: "متوسط",
    fwSemiBold: "نصف عريض",
    fwBold: "عريض",
    dtClear: "مسح",
    dtHarakat: "الحركات:",
    dtStamps: "الزخارف:",
    // Navigation & status
    navEyebrow: "التنقل",
    jumpToPage: "الانتقال إلى صفحة",
    pageNumPlaceholder: "رقم الصفحة",
    goBtn: "انتقال",
    loadingDoc: "جارٍ تحميل المستند…",
    pressPlay: "اضغط تشغيل للبدء.",
    // Settings panel
    settingsEyebrow: "تفضيلات القارئ",
    settingsHeading: "الإعدادات",
    setMediaSection: "ملفات الكتاب والترجمة",
    setVideoAudio: "فيديو / صوت",
    noneAttached: "غير مرفق",
    attachBtn: "إرفاق",
    replaceBtn: "استبدال",
    reconnectBtn: "إعادة الربط",
    clickReconnect: "اضغط لإعادة الربط",
    removeBtn: "إزالة",
    cuesUnit: "سطر",
    setSrtSubtitles: "ترجمة SRT",
    setCaptionsSection: "الترجمة والتشغيل",
    setFontSize: "حجم الخط",
    setFontSizeDesc: "حجم نص الترجمة",
    setBgOpacity: "شفافية الخلفية",
    setBgOpacityDesc: "درجة شفافية لوحة الترجمة",
    setCaptionWidth: "عرض الترجمة",
    setCaptionWidthDesc: "أقصى عرض للوحة الترجمة",
    setSubDelay: "تأخير الترجمة",
    setSubDelayDesc: "القيم الموجبة تعرض الترجمة لاحقاً",
    setCueTiming: "عرض التوقيت",
    setCueTimingDesc: "إظهار أوقات ملف SRT",
    setHoldSub: "تثبيت الترجمة حتى التالية",
    setHoldSubDesc: "إبقاء آخر سطر ظاهراً أثناء التوقفات لتسهيل القراءة",
    setAutoPause: "إيقاف تلقائي بعد كل سطر",
    setAutoPauseDesc: "إيقاف التشغيل بعد كل جملة؛ اضغط المسافة للمتابعة",
    setLookupProvider: "مصدر البحث",
    setLookupProviderDesc: "استخدام المعجم المحلي أو القاموس الحر أو Mutalaah AI",
    optSmartFallback: "ذكي تلقائي",
    optLocalOnly: "محلي فقط",
    optGeminiOnly: "Mutalaah AI فقط",
    setDocLang: "لغة الكتاب",
    setDocLangDesc: "توجّه التحليل والنطق وإعدادات اللغة العربية",
    setArabicDialect: "لهجة / أسلوب هذا الكتاب",
    setArabicDialectDesc: "تُحفظ لكل كتاب — تساعد الذكاء على فهم العامية الشامية والمصرية والتراثية وأسماء الأعلام",
    setTextDir: "اتجاه النص",
    setTextDirDesc: "يكتشف العربية تلقائياً ويضبط الاتجاه من اليمين لليسار",
    optAuto: "تلقائي",
    optRtl: "من اليمين إلى اليسار",
    optLtr: "من اليسار إلى اليمين",
    setWordMethod: "طريقة تحديد الكلمات",
    setWordMethodDesc: "يمسح الصفحة مرة واحدة ويحفظ مواقع الكلمات ليكون النقر فورياً",
    optPageOcr: "خريطة الصفحة (موصى به للعربية المصورة)",
    optAutoOcr: "تلقائي: خريطة الصفحة ← نص PDF ← مسح عند النقر",
    optNativeOcr: "نص PDF المدمج فقط",
    optTapOcr: "المسح التقليدي عند كل نقرة",
    setPageOcrProv: "مزوّد مسح الصفحة (OCR)",
    setPageOcrProvDesc: "يعمل مرة واحدة لكل صفحة ويعيد النص ومواقع الكلمات بدقة",
    optAutoGoogle: "التعرّف التلقائي",
    btnCheckPageOcr: "فحص مسح الصفحة",
    btnRescanPage: "إعادة مسح الصفحة الحالية",
    setTransLang: "لغة الترجمة",
    setTransLangDesc: "اللغة المحفوظة مع كل كلمة في المعجم",
    setLowConf: "إعادة قراءة الكلمات منخفضة الدقة",
    setLowConfDesc: "يُستخدم فقط بعد تحديد موقع الكلمة بدقة من مسح الصفحة",
    optNoReread: "عدم إعادة القراءة (الأسرع)",
    optSmartReread: "ذكي: نقطة ← Mutalaah AI ← نتيجة الصفحة",
    optNuqtaOnly: "نقطة المحلي فقط",
    optGeminiVision: "Mutalaah AI فقط",
    optLegacyOcr: "المسح التقليدي بالمتصفح",
    setNuqtaModel: "نموذج نقطة المحلي",
    setNuqtaModelDesc: "يعمل محلياً عبر Ollama بخصوصية كاملة بعد التنزيل",
    btnCheckNuqta: "فحص نقطة",
    setLegacyOcrLang: "لغة المسح الاحتياطي",
    setLegacyOcrLangDesc: "تُستخدم عند الرجوع إلى Tesseract.js",
    setGeminiKey: "مفتاح الوصول إلى الذكاء الاصطناعي",
    setGeminiKeyDesc: "اختياري؛ يُحفظ لهذه الجلسة فقط",
    pasteApiKey: "ألصق مفتاح API",
    showBtn: "إظهار",
    hideBtn: "إخفاء",
    setGeminiModel: "نموذج Mutalaah AI",
    setGeminiModelDesc: "يمكنك تغييره إلى نموذج آخر مدعوم في حسابك",
    btnTestGemini: "اختبار اتصال Mutalaah AI",
    setPauseLookup: "إيقاف الصوت عند البحث",
    setPauseLookupDesc: "استئناف التشغيل يدوياً بعد إغلاق نافذة الكلمة",
    setPrefetchNext5: "تجهيز معاني الـ 5 صفحات القادمة تلقائياً",
    setPrefetchNext5Desc: "استخراج خريطة الكلمات وتحميل المعاني لـ 5 صفحات تالية واحدة تلو الأخرى في الخلفية",
    arabicReadyNote: "للكتب العربية المصوّرة، يمسح النظام الصفحة مرة واحدة ويحفظ إحداثيات كل كلمة محلياً لتصبح النقرات التالية فورية.",
    setExportsSection: "التصدير والنسخ الاحتياطي",
    setExportPdf: "تصدير الدفتر / PDF",
    setExportPdfDesc: "حفظ ملف PDF مع الرسوم والملاحظات والصفحات المضافة",
    btnExportPdf: "تصدير .pdf",
    setObsidian: "تصدير Obsidian Markdown",
    setObsidianDesc: "الفوائد والمعجم وصفحات الدفتر والعلامات",
    btnExportMd: "تصدير .md",
    setBackupRestore: "نسخة احتياطية كاملة",
    setBackupRestoreDesc: "جميع الفوائد والكلمات والرسوم والصفحات والتوقيتات",
    btnBackup: "نسخ احتياطي",
    btnRestore: "استعادة",
    securityNote: "قد تُرسل النصوص المحددة أو صور الصفحات إلى خدمات معالجة خارجية. لا تُعرض مفاتيح الخادم في القارئ.",
    // Dictionary panel
    dictEyebrow: "المفردات الشخصية",
    dictHeading: "معجمي",
    dictSearchPlaceholder: "ابحث في الكلمات المحفوظة…",
    optCurrentBook: "الكتاب الحالي",
    optAllBooks: "كل الكتب",
    optStarred: "المميزة بنجمة",
    optVerbs: "الأفعال",
    optQuranWords: "القرآن الكريم",
    optArabicWords: "الكلمات العربية",
    dictEmptyTitle: "لا توجد كلمات محفوظة بعد",
    dictEmptyDesc: "فعّل بحث الكلمات (L)، واضغط على أي كلمة في الكتاب لإضافتها إلى معجمك.",
    dictNoMatchTitle: "لا توجد كلمات مطابقة",
    dictNoMatchDesc: "جرّب كلمة بحث أو تصفية أخرى.",
    btnExportJson: "تصدير JSON",
    btnExportCsv: "تصدير CSV",
    btnClearAll: "مسح الكل",
    // Bookmarks panel
    bmEyebrow: "مواضع محفوظة",
    bmHeading: "العلامات",
    bmNotePlaceholder: "ملاحظة للعلامة (اختياري)",
    bmSaveSpot: "حفظ الموضع الحالي",
    bmEmptyTitle: "لا توجد علامات بعد",
    bmEmptyDesc: "احفظ رقم الصفحة الحالية وتوقيت الدرس الصوتي معاً للعودة إليهما بنقرة واحدة.",
    // Transcript panel
    trEyebrow: "النص التفاعلي للدرس",
    trHeading: "النص الصوتي",
    trSearchPlaceholder: "ابحث في النص الصوتي…",
    trFlowHint: "مرّر المؤشر لإيقاف التمرير · اضغط على أي عبارة للانتقال إليها",
    trFlowPaused: "التمرير متوقف أثناء القراءة · اضغط على أي عبارة للانتقال إليها",
    trEmptyTitle: "لا توجد ترجمة محمّلة",
    trEmptyDesc: "أرفق ملف SRT من الإعدادات لتصفح النص والبحث والانتقال المباشر في الدرس.",
    // Fawaid panel
    fwEyebrow: "المقتطفات والفوائد المحفوظة",
    fwHeading: "الفوائد والملاحظات",
    fwSearchPlaceholder: "ابحث في الفوائد…",
    fwEmptyTitle: "لا توجد فوائد محفوظة بعد",
    fwEmptyDesc: "فعّل شرح المربع (B) واسحب حول أي فقرة، أو استخدم تحليل الجملة (Q) لحفظ الفوائد هنا.",
    btnObsidianMd: "Obsidian MD",
    // Box explanation modal
    boxEyebrow: "شرح المقتطف",
    boxAnalyzing: "جارٍ تحليل التحديد…",
    boxLoadingTitle: "جارٍ قراءة وشرح المنطقة المحددة…",
    boxLoadingSub: "يتم إرسال الجزء المقتطع إلى Mutalaah AI.",
    boxExtracted: "النص المستخرج",
    boxMeaning: "المعنى والشرح",
    boxGrammar: "الفوائد اللغوية والإعراب",
    boxTitleLabel: "عنوان الفائدة",
    boxTitlePlaceholder: "عنوان مختصر لهذه الفائدة",
    boxPersonalNote: "ملاحظتك الشخصية (اختياري)",
    boxNotePlaceholder: "أضف تأملك أو خلاصتك الخاصة…",
    btnSaveFawaid: "حفظ في الفوائد",
    // Word lookup modal
    wordLoadingTitle: "جارٍ البحث عن الكلمة…",
    wordLoadingSub: "جارٍ فحص المعجم المحلي.",
    lblWordSource: "مصدر الكلمة",
    lblRecognizedWord: "الكلمة المقروءة",
    btnUseCorrected: "اعتماد التصحيح",
    lblMeaning: "المعنى",
    lblTranslation: "الترجمة",
    lblExamples: "أمثلة",
    lblArabicMorph: "الصرف العربي",
    lblEnglishVerbs: "تصاريف الفعل الإنجليزي",
    vfBase: "المصدر",
    vfPast: "الماضي",
    vfParticiple: "التصريف الثالث",
    vfPresentPart: "اسم الفاعل",
    vfThird: "المضارع للغائب",
    lblSynonyms: "المرادفات",
    lblFromPdf: "السياق من الكتاب",
    lblSource: "المصدر",
    btnTryAgain: "إعادة المحاولة",
    btnAddDict: "إضافة إلى المعجم",
    btnSavedDict: "محفوظ في المعجم",
    lemmaPrefix: "الأصل:",
    translationUnavailable: "الترجمة غير متاحة في وضع البحث الحالي.",
    // Add page modal
    addPageEyebrow: "إدراج صفحة",
    addPageHeading: "إضافة صفحة جديدة",
    addPageTitleLabel: "عنوان الصفحة (اختياري)",
    addPagePlaceholder: "مثلاً: تشجير نحوي، ملاحظات",
    btnInsertPage: "إدراج الصفحة",
    // Sentence lookup modal
    sentEyebrow: "تحليل الجملة",
    sentHeading: "تحليل الجملة والسياق",
    sentLoadingTitle: "جارٍ تحليل بنية الجملة ومعناها…",
    sentLoadingSub: "جارٍ استخراج التشكيل والترجمة والإعراب عبر Mutalaah AI.",
    sentLblSentence: "الجملة",
    sentLblMeaning: "المعنى والسياق",
    sentLblGrammar: "الإعراب والتركيب",
    sentLblVocab: "المفردات المفتاحية",
    sentenceModeToast: "وضع تحليل الجملة: مرّر المؤشر واضغط على أي جملة لتحليل معناها وإعرابها.",
    // Playback dock
    btnReconnectVideo: "إعادة ربط الفيديو",
    btnResume: "متابعة",
    lblSpeed: "السرعة",
    deleteBtn: "حذف",
    docLangLabels: { auto: "اكتشاف تلقائي", Arabic: "العربية", English: "الإنجليزية", Urdu: "الأردية", Mixed: "مختلط / ثنائي اللغة" },
    transLangLabels: { English: "الإنجليزية", Arabic: "العربية", Urdu: "الأردية", Hindi: "الهندية" },
    ocrLangLabels: { "ara+eng": "العربية + الإنجليزية (موصى به)", ara: "العربية", eng: "الإنجليزية", "urd+ara+eng": "الأردية + العربية + الإنجليزية" },
    lookingUpWord: (w) => `جارٍ البحث عن «${w}»…`,
    confidencePct: (p) => `الدقة ${p}%`,
    wordsMapped: (n) => `تم مسح ${n} كلمة`,
    savedWordsCount: (n) => (n === 0 ? "٠ كلمات محفوظة" : n === 1 ? "كلمة واحدة محفوظة" : n === 2 ? "كلمتان محفوظتان" : `${n} كلمات محفوظة`),
    bookmarksCount: (n) => (n === 0 ? "٠ علامات" : n === 1 ? "علامة واحدة" : n === 2 ? "علامتان" : `${n} علامات`),
    linesCount: (n) => (n === 0 ? "٠ سطور" : n === 1 ? "سطر واحد" : n === 2 ? "سطران" : `${n} سطور`),
    notesCount: (n) => (n === 0 ? "٠ فوائد" : n === 1 ? "فائدة واحدة" : n === 2 ? "فائدتان" : `${n} فوائد`),
    booksZero: "٠ كتب",
    booksOne: "كتاب واحد",
    booksTwo: "كتابان",
    booksMany: (n) => `${n} كتب`,
  },
  en: {
    dir: "ltr",
    appTitle: "Mutalaah مطالعة",
    appSubtitle: "Arabic Reading, Lessons & Vocabulary",
    pageTitle: "Mutalaah — Arabic Reading",
    shelfTitle: "Library",
    emptyTitle: "Your shelf is empty",
    emptySubtitle: "Open a PDF or create a notebook. Audio, video, and subtitles can be attached anytime in Settings.",
    openPdf: "Open a PDF",
    newNotebook: "New Notebook",
    addPdf: "Add PDF",
    quranSpaceBtn: "Al-Quran",
    appearanceEyebrow: "APPEARANCE",
    themesTitle: "App Themes",
    settingsAppearance: "Language & Appearance",
    uiLanguageLabel: "App language",
    uiLanguageDesc: "Switch interface language and RTL/LTR layout",
    chooseTheme: "Choose theme",
    settingsVocab: "Vocabulary lookup",
    wordLookup: "Lookup",
    sentenceShort: "Sentence",
    boxShort: "Box",
    wordLookupMenu: "Word lookup",
    sentenceLookupMenu: "Sentence lookup",
    boxExplainMenu: "Box explain",
    draw: "Draw",
    viewLabel: "View",
    viewSingle: "Single page",
    viewSpread: "Two-page spread",
    viewFlowV: "Smooth paper (Vertical)",
    viewFlowH: "Smooth paper (Horizontal)",
    tashkil: "Tashkil",
    meanings: "Show meanings",
    addPageShort: "+ Page",
    myDictionary: "My Dictionary",
    fawaid: "Fawaid",
    bookmarks: "Bookmarks",
    fullscreenShort: "Fullscreen",
    nbEyebrow: "CREATE STUDIO",
    nbHeading: "New Blank PDF / Notebook",
    nbTitleLabel: "Title",
    nbTitlePlaceholder: "e.g. Arabic Grammar Notes, Doodles, Study Journal",
    nbPageStyle: "Page style",
    tplBlank: "Blank",
    tplBlankDesc: "Doodles & shapes",
    tplLined: "Lined",
    tplLinedDesc: "Writing & notes",
    tplGrid: "Dot Grid",
    tplGridDesc: "Diagrams & trees",
    nbCoverLabel: "Cover / Gilaf",
    nbStartingPages: "Starting pages",
    pages1: "1 page",
    pages3: "3 pages",
    pages5: "5 pages",
    pages10: "10 pages",
    nbStartIn: "Start in",
    nbStartDraw: "Draw & Doodle mode",
    nbStartRead: "Standard view",
    nbCreateOpen: "Create & Open",
    coverEyebrow: "BOOKBINDING STUDIO",
    coverHeading: "Choose Cover / Gilaf",
    dtDraw: "Draw",
    dtScroll: "Scroll",
    dtPen: "Pen",
    dtQalam: "Qalam",
    dtHighlight: "Hi-Lite",
    dtText: "Text",
    dtEraser: "Eraser",
    dtLasso: "Lasso",
    dtStudioClosed: "Studio ▾",
    dtStudioOpen: "Studio ▴",
    dtAddPage: "+Page",
    dtLine: "Line",
    dtArrow: "Arrow",
    dtRect: "Rect",
    dtCircle: "Circle",
    dtTri: "Tri",
    dtDia: "Dia",
    dtStar: "Star",
    dtStraight: "Straight",
    dtFill: "Fill",
    dtDash: "Dash",
    dtGuides: "Guides",
    fwRegular: "Regular",
    fwMedium: "Medium",
    fwSemiBold: "SemiBold",
    fwBold: "Bold",
    dtClear: "Clear",
    dtHarakat: "Harakat:",
    dtStamps: "Stamps:",
    navEyebrow: "NAVIGATION",
    jumpToPage: "Jump to page",
    pageNumPlaceholder: "Page #",
    goBtn: "Go",
    loadingDoc: "Loading document…",
    pressPlay: "Press play to begin.",
    settingsEyebrow: "READER PREFERENCES",
    settingsHeading: "Settings",
    setMediaSection: "Book media & subtitles",
    setVideoAudio: "Video / Audio",
    noneAttached: "None attached",
    attachBtn: "Attach",
    replaceBtn: "Replace",
    reconnectBtn: "Reconnect",
    clickReconnect: "click Reconnect",
    removeBtn: "Remove",
    cuesUnit: "cues",
    setSrtSubtitles: "SRT subtitles",
    setCaptionsSection: "Captions and playback",
    setFontSize: "Font size",
    setFontSizeDesc: "Caption text size",
    setBgOpacity: "Background opacity",
    setBgOpacityDesc: "Dark panel transparency",
    setCaptionWidth: "Caption width",
    setCaptionWidthDesc: "Maximum overlay width",
    setSubDelay: "Subtitle delay",
    setSubDelayDesc: "Positive values show captions later",
    setCueTiming: "Show cue timing",
    setCueTimingDesc: "Display current SRT timestamps",
    setHoldSub: "Hold subtitle until next",
    setHoldSubDesc: "Keep the last caption visible during pauses so you have time to read",
    setAutoPause: "Auto-pause after each subtitle",
    setAutoPauseDesc: "Pause playback at the end of every cue; press Space to continue",
    setLookupProvider: "Lookup provider",
    setLookupProviderDesc: "Use local entries, a free dictionary, or Mutalaah AI",
    optSmartFallback: "Smart fallback",
    optLocalOnly: "Local only",
    optGeminiOnly: "Mutalaah AI only",
    setDocLang: "Document language",
    setDocLangDesc: "Guides AI analysis, pronunciation, and Arabic-first defaults",
    setArabicDialect: "Arabic dialect / register (this book)",
    setArabicDialectDesc: "Saved per book — helps AI catch Palestinian/Levantine, Egyptian, or classical usage",
    setTextDir: "Text direction",
    setTextDirDesc: "Auto detects Arabic and applies right-to-left layout",
    optAuto: "Automatic",
    optRtl: "Right to left",
    optLtr: "Left to right",
    setWordMethod: "Word-selection method",
    setWordMethodDesc: "Page OCR maps every word once; taps then use cached polygons instead of rerunning OCR",
    optPageOcr: "Page word map (recommended for scanned Arabic)",
    optAutoOcr: "Automatic: page map → PDF text → tap OCR",
    optNativeOcr: "Embedded PDF text only",
    optTapOcr: "Legacy OCR on every tap",
    setPageOcrProv: "Page OCR provider",
    setPageOcrProvDesc: "Runs once per visible page and returns text, confidence, and normalized word polygons",
    optAutoGoogle: "Automatic recognition",
    btnCheckPageOcr: "Check page OCR",
    btnRescanPage: "Rescan current page",
    setTransLang: "Translation language",
    setTransLangDesc: "Language saved with each vocabulary entry",
    setLowConf: "Low-confidence rereader",
    setLowConfDesc: "Used only after page OCR has already located the exact word polygon",
    optNoReread: "Do not reread low-confidence words (fastest)",
    optSmartReread: "Smart: Nuqta → Mutalaah AI → original page result",
    optNuqtaOnly: "Nuqta local only",
    optGeminiVision: "Mutalaah AI only",
    optLegacyOcr: "Legacy browser OCR fallback",
    setNuqtaModel: "Nuqta local model",
    setNuqtaModelDesc: "Runs privately through Ollama after the one-time model download",
    btnCheckNuqta: "Check Nuqta",
    setLegacyOcrLang: "Legacy OCR language",
    setLegacyOcrLangDesc: "Used only when Smart falls back to Tesseract.js",
    setGeminiKey: "Cloud AI access key",
    setGeminiKeyDesc: "Optional advanced setup; kept only for this session",
    pasteApiKey: "Paste API key",
    showBtn: "Show",
    hideBtn: "Hide",
    setGeminiModel: "Mutalaah AI model",
    setGeminiModelDesc: "Change this if your account uses another supported model",
    btnTestGemini: "Test Mutalaah AI connection",
    setPauseLookup: "Pause during lookup",
    setPauseLookupDesc: "Resume manually after saving or closing a word",
    setPrefetchNext5: "Auto-preload next 5 pages",
    setPrefetchNext5Desc: "Extract word maps & download meanings for the next 5 pages one by one in the background",
    arabicReadyNote: "For scanned Arabic, page OCR is the primary word locator. It maps all recognized words and polygons once, caches the page, and makes later taps instant.",
    setExportsSection: "Study exports & backup",
    setExportPdf: "Export Notebook / PDF",
    setExportPdfDesc: "Save PDF with all drawings, text notes & added pages",
    btnExportPdf: "Export .pdf",
    setObsidian: "Obsidian Markdown",
    setObsidianDesc: "Fawaid, dictionary, notebook pages & bookmarks",
    btnExportMd: "Export .md",
    setBackupRestore: "Full backup & restore",
    setBackupRestoreDesc: "All notes, words, drawings, pages & timestamps",
    btnBackup: "Backup",
    btnRestore: "Restore",
    securityNote: "AI and cloud recognition may send selected text or page images to external processing services. Server credentials are never displayed in the reader.",
    dictEyebrow: "PERSONAL VOCABULARY",
    dictHeading: "My Dictionary",
    dictSearchPlaceholder: "Search saved words",
    optCurrentBook: "Current book",
    optAllBooks: "All books",
    optStarred: "Starred",
    optVerbs: "Verbs",
    optQuranWords: "Al-Quran",
    optArabicWords: "Arabic words",
    dictEmptyTitle: "No saved words yet",
    dictEmptyDesc: "Turn on Word lookup (L), tap a word in the PDF, and add it to your dictionary.",
    dictNoMatchTitle: "No matching words",
    dictNoMatchDesc: "Try a different search or filter.",
    btnExportJson: "Export JSON",
    btnExportCsv: "Export CSV",
    btnClearAll: "Clear all",
    bmEyebrow: "SYNCED POSITIONS",
    bmHeading: "Bookmarks",
    bmNotePlaceholder: "Bookmark note (optional)",
    bmSaveSpot: "Save current spot",
    bmEmptyTitle: "No bookmarks yet",
    bmEmptyDesc: "Save your current PDF page and video timestamp together so you can jump back in one click.",
    trEyebrow: "INTERACTIVE SUBTITLES",
    trHeading: "Transcript",
    trSearchPlaceholder: "Search subtitles…",
    trFlowHint: "Hover text to pause scrolling · Click any phrase to jump",
    trFlowPaused: "Scrolling paused while hovering · Click any phrase to jump",
    trEmptyTitle: "No subtitles loaded",
    trEmptyDesc: "Attach an SRT file in Settings to browse, search, and click any line to jump the video.",
    fwEyebrow: "SAVED EXCERPTS & BENEFITS",
    fwHeading: "Fawaid (Notes)",
    fwSearchPlaceholder: "Search Fawaid…",
    fwEmptyTitle: "No Fawaid saved yet",
    fwEmptyDesc: "Turn on Box (B) to drag around any passage, or Sentence (Q) to analyze and save excerpts here.",
    btnObsidianMd: "Obsidian MD",
    boxEyebrow: "BOX EXPLANATION",
    boxAnalyzing: "Analyzing selection…",
    boxLoadingTitle: "Reading & explaining the selected box…",
    boxLoadingSub: "Asking Mutalaah AI to explain this passage…",
    boxExtracted: "Extracted text",
    boxMeaning: "Meaning & Explanation",
    boxGrammar: "Grammar & Key Points",
    boxTitleLabel: "Fawaid title",
    boxTitlePlaceholder: "Title for this note",
    boxPersonalNote: "Personal note (optional)",
    boxNotePlaceholder: "Add your own reflection or takeaway…",
    btnSaveFawaid: "Save to Fawaid",
    wordLoadingTitle: "Looking up this word…",
    wordLoadingSub: "Checking the local dictionary.",
    lblWordSource: "Word source",
    lblRecognizedWord: "Recognized word",
    btnUseCorrected: "Use corrected word",
    lblMeaning: "Meaning",
    lblTranslation: "Translation",
    lblExamples: "Examples",
    lblArabicMorph: "Arabic morphology",
    lblEnglishVerbs: "English verb forms",
    vfBase: "Base verb",
    vfPast: "Past tense",
    vfParticiple: "Past participle",
    vfPresentPart: "Present participle",
    vfThird: "Third person",
    lblSynonyms: "Synonyms",
    lblFromPdf: "From this PDF",
    lblSource: "Source",
    btnTryAgain: "Try again",
    btnAddDict: "Add to Dictionary",
    btnSavedDict: "Saved in Dictionary",
    lemmaPrefix: "Lemma:",
    translationUnavailable: (import.meta.env?.VITE_MUTALAAH_PUBLIC_WEB === "1" ? (typeof localStorage !== "undefined" && localStorage.getItem("mutalaah.cloud.auth.v1") ? "Translation is temporarily unavailable right now." : "Sign in to your account to view translations.") : "Translation unavailable in the current lookup mode."),
    addPageEyebrow: "INSERT PAGE",
    addPageHeading: "Add New Page",
    addPageTitleLabel: "Page title (optional)",
    addPagePlaceholder: "e.g. Grammar Diagram, Notes",
    btnInsertPage: "Insert Page",
    sentEyebrow: "SENTENCE ANALYSIS",
    sentHeading: "Sentence Lookup",
    sentLoadingTitle: "Analyzing sentence structure & meaning…",
    sentLoadingSub: "Asking Mutalaah AI for vocalization, translation, and grammar…",
    sentLblSentence: "Sentence",
    sentLblMeaning: "Meaning & Nuance",
    sentLblGrammar: "Grammar & Syntax",
    sentLblVocab: "Key Vocabulary",
    sentenceModeToast: "Sentence lookup on: hover & click any sentence to analyze it.",
    btnReconnectVideo: "Reconnect video",
    btnResume: "Resume",
    lblSpeed: "Speed",
    deleteBtn: "Delete",
    docLangLabels: { auto: "Auto detect", Arabic: "Arabic", English: "English", Urdu: "Urdu", Mixed: "Mixed / bilingual" },
    transLangLabels: { English: "English", Arabic: "Arabic", Urdu: "Urdu", Hindi: "Hindi" },
    ocrLangLabels: { "ara+eng": "Arabic + English (recommended)", ara: "Arabic", eng: "English", "urd+ara+eng": "Urdu + Arabic + English" },
    lookingUpWord: (w) => `Looking up “${w}”…`,
    confidencePct: (p) => `${p}% confidence`,
    wordsMapped: (n) => `${n} words mapped`,
    savedWordsCount: (n) => `${n} saved ${n === 1 ? "word" : "words"}`,
    bookmarksCount: (n) => `${n} ${n === 1 ? "bookmark" : "bookmarks"}`,
    linesCount: (n) => `${n} ${n === 1 ? "line" : "lines"}`,
    notesCount: (n) => `${n} saved ${n === 1 ? "note" : "notes"}`,
    booksZero: "0 books",
    booksOne: "1 book",
    booksTwo: "2 books",
    booksMany: (n) => `${n} books`,
  },
  ur: {
    dir: "rtl",
    appTitle: "مطالعہ",
    appSubtitle: "کتب خانہ، آڈیو اسباق اور لغت",
    pageTitle: "مطالعہ — کتب خانہ اور لغت",
    shelfTitle: "کتب خانہ",
    emptyTitle: "آپ کا شیلف خالی ہے",
    emptySubtitle: "مطالعہ شروع کرنے کے لیے کوئی PDF کھولیں یا نیا دفتر بنائیں۔ آڈیو، ویڈیو اور سب ٹائٹلز کسی بھی وقت ترتیبات سے منسلک کیے جا سکتے ہیں۔",
    openPdf: "PDF کھولیں",
    newNotebook: "نیا دفتر",
    addPdf: "PDF شامل کریں",
    quranSpaceBtn: "قرآن مجید",
    appearanceEyebrow: "ظاہری شکل",
    themesTitle: "ایپ تھیمز",
    settingsAppearance: "زبان اور تھیم",
    uiLanguageLabel: "ایپ کی زبان",
    uiLanguageDesc: "انٹرفیس کی زبان اور سمت تبدیل کریں",
    chooseTheme: "تھیم منتخب کریں",
    settingsVocab: "لغت کی تلاش",
    wordLookup: "لغت",
    sentenceShort: "جملہ",
    boxShort: "باکس",
    wordLookupMenu: "لفظ کی تلاش",
    sentenceLookupMenu: "جملہ کی تشریح",
    boxExplainMenu: "باکس تشریح",
    draw: "ڈرائنگ",
    viewLabel: "منظر",
    viewSingle: "ایک صفحہ",
    viewSpread: "دو صفحات",
    viewFlowV: "مسلسل عمودی صفحہ",
    viewFlowH: "مسلسل افقی صفحہ",
    tashkil: "اعراب",
    meanings: "معانی دکھائیں",
    addPageShort: "+ صفحہ",
    myDictionary: "میری لغت",
    fawaid: "فوائد",
    bookmarks: "بک مارکس",
    fullscreenShort: "فل اسکرین",
    nbEyebrow: "تخلیق اسٹوڈیو",
    nbHeading: "نیا سادہ PDF / دفتر",
    nbTitleLabel: "عنوان",
    nbTitlePlaceholder: "مثلاً: عربی قواعد نوٹس، خاکے، مطالعہ ڈائری",
    nbPageStyle: "صفحہ کا انداز",
    tplBlank: "سادہ",
    tplBlankDesc: "ڈرائنگ اور اشکال",
    tplLined: "لکیر دار",
    tplLinedDesc: "تحریر اور نوٹس",
    tplGrid: "نقطہ دار",
    tplGridDesc: "نقشے اور خاکے",
    nbCoverLabel: "کتاب کا غلاف",
    nbStartingPages: "ابتدائی صفحات",
    pages1: "1 صفحہ",
    pages3: "3 صفحات",
    pages5: "5 صفحات",
    pages10: "10 صفحات",
    nbStartIn: "شروع کرنے کا موڈ",
    nbStartDraw: "ڈرائنگ اور تحریر موڈ",
    nbStartRead: "عام مطالعہ موڈ",
    nbCreateOpen: "بنائیں اور کھولیں",
    coverEyebrow: "جلد سازی اسٹوڈیو",
    coverHeading: "کتاب کا غلاف منتخب کریں",
    dtDraw: "ڈرائنگ",
    dtScroll: "اسکرول",
    dtPen: "قلم",
    dtQalam: "خطاطی قلم",
    dtHighlight: "ہائی لائٹ",
    dtText: "تحریر",
    dtEraser: "ربڑ",
    dtLasso: "لاسو",
    dtStudioClosed: "اسٹوڈیو ▾",
    dtStudioOpen: "اسٹوڈیو ▴",
    dtAddPage: "+صفحہ",
    dtLine: "لکیر",
    dtArrow: "تیر",
    dtRect: "مستطیل",
    dtCircle: "دائرہ",
    dtTri: "مثلث",
    dtDia: "ہیرے",
    dtStar: "ستارہ",
    dtStraight: "سیدھا",
    dtFill: "بھراؤ",
    dtDash: "نقطہ خط",
    dtGuides: "سطریں",
    fwRegular: "عام",
    fwMedium: "درمیانہ",
    fwSemiBold: "نیم موٹا",
    fwBold: "موٹا",
    dtClear: "صاف کریں",
    dtHarakat: "اعراب:",
    dtStamps: "نقوش:",
    navEyebrow: "صفحہ پر جائیں",
    jumpToPage: "صفحہ نمبر پر جائیں",
    pageNumPlaceholder: "صفحہ نمبر",
    goBtn: "جائیں",
    loadingDoc: "دستاویز لوڈ ہو رہی ہے…",
    pressPlay: "شروع کرنے کے لیے پلے دبائیں۔",
    settingsEyebrow: "قاری کی ترجیحات",
    settingsHeading: "ترتیبات",
    setMediaSection: "کتاب کا میڈیا اور سب ٹائٹلز",
    setVideoAudio: "ویڈیو / آڈیو",
    noneAttached: "کوئی فائل منسلک نہیں",
    attachBtn: "منسلک کریں",
    replaceBtn: "تبدیل کریں",
    reconnectBtn: "دوبارہ جوڑیں",
    clickReconnect: "دوبارہ جوڑنے کے لیے کلک کریں",
    removeBtn: "ہٹائیں",
    cuesUnit: "سطریں",
    setSrtSubtitles: "SRT سب ٹائٹلز",
    setCaptionsSection: "سب ٹائٹلز اور پلے بیک",
    setFontSize: "فونٹ سائز",
    setFontSizeDesc: "سب ٹائٹل کی تحریر کا سائز",
    setBgOpacity: "پس منظر کی شفافیت",
    setBgOpacityDesc: "تاریک پینل کی شفافیت",
    setCaptionWidth: "سب ٹائٹل کی چوڑائی",
    setCaptionWidthDesc: "زیادہ سے زیادہ چوڑائی",
    setSubDelay: "سب ٹائٹل میں تاخیر",
    setSubDelayDesc: "مثبت اقدار سب ٹائٹلز کو دیر سے دکھاتی ہیں",
    setCueTiming: "وقت دکھائیں",
    setCueTimingDesc: "موجودہ SRT اوقات دکھائیں",
    setHoldSub: "اگلے تک سب ٹائٹل برقرار رکھیں",
    setHoldSubDesc: "وقفوں کے دوران آخری سطر اسکرین پر رکھیں تاکہ پڑھنے کا وقت ملے",
    setAutoPause: "ہر سطر کے بعد خودکار وقفہ",
    setAutoPauseDesc: "ہر جملے کے اختتام پر روکیں؛ جاری رکھنے کے لیے Space دبائیں",
    setLookupProvider: "لغت فراہم کنندہ",
    setLookupProviderDesc: "مقامی لغت، مفت ڈکشنری یا Mutalaah AI استعمال کریں",
    optSmartFallback: "اسمارٹ خودکار",
    optLocalOnly: "صرف مقامی",
    optGeminiOnly: "صرف Mutalaah AI",
    setDocLang: "کتاب کی زبان",
    setDocLangDesc: "تجزیہ، تلفظ اور عربی ترجیحات کی رہنمائی کرتی ہے",
    setArabicDialect: "اس کتاب کا عربی لہجہ / اسلوب",
    setArabicDialectDesc: "ہر کتاب کے لیے محفوظ — شامی، فلسطینی، مصری یا کلاسیکی عربی سمجھنے میں مددگار",
    setTextDir: "تحریر کی سمت",
    setTextDirDesc: "خودکار طور پر عربی/اردو پہچان کر دائیں سے بائیں سمت لاگو کرتا ہے",
    optAuto: "خودکار",
    optRtl: "دائیں سے بائیں",
    optLtr: "بائیں سے دائیں",
    setWordMethod: "لفظ منتخب کرنے کا طریقہ",
    setWordMethodDesc: "صفحہ ایک بار اسکین ہوتا ہے اور محفوظ مقامات سے ہر کلک فوری کام کرتا ہے",
    optPageOcr: "صفحہ کا نقشہ (اسکین شدہ عربی کے لیے بہترین)",
    optAutoOcr: "خودکار: صفحہ نقشہ ← PDF متن ← کلک OCR",
    optNativeOcr: "صرف PDF کا اندرونی متن",
    optTapOcr: "ہر کلک پر پرانا OCR",
    setPageOcrProv: "صفحہ OCR فراہم کنندہ",
    setPageOcrProvDesc: "ہر نظر آنے والے صفحے پر ایک بار چل کر الفاظ کے مقامات محفوظ کرتا ہے",
    optAutoGoogle: "خودکار شناخت",
    btnCheckPageOcr: "صفحہ OCR چیک کریں",
    btnRescanPage: "موجودہ صفحہ دوبارہ اسکین کریں",
    setTransLang: "ترجمہ کی زبان",
    setTransLangDesc: "ہر محفوظ لفظ کے ساتھ محفوظ ہونے والی زبان",
    setLowConf: "کم درستگی والے الفاظ کی دوبارہ خواندگی",
    setLowConfDesc: "صرف صفحہ OCR سے لفظ ملنے کے بعد استعمال ہوتا ہے",
    optNoReread: "دوبارہ نہ پڑھیں (تیز ترین)",
    optSmartReread: "اسمارٹ: نقطہ ← Mutalaah AI ← اصل نتیجہ",
    optNuqtaOnly: "صرف مقامی نقطہ",
    optGeminiVision: "صرف Mutalaah AI",
    optLegacyOcr: "براؤزر کا پرانا OCR",
    setNuqtaModel: "مقامی نقطہ ماڈل",
    setNuqtaModelDesc: "ڈاؤن لوڈ کے بعد Ollama کے ذریعے مقامی طور پر چلتا ہے",
    btnCheckNuqta: "نقطہ چیک کریں",
    setLegacyOcrLang: "پرانے OCR کی زبان",
    setLegacyOcrLangDesc: "صرف Tesseract.js کے لیے استعمال ہوتی ہے",
    setGeminiKey: "AI رسائی کی کلید",
    setGeminiKeyDesc: "اختیاری؛ صرف اس براؤزر ٹیب تک محفوظ رہتی ہے",
    pasteApiKey: "API کلید پیسٹ کریں",
    showBtn: "دکھائیں",
    hideBtn: "چھپائیں",
    setGeminiModel: "Mutalaah AI ماڈل",
    setGeminiModelDesc: "اگر آپ کا اکاؤنٹ دوسرا ماڈل سپورٹ کرتا ہو تو تبدیل کریں",
    btnTestGemini: "Mutalaah AI کنکشن ٹیسٹ کریں",
    setPauseLookup: "تلاش کے دوران آڈیو روکیں",
    setPauseLookupDesc: "لفظ بند کرنے کے بعد خود دوبارہ چلائیں",
    setPrefetchNext5: "اگلے 5 صفحات کے معانی خودکار ڈاؤن لوڈ کریں",
    setPrefetchNext5Desc: "پڑھتے وقت پس منظر میں ایک کے بعد ایک اگلے 5 صفحات کے الفاظ اور معانی محفوظ کریں",
    arabicReadyNote: "اسکین شدہ عربی کتابوں کے لیے صفحہ OCR ہر لفظ کا مقام ایک بار محفوظ کر لیتا ہے تاکہ بعد میں ہر کلک فوری کام کرے۔",
    setExportsSection: "ایکسپورٹ اور بیک اپ",
    setExportPdf: "دفتر / PDF ایکسپورٹ کریں",
    setExportPdfDesc: "تمام ڈرائنگ، نوٹس اور اضافی صفحات کے ساتھ PDF محفوظ کریں",
    btnExportPdf: ".pdf ایکسپورٹ",
    setObsidian: "Obsidian Markdown",
    setObsidianDesc: "فوائد، لغت، دفتر کے صفحات اور بک مارکس",
    btnExportMd: ".md ایکسپورٹ",
    setBackupRestore: "مکمل بیک اپ اور بحالی",
    setBackupRestoreDesc: "تمام نوٹس، الفاظ، ڈرائنگ، صفحات اور اوقات",
    btnBackup: "بیک اپ",
    btnRestore: "بحال کریں",
    securityNote: "منتخب متن یا صفحے کی تصاویر بیرونی پروسیسنگ خدمات کو بھیجی جا سکتی ہیں۔ سرور کی کلیدیں ایپ میں ظاہر نہیں کی جاتیں۔",
    dictEyebrow: "ذاتی ذخیرہ الفاظ",
    dictHeading: "میری لغت",
    dictSearchPlaceholder: "محفوظ الفاظ تلاش کریں…",
    optCurrentBook: "موجودہ کتاب",
    optAllBooks: "تمام کتابیں",
    optStarred: "ستارہ زدہ",
    optVerbs: "افعال",
    optQuranWords: "قرآن مجید",
    optArabicWords: "عربی الفاظ",
    dictEmptyTitle: "ابھی کوئی لفظ محفوظ نہیں",
    dictEmptyDesc: "لفظ کی تلاش (L) آن کریں، کتاب میں کسی لفظ پر کلک کریں اور اپنی لغت میں شامل کریں۔",
    dictNoMatchTitle: "کوئی مطابقت رکھنے والا لفظ نہیں ملا",
    dictNoMatchDesc: "کوئی اور تلاش یا فلٹر آزمائیں۔",
    btnExportJson: "JSON ایکسپورٹ",
    btnExportCsv: "CSV ایکسپورٹ",
    btnClearAll: "سب صاف کریں",
    bmEyebrow: "محفوظ مقامات",
    bmHeading: "بک مارکس",
    bmNotePlaceholder: "بک مارک نوٹ (اختیاری)",
    bmSaveSpot: "موجودہ مقام محفوظ کریں",
    bmEmptyTitle: "ابھی کوئی بک مارک نہیں",
    bmEmptyDesc: "موجودہ صفحہ اور ویڈیو کا وقت ایک ساتھ محفوظ کریں تاکہ ایک کلک پر واپس آ سکیں۔",
    trEyebrow: "انٹرایکٹو سب ٹائٹلز",
    trHeading: "متنِ درس",
    trSearchPlaceholder: "سب ٹائٹلز تلاش کریں…",
    trFlowHint: "اسکرول روکنے کے لیے کرسر رکھیں · کسی بھی جملے پر کلک کریں",
    trFlowPaused: "اسکرول عارضی طور پر رکا ہوا ہے · کسی بھی جملے پر کلک کریں",
    trEmptyTitle: "کوئی سب ٹائٹل لوڈ نہیں",
    trEmptyDesc: "ترتیبات سے SRT فائل منسلک کریں تاکہ متن پڑھ سکیں اور کلک کر کے ویڈیو پر جا سکیں۔",
    fwEyebrow: "محفوظ اقتباسات اور فوائد",
    fwHeading: "فوائد (نوٹس)",
    fwSearchPlaceholder: "فوائد تلاش کریں…",
    fwEmptyTitle: "ابھی کوئی فائدہ محفوظ نہیں",
    fwEmptyDesc: "باکس تشریح (B) آن کر کے عبارت منتخب کریں یا جملہ تشریح (Q) سے یہاں محفوظ کریں۔",
    btnObsidianMd: "Obsidian MD",
    boxEyebrow: "باکس تشریح",
    boxAnalyzing: "انتخاب کا تجزیہ جاری ہے…",
    boxLoadingTitle: "منتخب حصے کو پڑھا اور سمجھایا جا رہا ہے…",
    boxLoadingSub: "منتخب حصہ Mutalaah AI کو بھیجا جا رہا ہے۔",
    boxExtracted: "حاصل شدہ متن",
    boxMeaning: "معنی اور تشریح",
    boxGrammar: "قواعد اور اہم نکات",
    boxTitleLabel: "فائدے کا عنوان",
    boxTitlePlaceholder: "اس نوٹ کے لیے عنوان",
    boxPersonalNote: "ذاتی نوٹ (اختیاری)",
    boxNotePlaceholder: "اپنا تبصرہ یا خلاصہ شامل کریں…",
    btnSaveFawaid: "فوائد میں محفوظ کریں",
    wordLoadingTitle: "لفظ تلاش کیا جا رہا ہے…",
    wordLoadingSub: "مقامی لغت چیک کی جا رہی ہے۔",
    lblWordSource: "لفظ کا ماخذ",
    lblRecognizedWord: "شناخت شدہ لفظ",
    btnUseCorrected: "درست لفظ استعمال کریں",
    lblMeaning: "معنی",
    lblTranslation: "ترجمہ",
    lblExamples: "مثالیں",
    lblArabicMorph: "عربی صرف",
    lblEnglishVerbs: "انگریزی فعل کی شکلیں",
    vfBase: "بنیادی فعل",
    vfPast: "ماضی",
    vfParticiple: "مفعول",
    vfPresentPart: "حالیہ",
    vfThird: "غائب",
    lblSynonyms: "مترادفات",
    lblFromPdf: "کتاب کا سیاق و سباق",
    lblSource: "ماخذ",
    btnTryAgain: "دوبارہ کوشش کریں",
    btnAddDict: "لغت میں شامل کریں",
    btnSavedDict: "لغت میں محفوظ ہے",
    lemmaPrefix: "اصل لفظ:",
    translationUnavailable: "موجودہ موڈ میں ترجمہ دستیاب نہیں۔",
    addPageEyebrow: "نیا صفحہ شامل کریں",
    addPageHeading: "نیا صفحہ شامل کریں",
    addPageTitleLabel: "صفحہ کا عنوان (اختیاری)",
    addPagePlaceholder: "مثلاً: نحو کا خاکہ، نوٹس",
    btnInsertPage: "صفحہ شامل کریں",
    sentEyebrow: "جملے کا تجزیہ",
    sentHeading: "جملے کی تشریح",
    sentLoadingTitle: "جملے کی ساخت اور معنی کا تجزیہ جاری ہے…",
    sentLoadingSub: "Mutalaah AI سے اعراب، ترجمہ اور ترکیب حاصل کی جا رہی ہے۔",
    sentLblSentence: "جملہ",
    sentLblMeaning: "معنی اور سیاق",
    sentLblGrammar: "اعراب اور ترکیب",
    sentLblVocab: "اہم الفاظ",
    sentenceModeToast: "جملہ تشریح آن ہے: مکمل جملہ دیکھنے کے لیے کرسر رکھیں اور کلک کریں۔",
    btnReconnectVideo: "ویڈیو دوبارہ جوڑیں",
    btnResume: "جاری رکھیں",
    lblSpeed: "رفتار",
    deleteBtn: "حذف کریں",
    docLangLabels: { auto: "خودکار شناخت", Arabic: "عربی", English: "انگریزی", Urdu: "اردو", Mixed: "مخلوط / دو لسانی" },
    transLangLabels: { English: "انگریزی", Arabic: "عربی", Urdu: "اردو", Hindi: "ہندی" },
    ocrLangLabels: { "ara+eng": "عربی + انگریزی (تجویز کردہ)", ara: "عربی", eng: "انگریزی", "urd+ara+eng": "اردو + عربی + انگریزی" },
    lookingUpWord: (w) => `«${w}» تلاش کیا جا رہا ہے…`,
    confidencePct: (p) => `درستگی ${p}%`,
    wordsMapped: (n) => `${n} الفاظ اسکین ہو گئے`,
    savedWordsCount: (n) => `${n} محفوظ الفاظ`,
    bookmarksCount: (n) => `${n} بک مارکس`,
    linesCount: (n) => `${n} سطریں`,
    notesCount: (n) => `${n} محفوظ فوائد`,
    booksZero: "0 کتابیں",
    booksOne: "1 کتاب",
    booksTwo: "2 کتابیں",
    booksMany: (n) => `${n} کتابیں`,
  },
};

function getUiDict(lang = state.uiLang) {
  if (typeof UI_STRINGS === "undefined") return {};
  return UI_STRINGS[lang] || UI_STRINGS.ar || {};
}

function formatBookCount(count) {
  const dict = getUiDict();
  if (count === 0) return dict.booksZero;
  if (count === 1) return dict.booksOne;
  if (count === 2) return dict.booksTwo;
  return dict.booksMany(count);
}

function applyUiLanguage(lang) {
  const valid = UI_STRINGS[lang] ? lang : "ar";
  state.uiLang = valid;
  storageSet("captionReader.uiLang", valid);
  const dict = UI_STRINGS[valid];

  document.documentElement.lang = valid;
  document.documentElement.dir = dict.dir;
  document.title = dict.pageTitle;
  syncPreparedReaderSettings();
  syncPublicWebUi();

  const appTitleEl = document.querySelector("#appTitle");
  if (appTitleEl) appTitleEl.textContent = dict.appTitle;
  const appSubtitleEl = document.querySelector("#appSubtitle");
  if (appSubtitleEl) appSubtitleEl.textContent = dict.appSubtitle;

  const homeLangSelect = document.querySelector("#uiLangSelect");
  if (homeLangSelect) homeLangSelect.value = valid;
  const settingsLangSelect = document.querySelector("#settingsUiLangSelect");
  if (settingsLangSelect) settingsLangSelect.value = valid;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && typeof dict[key] === "string") {
      el.textContent = dict[key];
    }
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key && typeof dict[key] === "string") {
      el.setAttribute("placeholder", dict[key]);
    }
  });

  const studioToggle = document.querySelector("#drawStudioToggle");
  const studioRow = document.querySelector("#drawStudioRow");
  if (studioToggle && studioRow) {
    studioToggle.textContent = studioRow.classList.contains("is-hidden") ? dict.dtStudioClosed : dict.dtStudioOpen;
  }

  if (els.toggleApiKeyButton && els.geminiApiKeyInput) {
    els.toggleApiKeyButton.textContent = els.geminiApiKeyInput.type === "text" ? dict.hideBtn : dict.showBtn;
  }

  const settingsThemeName = document.querySelector("#settingsThemeName");
  if (settingsThemeName) {
    const def = getThemeDef(state.themeMode);
    settingsThemeName.textContent = def.names[valid] || def.names.ar;
  }

  populatePreferenceSelects();
  syncAttachedMediaUi();
  if (typeof syncLookupTriggerUi === "function") syncLookupTriggerUi();
  renderDictionary();
  renderBookmarks();
  renderFawaid();
  renderTranscript();
  renderCoverPickerGrid(coverPickerEls.notebookGrid, {
    selectedId: selectedNotebookCover,
    includePdfDefault: false,
    onSelect: (coverId) => {
      selectedNotebookCover = coverId;
    },
  });
  renderThemePickerGrid();
  void renderLibrary();
  window.dispatchEvent(new CustomEvent("mutalaah:langchange", { detail: { lang: valid } }));
}

const themePickerEls = {
  backdrop: document.querySelector("#themePickerBackdrop"),
  panel: document.querySelector("#themePickerPanel"),
  closeBtn: document.querySelector("#closeThemePickerButton"),
  grid: document.querySelector("#themePickerGrid"),
};

function renderThemePickerGrid() {
  if (!themePickerEls.grid) return;
  const lang = state.uiLang || "ar";
  themePickerEls.grid.replaceChildren();
  for (const theme of APP_THEMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-card" + (state.themeMode === theme.id ? " is-active" : "");
    btn.dataset.themeId = theme.id;

    const bar = document.createElement("div");
    bar.className = "theme-swatch-bar";
    for (const color of theme.swatches) {
      const seg = document.createElement("span");
      seg.style.background = color;
      bar.appendChild(seg);
    }

    const title = document.createElement("strong");
    title.textContent = theme.names[lang] || theme.names.ar;

    const desc = document.createElement("small");
    desc.textContent = theme.desc[lang] || theme.desc.ar;

    btn.append(bar, title, desc);
    btn.addEventListener("click", () => {
      setThemeMode(theme.id, { announce: true });
      renderThemePickerGrid();
      closeThemePickerModal();
    });
    themePickerEls.grid.appendChild(btn);
  }
}

function openThemePickerModal() {
  if (!themePickerEls.backdrop || !themePickerEls.panel) return;
  renderThemePickerGrid();
  themePickerEls.backdrop.classList.remove("is-hidden");
  themePickerEls.backdrop.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => themePickerEls.panel.classList.add("is-open"));
}

function closeThemePickerModal() {
  if (!themePickerEls.backdrop || !themePickerEls.panel) return;
  themePickerEls.panel.classList.remove("is-open");
  window.setTimeout(() => {
    themePickerEls.backdrop.classList.add("is-hidden");
    themePickerEls.backdrop.setAttribute("aria-hidden", "true");
  }, 160);
}

themePickerEls.closeBtn?.addEventListener("click", closeThemePickerModal);
themePickerEls.backdrop?.addEventListener("click", (event) => {
  if (event.target === themePickerEls.backdrop) closeThemePickerModal();
});
document.querySelector("#settingsOpenThemesButton")?.addEventListener("click", () => {
  els.settingsPanel?.classList.add("is-hidden");
  openThemePickerModal();
});
document.querySelector("#uiLangSelect")?.addEventListener("change", (event) => {
  applyUiLanguage(event.target.value);
});
document.querySelector("#settingsUiLangSelect")?.addEventListener("change", (event) => {
  applyUiLanguage(event.target.value);
});

// (UI language & theme applied in bootstrapMutalaahApp())


/* === v36: Dynamic Toolbar Dropdowns, Outer Margin Rail, Continuous Paper Flow (V/H),
       Sentence Lookup, Photoshop HSV Color Ball & Unified Conflict-Free Shortcuts === */
const v36Popovers = [
  document.querySelector("#lookupMenuPopover"),
  document.querySelector("#viewMenuPopover"),
  document.querySelector("#moreMenuPopover"),
  document.querySelector("#colorWheelPopover"),
];

let activeToolbarPopoverContext = null;

function clearToolbarPopoverInlinePosition(popover) {
  if (!popover) return;
  for (const property of ["position", "top", "left", "right", "width", "minWidth", "maxWidth", "maxHeight", "overflowY"]) {
    popover.style[property] = "";
  }
}

function positionToolbarPopover(trigger, popover) {
  if (!trigger || !popover || !popover.classList.contains("toolbar-popover")) return;

  // On phones/tablets, position the menu against the reader viewport, not the
  // tiny RTL/LTR trigger wrapper. This prevents the menu being clipped off-screen.
  if (!window.matchMedia("(max-width: 980px)").matches) {
    clearToolbarPopoverInlinePosition(popover);
    return;
  }

  const reader = document.querySelector("#readerScreen");
  const bounds = reader?.getBoundingClientRect();
  const triggerRect = trigger.getBoundingClientRect();
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

  const horizontalGutter = Math.min(8, Math.max(4, bounds.width / 30));
  const availableWidth = Math.max(160, bounds.width - horizontalGutter * 2);
  const preferredWidth = popover.classList.contains("toolbar-popover-wide") ? 320 : 300;
  const width = Math.min(preferredWidth, availableWidth);
  const centeredLeft = triggerRect.left + triggerRect.width / 2 - width / 2;
  const left = Math.max(
    bounds.left + horizontalGutter,
    Math.min(centeredLeft, bounds.right - width - horizontalGutter),
  );

  let top = triggerRect.bottom + 8;
  const availableHeight = Math.max(150, bounds.bottom - top - 8);
  const maxHeight = Math.min(480, availableHeight);
  if (top + Math.min(maxHeight, 180) > bounds.bottom - 8) {
    top = Math.max(bounds.top + 8, bounds.bottom - maxHeight - 8);
  }

  const toolbarRect = trigger.closest(".reader-toolbar")?.getBoundingClientRect();
  const offsetTop = toolbarRect ? toolbarRect.top : 0;
  const offsetLeft = toolbarRect ? toolbarRect.left : 0;

  Object.assign(popover.style, {
    position: "fixed",
    top: `${Math.round(top - offsetTop)}px`,
    left: `${Math.round(left - offsetLeft)}px`,
    right: "auto",
    width: `${Math.round(width)}px`,
    minWidth: "0",
    maxWidth: `${Math.round(availableWidth)}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    overflowY: "auto",
  });
}

function closeAllToolbarPopovers(except = null) {
  for (const pop of v36Popovers) {
    if (pop && pop !== except) {
      pop.classList.add("is-hidden");
      if (pop.classList.contains("toolbar-popover")) clearToolbarPopoverInlinePosition(pop);
    }
  }
  if (activeToolbarPopoverContext?.popover !== except) activeToolbarPopoverContext = null;
}

function wireToolbarPopover(triggerId, popoverId) {
  const trigger = document.querySelector(triggerId);
  const popover = document.querySelector(popoverId);
  if (!trigger || !popover) return;
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    const opening = popover.classList.contains("is-hidden");
    closeAllToolbarPopovers(opening ? popover : null);
    popover.classList.toggle("is-hidden", !opening);
    trigger.setAttribute("aria-expanded", String(opening));
    if (opening && popoverId === "#colorWheelPopover") drawHsvColorWheel();
    if (opening && popover.classList.contains("toolbar-popover")) {
      activeToolbarPopoverContext = { trigger, popover };
      positionToolbarPopover(trigger, popover);
    } else if (!opening && activeToolbarPopoverContext?.popover === popover) {
      activeToolbarPopoverContext = null;
      clearToolbarPopoverInlinePosition(popover);
    }
  });
  popover.addEventListener("click", (event) => event.stopPropagation());
}

window.addEventListener("resize", () => {
  if (activeToolbarPopoverContext) {
    positionToolbarPopover(activeToolbarPopoverContext.trigger, activeToolbarPopoverContext.popover);
  }
});

wireToolbarPopover("#lookupMenuTrigger", "#lookupMenuPopover");
wireToolbarPopover("#viewMenuTrigger", "#viewMenuPopover");
wireToolbarPopover("#moreMenuTrigger", "#moreMenuPopover");
wireToolbarPopover("#colorWheelTriggerBtn", "#colorWheelPopover");

document.addEventListener("click", () => closeAllToolbarPopovers());

document.querySelectorAll("[data-proxy-click]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const sel = btn.getAttribute("data-proxy-click");
    closeAllToolbarPopovers();
    if (sel) document.querySelector(sel)?.click();
  });
});

const railMeaningsBtn = document.querySelector("#railMeaningsBtn");
railMeaningsBtn?.addEventListener("click", () => {
  setShowSavedAnnotations(!state.showSavedAnnotations);
  railMeaningsBtn.classList.toggle("is-active", state.showSavedAnnotations);
});
railMeaningsBtn?.classList.toggle("is-active", state.showSavedAnnotations);

function syncAllZoomLabels() {
  const txt = `${Math.round(state.zoom * 100)}%`;
  if (els.zoomValue) els.zoomValue.textContent = txt;
  const pv = document.querySelector("#popoverZoomValue");
  if (pv) pv.textContent = txt;
}
document.querySelector("#popoverZoomOutBtn")?.addEventListener("click", () => {
  changePdfZoom(-0.1);
  syncAllZoomLabels();
});
document.querySelector("#popoverZoomInBtn")?.addEventListener("click", () => {
  changePdfZoom(0.1);
  syncAllZoomLabels();
});
els.zoomOutButton?.addEventListener("click", () => setTimeout(syncAllZoomLabels, 10));
els.zoomInButton?.addEventListener("click", () => setTimeout(syncAllZoomLabels, 10));

document.querySelectorAll("#lookupMenuPopover .popover-menu-item").forEach((btn) => {
  btn.addEventListener("click", () => closeAllToolbarPopovers());
});

// --- Continuous Flow Paper Modes (single | spread | flow-vertical | flow-horizontal) ---
function setViewMode(mode, { rerender = true } = {}) {
  const valid = ["single", "spread", "flow-vertical", "flow-horizontal"].includes(mode) ? mode : "single";
  const prev = state.viewMode;
  state.viewMode = valid;
  storageSet("captionReader.viewMode", valid);

  const isSpread = valid === "spread";
  const isFlowV = valid === "flow-vertical";
  const isFlowH = valid === "flow-horizontal";
  const isRtl = isRtlSpreadBook();

  state.spreadMode = isSpread;
  storageSet("captionReader.spreadMode", String(isSpread));

  els.readerScreen.classList.toggle("spread-mode", isSpread);
  els.readerScreen.classList.toggle("rtl-spread", (isSpread || isFlowH) && isRtl);
  els.readerScreen.classList.toggle("flow-vertical-mode", isFlowV);
  els.readerScreen.classList.toggle("flow-horizontal-mode", isFlowH);

  document.querySelectorAll("[data-view-mode]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.viewMode === valid);
  });

  if (prev !== valid && rerender && state.pdfBackend) {
    requestAnimationFrame(() => rerenderPdfAtZoom());
  }
}

document.querySelectorAll("[data-view-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setViewMode(btn.dataset.viewMode || "single");
    closeAllToolbarPopovers();
  });
});

// Natural smooth horizontal wheel scrolling in Seamless Horizontal Paper mode
els.pdfScroll?.addEventListener("wheel", (event) => {
  if (state.viewMode !== "flow-horizontal" || event.ctrlKey) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault();
    const dir = isRtlSpreadBook() ? -1 : 1;
    els.pdfScroll.scrollLeft += event.deltaY * dir;
  }
}, { passive: false });

// (View mode applied in bootstrapMutalaahApp())

// --- Sentence Lookup Mode & Modal ---
const sentenceEls = {
  modeBtn: document.querySelector("#sentenceModeButton"),
  backdrop: document.querySelector("#sentenceLookupBackdrop"),
  panel: document.querySelector("#sentenceLookupPanel"),
  closeBtn: document.querySelector("#closeSentenceLookupButton"),
  loading: document.querySelector("#sentenceLookupLoading"),
  error: document.querySelector("#sentenceLookupError"),
  content: document.querySelector("#sentenceLookupContent"),
  original: document.querySelector("#sentenceOriginalText"),
  translation: document.querySelector("#sentenceTranslationText"),
  meaning: document.querySelector("#sentenceMeaningText"),
  grammarSection: document.querySelector("#sentenceGrammarSection"),
  grammar: document.querySelector("#sentenceGrammarText"),
  keywordsSection: document.querySelector("#sentenceKeywordsSection"),
  keywordsList: document.querySelector("#sentenceKeywordsList"),
  saveBtn: document.querySelector("#sentenceSaveFawaidButton"),
};

function syncLookupTriggerUi() {
  const trigger = document.querySelector("#lookupMenuTrigger");
  const label = document.querySelector("#lookupModeActiveLabel");
  const isAr = state.uiLang === "ar" || state.uiLang === "ur";
  const active = state.lookupMode || state.sentenceMode || state.boxMode;
  trigger?.classList.toggle("is-active", active);
  sentenceEls.modeBtn?.classList.toggle("is-active", state.sentenceMode);
  sentenceEls.modeBtn?.setAttribute("aria-pressed", String(state.sentenceMode));
  els.boxModeButton?.classList.toggle("is-active", state.boxMode);
  const d = getUiDict();
  if (label) {
    if (state.sentenceMode) label.textContent = d.sentenceShort || "Sentence";
    else if (state.boxMode) label.textContent = d.boxShort || "Box";
    else label.textContent = d.wordLookup || "Lookup";
  }
}

function setSentenceMode(enabled) {
  if (enabled && !canUseProFeatures()) { showProLockedNotice(); enabled = false; }
  const next = Boolean(enabled && state.lookupAvailable);
  state.sentenceMode = next;
  if (next) {
    if (state.lookupMode) setLookupMode(false);
    if (state.boxMode) setBoxMode(false);
    if (state.drawMode) setDrawMode(false);
    els.settingsPanel?.classList.add("is-hidden");
    els.dictionaryPanel?.classList.add("is-hidden");
    state.zoomAnchorPage = null;
    syncActivePageFromViewport({ triggerPrefetch: false });
    if (pageOcrModeEnabled()) {
      void prefetchPageWordMaps(state.currentPage);
    }
    const d = getUiDict();
    showToast(d.sentenceModeToast || "Sentence lookup on: hover & click any sentence to analyze it.", { duration: 2800 });
  } else {
    clearActiveWordHighlight();
  }
  refreshLookupLayerState();
  syncLookupTriggerUi();
}

sentenceEls.modeBtn?.addEventListener("click", () => setSentenceMode(!state.sentenceMode));
els.boxModeButton?.addEventListener("click", () => {
  if (state.sentenceMode) state.sentenceMode = false;
  syncLookupTriggerUi();
});

function closeSentenceLookupModal() {
  sentenceEls.panel?.classList.remove("is-open");
  window.setTimeout(() => {
    sentenceEls.backdrop?.classList.add("is-hidden");
    sentenceEls.backdrop?.setAttribute("aria-hidden", "true");
  }, 160);
  clearActiveWordHighlight();
}

sentenceEls.closeBtn?.addEventListener("click", closeSentenceLookupModal);
sentenceEls.backdrop?.addEventListener("click", (e) => {
  if (e.target === sentenceEls.backdrop) closeSentenceLookupModal();
});

async function beginSentenceLookup({ sentence, pageNumber = null, pageText = "" }) {
  const clean = String(sentence || "").replace(/\s+/g, " ").trim();
  if (!clean) {
    showToast("Could not extract a sentence at that spot.", { kind: "warning" });
    return;
  }
  if (state.pauseOnLookup && Boolean(els.mediaElement && !els.mediaElement.paused)) els.mediaElement?.pause();
  state.currentSentenceResult = null;
  state.currentSentencePage = pageNumber || state.currentPage || 1;
  sentenceEls.loading?.classList.remove("is-hidden");
  sentenceEls.error?.classList.add("is-hidden");
  sentenceEls.content?.classList.add("is-hidden");
  if (sentenceEls.saveBtn) sentenceEls.saveBtn.disabled = true;
  sentenceEls.backdrop?.classList.remove("is-hidden");
  sentenceEls.backdrop?.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => sentenceEls.panel?.classList.add("is-open"));

  try {
    const res = await lookupSentenceWithGemini({
      sentence: clean,
      pageText,
      sourceLanguage: state.documentLanguage,
      targetLanguage: state.translationLanguage,
      dialect: state.arabicDialect,
      bookTitle: getCurrentBookTitleForAi(),
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
    });
    state.currentSentenceResult = res;
    setDirectionalText(sentenceEls.original, res.sentence || clean, { useReaderPreference: true });
    setDirectionalText(sentenceEls.translation, res.translation || "—");
    setDirectionalText(sentenceEls.meaning, res.meaning || "—");
    setDirectionalText(sentenceEls.grammar, res.grammar || "", { useReaderPreference: true });
    sentenceEls.grammarSection?.classList.toggle("is-hidden", !res.grammar);

    sentenceEls.keywordsList?.replaceChildren();
    for (const kw of res.keyWords || []) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "sentence-kw-chip";
      const wEl = document.createElement("strong");
      setDirectionalText(wEl, kw.word, { useReaderPreference: true });
      const mEl = document.createElement("span");
      mEl.textContent = kw.root ? `${kw.meaning} (${kw.root})` : kw.meaning;
      card.append(wEl, mEl);
      card.addEventListener("click", () => {
        closeSentenceLookupModal();
        void beginWordLookup({ word: kw.word, pageNumber: state.currentSentencePage, context: res.sentence || clean, extractionSource: "Sentence vocabulary" });
      });
      sentenceEls.keywordsList?.appendChild(card);
    }
    sentenceEls.keywordsSection?.classList.toggle("is-hidden", !(res.keyWords && res.keyWords.length));
    sentenceEls.loading?.classList.add("is-hidden");
    sentenceEls.content?.classList.remove("is-hidden");
    if (sentenceEls.saveBtn) sentenceEls.saveBtn.disabled = false;
  } catch (err) {
    sentenceEls.loading?.classList.add("is-hidden");
    if (sentenceEls.error) {
      sentenceEls.error.textContent = err instanceof Error ? publicServiceMessage(err.message) : "Could not analyze sentence.";
      sentenceEls.error.classList.remove("is-hidden");
    }
  }
}

sentenceEls.saveBtn?.addEventListener("click", () => {
  if (!state.currentSentenceResult) return;
  const r = state.currentSentenceResult;
  const title = (r.sentence || "").slice(0, 42) + ((r.sentence || "").length > 42 ? "…" : "");
  state.fawaid.unshift({
    id: `fawaid-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title: title || `Page ${state.currentSentencePage} sentence`,
    extractedText: r.sentence || "",
    translation: r.translation || "",
    meaning: r.meaning || "",
    notes: r.grammar || "",
    personalNote: "",
    documentName: state.pdfFile?.name || "",
    pageNumber: state.currentSentencePage || state.currentPage || 1,
    savedAt: new Date().toISOString(),
  });
  persistFawaid();
  closeSentenceLookupModal();
  showToast("Saved sentence analysis to Fawaid.", { kind: "success" });
});

// --- Photoshop-Style HSV Color Wheel / Gradient Ball ---
const wheelState = { h: 48, s: 0.96, v: 0.98, dragging: false };

function hsvToRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((n) => clampNumber(n, 0, 255).toString(16).padStart(2, "0")).join("");
}

function hexToHsv(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if ([r, g, b].some(Number.isNaN)) return null;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function drawHsvColorWheel() {
  const canvas = document.querySelector("#colorWheelCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const size = canvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 4;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const val = clampNumber(wheelState.v, 0.08, 1);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle < 0) angle += 360;
        const sat = clampNumber(dist / radius, 0, 1);
        const [r, g, b] = hsvToRgb(angle, sat, val);
        const idx = (y * size + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = dist > radius - 1.5 ? Math.round((radius - dist + 1.5) * 170) : 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  updateColorWheelCursorUi();
}

function updateColorWheelCursorUi() {
  const cursor = document.querySelector("#colorWheelCursor");
  const preview = document.querySelector("#colorWheelPreview");
  const hexInput = document.querySelector("#colorWheelHexInput");
  const dot = document.querySelector("#colorBallDot");
  const [r, g, b] = hsvToRgb(wheelState.h, wheelState.s, wheelState.v);
  const hex = rgbToHex(r, g, b);

  if (cursor) {
    const rad = (wheelState.h * Math.PI) / 180;
    const pctR = wheelState.s * 48;
    cursor.style.left = `${50 + Math.cos(rad) * pctR}%`;
    cursor.style.top = `${50 + Math.sin(rad) * pctR}%`;
    cursor.style.background = hex;
  }
  if (preview) preview.style.background = hex;
  if (dot) dot.style.background = hex;
  if (hexInput && document.activeElement !== hexInput) hexInput.value = hex;
}

function applyWheelColorToDraw() {
  const [r, g, b] = hsvToRgb(wheelState.h, wheelState.s, wheelState.v);
  state.drawColor = rgbToHex(r, g, b);
  if (state.drawTool === "eraser") state.drawTool = "pen";
  applyColorToActiveTextNote(state.drawColor);
  updateColorWheelCursorUi();
  syncDrawModeUi();
}

(function initHsvColorWheel() {
  const canvas = document.querySelector("#colorWheelCanvas");
  const slider = document.querySelector("#colorWheelValueSlider");
  const hexInput = document.querySelector("#colorWheelHexInput");
  if (!canvas) return;

  const pickAt = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const radius = rect.width / 2 - 2;
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle < 0) angle += 360;
    wheelState.h = angle;
    wheelState.s = clampNumber(Math.hypot(dx, dy) / Math.max(1, radius), 0, 1);
    applyWheelColorToDraw();
  };

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    wheelState.dragging = true;
    canvas.setPointerCapture?.(e.pointerId);
    pickAt(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!wheelState.dragging) return;
    pickAt(e.clientX, e.clientY);
  });
  window.addEventListener("pointerup", () => {
    wheelState.dragging = false;
  });

  slider?.addEventListener("input", () => {
    wheelState.v = clampNumber(Number(slider.value || 95) / 100, 0.08, 1);
    drawHsvColorWheel();
    applyWheelColorToDraw();
  });

  hexInput?.addEventListener("change", () => {
    const parsed = hexToHsv(hexInput.value.trim());
    if (!parsed) return;
    wheelState.h = parsed.h;
    wheelState.s = parsed.s;
    wheelState.v = Math.max(0.08, parsed.v);
    if (slider) slider.value = String(Math.round(wheelState.v * 100));
    drawHsvColorWheel();
    applyWheelColorToDraw();
  });

  drawHsvColorWheel();
})();

// --- UNIFIED, ZERO-CONFLICT KEYBOARD SHORTCUT DISPATCHER ---
function isAnyModalOpen() {
  return [
    els.lookupBackdrop,
    els.boxLookupBackdrop,
    sentenceEls.backdrop,
    document.querySelector("#newNotebookBackdrop"),
    document.querySelector("#coverPickerBackdrop"),
    document.querySelector("#addPageBackdrop"),
    document.querySelector("#themePickerBackdrop"),
    document.querySelector("#reviewBackdrop"),
  ].some((el) => el && !el.classList.contains("is-hidden"));
}

window.addEventListener("keydown", (event) => {
  if (els.readerScreen.classList.contains("is-hidden")) return;

  const activeEl = document.activeElement;
  const activeTag = activeEl?.tagName;
  const isTyping = ["INPUT", "SELECT", "TEXTAREA"].includes(activeTag)
    || Boolean(activeEl instanceof HTMLElement && activeEl.isContentEditable)
    || Boolean(event.target instanceof HTMLElement && event.target.isContentEditable);

  // 1. Draw mode Ctrl/Cmd + Z / Y (only when not typing)
  if ((event.metaKey || event.ctrlKey) && !event.altKey) {
    if (state.drawMode && !isTyping) {
      const k = event.key.toLowerCase();
      if (k === "z" && !event.shiftKey) {
        event.preventDefault();
        els.drawUndoButton?.click();
      } else if (k === "y" || (k === "z" && event.shiftKey)) {
        event.preventDefault();
        els.drawRedoButton?.click();
      }
    }
    // NEVER hijack browser Ctrl+F / Ctrl+S / Ctrl+L / Ctrl+P / Ctrl+T / Ctrl+D!
    return;
  }

  if (event.altKey) return;

  // 2. Single ordered Escape stack (closes ONLY the topmost open layer per press)
  if (event.key === "Escape") {
    if (state.editingTextNoteId) {
      finishEditingTextNotes();
      return;
    }
    if (isTyping) {
      activeEl?.blur?.();
      return;
    }
    const reviewBd = document.querySelector("#reviewBackdrop");
    if (reviewBd && !reviewBd.classList.contains("is-hidden")) {
      closeReviewSession();
      return;
    }
    if (sentenceEls.backdrop && !sentenceEls.backdrop.classList.contains("is-hidden")) {
      closeSentenceLookupModal();
      return;
    }
    if (els.lookupBackdrop && !els.lookupBackdrop.classList.contains("is-hidden")) {
      closeLookupPanel();
      return;
    }
    if (els.boxLookupBackdrop && !els.boxLookupBackdrop.classList.contains("is-hidden")) {
      closeBoxLookupModal();
      return;
    }
    if (v36Popovers.some((p) => p && !p.classList.contains("is-hidden"))) {
      closeAllToolbarPopovers();
      return;
    }
    if (els.settingsPanel && !els.settingsPanel.classList.contains("is-hidden")) {
      els.settingsPanel.classList.add("is-hidden");
      return;
    }
    if (els.dictionaryPanel && !els.dictionaryPanel.classList.contains("is-hidden")) {
      els.dictionaryPanel.classList.add("is-hidden");
      return;
    }
    if (els.fawaidPanel && !els.fawaidPanel.classList.contains("is-hidden")) {
      els.fawaidPanel.classList.add("is-hidden");
      return;
    }
    if (els.bookmarksPanel && !els.bookmarksPanel.classList.contains("is-hidden")) {
      els.bookmarksPanel.classList.add("is-hidden");
      return;
    }
    if (state.outlineOpen) {
      setOutlineOpen(false);
      return;
    }
    if (state.drawMode) {
      setDrawMode(false);
      return;
    }
    if (state.boxMode) {
      setBoxMode(false);
      return;
    }
    if (state.sentenceMode) {
      setSentenceMode(false);
      return;
    }
    if (state.lookupMode) {
      setLookupMode(false);
      return;
    }
    if (els.transcriptPanel && !els.transcriptPanel.classList.contains("is-hidden")) {
      els.transcriptPanel.classList.add("is-hidden");
      syncTranscriptDockLayout();
    }
    return;
  }

  // 3. Do not fire single-key shortcuts while typing or while any modal is open
  if (isTyping || isAnyModalOpen() || event.shiftKey) return;

  switch (event.code) {
    case "Space":
      if (state.mediaFile) {
        event.preventDefault();
        togglePlayback();
      }
      break;
    case "ArrowLeft":
      if (state.mediaFile) seekBy(-5);
      break;
    case "ArrowRight":
      if (state.mediaFile) seekBy(5);
      break;
    case "KeyL":
      event.preventDefault();
      setLookupMode(!state.lookupMode);
      break;
    case "KeyQ":
      event.preventDefault();
      setSentenceMode(!state.sentenceMode);
      break;
    case "KeyB":
      event.preventDefault();
      setBoxMode(!state.boxMode);
      break;
    case "KeyP":
      event.preventDefault();
      setDrawMode(!state.drawMode);
      break;
    case "KeyS":
      event.preventDefault();
      setViewMode(state.viewMode === "spread" ? "single" : "spread");
      break;
    case "KeyV":
      event.preventDefault();
      setViewMode(state.viewMode === "flow-vertical" ? "single" : "flow-vertical");
      break;
    case "KeyH":
      event.preventDefault();
      setViewMode(state.viewMode === "flow-horizontal" ? "single" : "flow-horizontal");
      break;
    case "KeyK":
      event.preventDefault();
      setTashkilMode(!state.tashkilMode);
      break;
    case "KeyM":
      event.preventDefault();
      setShowSavedAnnotations(!state.showSavedAnnotations);
      railMeaningsBtn?.classList.toggle("is-active", state.showSavedAnnotations);
      break;
    case "KeyW":
      event.preventDefault();
      openDedicatedHeatmapPage();
      break;
    case "KeyG":
      event.preventDefault();
      setOutlineOpen(!state.outlineOpen);
      break;
    case "KeyD":
      event.preventDefault();
      if (els.dictionaryPanel.classList.contains("is-hidden")) openDictionary();
      else els.dictionaryPanel.classList.add("is-hidden");
      break;
    case "KeyF":
      event.preventDefault();
      closeAllSideDrawers(els.fawaidPanel, { keepTranscript: true });
      els.fawaidPanel?.classList.toggle("is-hidden");
      if (!els.fawaidPanel?.classList.contains("is-hidden")) renderFawaid();
      break;
    case "KeyT":
      event.preventDefault();
      els.transcriptPanel?.classList.toggle("is-hidden");
      syncTranscriptDockLayout();
      if (!els.transcriptPanel?.classList.contains("is-hidden")) {
        renderTranscript();
        syncActiveTranscriptCue(state.activeCueIndex);
      }
      break;
    default:
      break;
  }
});


/* ==========================================================================
   v39: Unified Safe Bootstrap (Zero TDZ Risk) + Isolated Quran Space Bridge
   ========================================================================== */
window.__mutalaahBridge = {
  getUiLang: () => state.uiLang || "ar",
  getThemeMode: () => state.themeMode || "light",
  openThemes: () => openThemePickerModal(),
  showToast: (msg, opts) => showToast(msg, opts),
  getGeminiConfig: () => ({
    apiKey: state.geminiApiKey || "",
    model: state.geminiModel || DEFAULT_GEMINI_MODEL,
    configured: Boolean(state.geminiConfigured || state.geminiApiKey),
  }),
  lookupWord: ({ word, context = "", surahMeta = null, ayahNumber = null } = {}) => {
    const clean = cleanWord(word);
    if (!clean) return;
    const surahLabel = surahMeta ? `${surahMeta.name} (${surahMeta.number}:${ayahNumber || 1})` : "القرآن الكريم";
    const docName = surahMeta ? `القرآن الكريم · ${surahMeta.name}` : "القرآن الكريم";
    void beginWordLookup({
      word: clean,
      originalWord: word,
      pageNumber: ayahNumber || null,
      context: context || "",
      extractionSource: `القرآن الكريم · ${surahLabel}`,
      documentName: docName,
      sourceKind: "quran",
    });
  },
  openDictionary: ({ filter = "quran" } = {}) => {
    const hasQuranWords = state.dictionary.some((e) => isQuranEntry(e));
    openDictionary({ toggle: true, defaultFilter: hasQuranWords ? filter : "all" });
  },
  getDictionaryCount: () => state.dictionary.length,
  isWordSaved: (word) => Boolean(findSavedEntry(word)),
  returnHomeFromQuran: () => {
    const qScreen = document.querySelector("#quranScreen");
    qScreen?.classList.add("is-hidden");
    els.dictionaryPanel?.classList.add("is-hidden");
    els.setupScreen?.classList.remove("is-hidden");
    void renderLibrary();
  },
};

function openQuranSpace() {
  const qScreen = document.querySelector("#quranScreen");
  if (!qScreen) return;
  closeAllSideDrawers(null, { keepTranscript: false });
  els.setupScreen?.classList.add("is-hidden");
  els.readerScreen?.classList.add("is-hidden");
  qScreen.classList.remove("is-hidden");
  renderDictionary();
  window.dispatchEvent(new CustomEvent("mutalaah:quran-open"));
}

document.querySelector("#openQuranSpaceBtn")?.addEventListener("click", openQuranSpace);
document.querySelector("#emptyOpenQuranBtn")?.addEventListener("click", openQuranSpace);



// --- Full-Fledged Spaced-Repetition & Active Recall Review Studio ---
const reviewStudio = {
  queue: [],
  cursor: 0,
  mode: "flashcard", // "flashcard" | "quiz" | "type"
  scope: "due",      // "due" | "all" | "current-book" | "quran" | "weak"
  bookFilter: "",    // "" = all books, otherwise exact entry.documentName
  pageSpec: "",      // e.g. "5", "10-20", "1, 4, 8-12"
  reverse: false,
  revealed: false,
  quizAnswered: false,
  typeChecked: false,
  isPracticeMode: false,
  sessionCounts: { again: 0, hard: 0, good: 0, easy: 0 },
  missedIds: new Set(),
};

function normalizeReviewDigits(value) {
  return String(value || "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function parseReviewPageSpec(raw) {
  const normalized = normalizeReviewDigits(raw)
    .replace(/[،;]/g, ",")
    .replace(/\s*(?:–|—|\.\.|to|إلى|الى|تا)\s*/gi, "-")
    .replace(/\s*-\s*/g, "-")
    .trim();

  if (!normalized) {
    return { active: false, pages: new Set(), invalid: false };
  }

  const pages = new Set();
  let invalid = false;
  const parts = normalized.split(/[,\s]+/).filter(Boolean);

  for (const part of parts) {
    const rangeMatch = /^(\d+)-(\d+)$/.exec(part);
    if (rangeMatch) {
      let start = Number(rangeMatch[1]);
      let end = Number(rangeMatch[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
        invalid = true;
        continue;
      }
      if (start > end) [start, end] = [end, start];
      const cappedEnd = Math.min(end, start + 5000);
      for (let p = start; p <= cappedEnd; p += 1) pages.add(p);
      continue;
    }
    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (Number.isInteger(p) && p >= 1) pages.add(p);
      else invalid = true;
      continue;
    }
    invalid = true;
  }

  return { active: pages.size > 0 || invalid, pages, invalid };
}

function formatPageSetCompact(pageSet) {
  const nums = [...pageSet].filter((n) => Number.isInteger(n) && n >= 1).sort((a, b) => a - b);
  if (!nums.length) return "";
  const ranges = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i < nums.length; i += 1) {
    const cur = nums[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`);
      start = prev = cur;
    }
  }
  ranges.push(start === prev ? String(start) : `${start}-${prev}`);
  return ranges.join(", ");
}

function getReviewBookChoices() {
  const counts = new Map();
  for (const entry of state.dictionary) {
    const name = String(entry?.documentName || "").trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const currentDocName = String(state.pdfFile?.name || "").trim();
  if (currentDocName && !counts.has(currentDocName)) {
    counts.set(currentDocName, 0);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({
      name,
      label: name.replace(/\.pdf$/i, ""),
      count,
      isCurrent: Boolean(currentDocName && name === currentDocName),
    }))
    .sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });
}

function getReviewFilteredPool({ bookFilter = reviewStudio.bookFilter, pageSpec = reviewStudio.pageSpec } = {}) {
  const effectiveBook = String(bookFilter || "").trim();
  const bookPool = effectiveBook
    ? state.dictionary.filter((e) => String(e?.documentName || "").trim() === effectiveBook)
    : state.dictionary;

  const parsedPages = parseReviewPageSpec(pageSpec);
  const pool = parsedPages.active
    ? bookPool.filter((e) => {
        const p = Number(e?.pageNumber);
        return Number.isInteger(p) && parsedPages.pages.has(p);
      })
    : bookPool;

  return { pool, bookPool, parsedPages };
}

function populateReviewBookAndPageControls() {
  const bookSelect = document.querySelector("#reviewBookSelect");
  const pagesInput = document.querySelector("#reviewPagesInput");
  const pagesWrap = document.querySelector("#reviewPagesWrap");
  const clearBtn = document.querySelector("#reviewPagesClearBtn");
  const curPageBtn = document.querySelector("#reviewCurrentPageBtn");
  const countPill = document.querySelector("#reviewFilterCount");
  const chipsContainer = document.querySelector("#reviewPageChips");

  const books = getReviewBookChoices();
  if (bookSelect) {
    bookSelect.replaceChildren();
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = `All books / PDFs (${state.dictionary.length})`;
    bookSelect.appendChild(allOpt);
    for (const book of books) {
      const opt = document.createElement("option");
      opt.value = book.name;
      opt.textContent = `${book.label} (${book.count})${book.isCurrent ? " · Current" : ""}`;
      bookSelect.appendChild(opt);
    }
    if (reviewStudio.bookFilter && !books.some((b) => b.name === reviewStudio.bookFilter)) {
      reviewStudio.bookFilter = "";
    }
    bookSelect.value = reviewStudio.bookFilter;
  }

  const { pool, bookPool, parsedPages } = getReviewFilteredPool();

  if (pagesInput && document.activeElement !== pagesInput && pagesInput.value !== reviewStudio.pageSpec) {
    pagesInput.value = reviewStudio.pageSpec;
  }
  pagesWrap?.classList.toggle("is-invalid", parsedPages.invalid);
  clearBtn?.classList.toggle("is-hidden", !String(reviewStudio.pageSpec || "").trim());

  const currentDocName = String(state.pdfFile?.name || "").trim();
  const curPageNum = Number(state.currentPage || 0);
  if (curPageBtn) {
    const showCurPage = Boolean(currentDocName && Number.isInteger(curPageNum) && curPageNum >= 1);
    curPageBtn.classList.toggle("is-hidden", !showCurPage);
    if (showCurPage) {
      const isActive = reviewStudio.bookFilter === currentDocName
        && parsedPages.active
        && !parsedPages.invalid
        && parsedPages.pages.size === 1
        && parsedPages.pages.has(curPageNum);
      curPageBtn.textContent = `This page (p. ${curPageNum})`;
      curPageBtn.classList.toggle("is-active", isActive);
      curPageBtn.setAttribute("aria-pressed", String(isActive));
    }
  }

  if (countPill) {
    countPill.textContent = `${pool.length} ${pool.length === 1 ? "word" : "words"}`;
  }

  if (chipsContainer) {
    const pageCounts = new Map();
    for (const entry of bookPool) {
      const p = Number(entry?.pageNumber);
      if (Number.isInteger(p) && p >= 1) {
        pageCounts.set(p, (pageCounts.get(p) || 0) + 1);
      }
    }
    const sortedPages = [...pageCounts.entries()].sort((a, b) => a[0] - b[0]);
    const showChips = sortedPages.length > 0 && (Boolean(reviewStudio.bookFilter) || sortedPages.length <= 40);
    chipsContainer.replaceChildren();
    chipsContainer.classList.toggle("is-hidden", !showChips);

    if (showChips) {
      for (const [pageNum, cnt] of sortedPages) {
        const chip = document.createElement("button");
        chip.type = "button";
        const active = parsedPages.pages.has(pageNum);
        chip.className = `review-page-chip${active ? " is-active" : ""}`;
        chip.setAttribute("aria-pressed", String(active));
        chip.innerHTML = `p. ${pageNum}<small>(${cnt})</small>`;
        chip.addEventListener("click", () => {
          const nextSet = new Set(parseReviewPageSpec(reviewStudio.pageSpec).pages);
          if (nextSet.has(pageNum)) nextSet.delete(pageNum);
          else nextSet.add(pageNum);
          reviewStudio.pageSpec = formatPageSetCompact(nextSet);
          const inputEl = document.querySelector("#reviewPagesInput");
          if (inputEl) inputEl.value = reviewStudio.pageSpec;
          restartReviewWithCurrentFilters();
        });
        chipsContainer.appendChild(chip);
      }
    }
  }
}

function restartReviewWithCurrentFilters() {
  reviewStudio.cursor = 0;
  reviewStudio.sessionCounts = { again: 0, hard: 0, good: 0, easy: 0 };
  reviewStudio.missedIds = new Set();
  buildReviewQueueForScope(reviewStudio.scope);
  renderReviewCard();
}

function updateDictionaryReviewBadge() {
  const btn = document.querySelector("#reviewDictionaryButton");
  if (!btn) return;
  const stats = getReviewStats(state.dictionary);
  if (!stats.total) {
    btn.textContent = "Review Vocabulary";
  } else if (stats.due > 0) {
    btn.textContent = `Review Vocabulary · ${stats.due} due`;
  } else {
    btn.textContent = `Practice Vocabulary · ${stats.total} saved`;
  }
}

function formatEntryMorphologySummary(entry) {
  const parts = [];
  const m = entry?.arabicMorphology;
  if (m && typeof m === "object") {
    if (m.root) parts.push(`Root: ${m.root}`);
    if (m.pattern) parts.push(`Pattern: ${m.pattern}`);
    if (m.form) parts.push(`Form: ${m.form}`);
    if (m.tense) parts.push(m.tense);
    if (m.past || m.present) parts.push([m.past, m.present, m.imperative].filter(Boolean).join(" / "));
    if (m.plural) parts.push(`Pl: ${m.plural}`);
    if (m.singular && m.plural) parts.push(`Sg: ${m.singular}`);
  }
  if (entry?.partOfSpeech) parts.push(entry.partOfSpeech);
  if (entry?.grammarLabel) parts.push(entry.grammarLabel);
  if (entry?.pronunciation) parts.push(entry.pronunciation);
  return parts.filter(Boolean).join(" · ");
}

function refreshReviewStatsBar() {
  const { pool } = getReviewFilteredPool();
  const stats = getReviewStats(pool);
  const daily = getDailyReviewStats();
  const setTxt = (id, val) => {
    const el = document.querySelector(id);
    if (el) el.textContent = String(val);
  };
  setTxt("#reviewStatDue", stats.due);
  setTxt("#reviewStatMastered", stats.mastered);
  setTxt("#reviewStatToday", daily.reviewedToday);
  setTxt("#reviewStatStreak", daily.streak);
  updateDictionaryReviewBadge();
}

function buildReviewQueueForScope(scope, { customEntries = null } = {}) {
  if (Array.isArray(customEntries)) {
    reviewStudio.queue = [...customEntries];
    reviewStudio.isPracticeMode = true;
    return;
  }
  const currentDocName = state.pdfFile?.name || "";
  const { pool, parsedPages } = getReviewFilteredPool();
  const effectiveScope = (scope === "current-book" && reviewStudio.bookFilter) ? "all" : scope;
  const list = filterReviewEntries(pool, {
    scope: effectiveScope,
    currentDocName,
    isQuranFn: (e) => (typeof isQuranEntry === "function" ? isQuranEntry(e) : e?.sourceKind === "quran"),
  });

  if (effectiveScope === "due" && !list.length && pool.length) {
    reviewStudio.queue = getPracticeEntries(pool);
    reviewStudio.isPracticeMode = true;
    const hasFilter = Boolean(reviewStudio.bookFilter || parsedPages.active);
    showToast(
      hasFilter
        ? `No due words in this filter — practicing all ${pool.length} matching words.`
        : "All caught up! Starting free practice across your saved words.",
      { duration: 2200 },
    );
  } else {
    reviewStudio.queue = list;
    reviewStudio.isPracticeMode = effectiveScope !== "due";
  }
}

function syncReviewControlsUi() {
  document.querySelectorAll("#reviewModeTabs [data-review-mode]").forEach((tab) => {
    const active = tab.dataset.reviewMode === reviewStudio.mode;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  const scopeSel = document.querySelector("#reviewScopeSelect");
  if (scopeSel && scopeSel.value !== reviewStudio.scope) scopeSel.value = reviewStudio.scope;
  const revBtn = document.querySelector("#reviewReverseToggle");
  if (revBtn) {
    revBtn.classList.toggle("is-active", reviewStudio.reverse);
    revBtn.setAttribute("aria-pressed", String(reviewStudio.reverse));
  }
  populateReviewBookAndPageControls();
}

function closeReviewSession() {
  const backdrop = document.querySelector("#reviewBackdrop");
  backdrop?.classList.add("is-hidden");
  backdrop?.setAttribute("aria-hidden", "true");
  reviewStudio.queue = [];
  reviewStudio.cursor = 0;
  reviewStudio.revealed = false;
  reviewStudio.quizAnswered = false;
  reviewStudio.typeChecked = false;
  updateDictionaryReviewBadge();
}

function populateAnswerDetails(entry) {
  const meaningEl = document.querySelector("#reviewMeaning");
  const transEl = document.querySelector("#reviewTranslation");
  const morphBlock = document.querySelector("#reviewMorphBlock");
  const morphEl = document.querySelector("#reviewMorph");
  const exBlock = document.querySelector("#reviewExampleBlock");
  const exEl = document.querySelector("#reviewExample");
  const transBlock = document.querySelector("#reviewTranslationBlock");
  const meaningBlock = document.querySelector("#reviewMeaningBlock");

  const wordText = entry.vocalizedForm || entry.word || entry.lemma || "";
  if (reviewStudio.reverse) {
    if (transBlock?.querySelector("small")) transBlock.querySelector("small").textContent = "Target Word";
    setDirectionalText(transEl, wordText);
    if (meaningBlock?.querySelector("small")) meaningBlock.querySelector("small").textContent = "Meaning";
    setDirectionalText(meaningEl, entry.meaning || entry.translation || "");
  } else {
    if (transBlock?.querySelector("small")) transBlock.querySelector("small").textContent = "Translation";
    setDirectionalText(transEl, entry.translation || "—");
    if (meaningBlock?.querySelector("small")) meaningBlock.querySelector("small").textContent = "Meaning";
    setDirectionalText(meaningEl, entry.meaning || "—");
  }

  const morphText = formatEntryMorphologySummary(entry);
  if (morphBlock && morphEl) {
    morphBlock.classList.toggle("is-hidden", !morphText);
    if (morphText) setDirectionalText(morphEl, morphText);
  }
  const exText = Array.isArray(entry.examples) && entry.examples.length ? String(entry.examples[0] || "").trim() : "";
  if (exBlock && exEl) {
    exBlock.classList.toggle("is-hidden", !exText);
    if (exText) setDirectionalText(exEl, exText);
  }

  const previews = previewIntervals(entry);
  for (const rating of ["again", "hard", "good", "easy"]) {
    const el = document.querySelector(`[data-grade-interval="${rating}"]`);
    if (el) el.textContent = previews[rating] || "";
  }
}

function renderReviewSummary() {
  renderDictionary();
  refreshReviewStatsBar();

  const bodyEl = document.querySelector("#reviewBody");
  const headerEl = document.querySelector(".review-card-header");
  const grades = document.querySelector("#reviewGradeButtons");
  const completeEl = document.querySelector("#reviewComplete");
  const completeHeading = document.querySelector("#reviewCompleteHeading");
  const completeText = document.querySelector("#reviewCompleteText");
  const summaryGrid = document.querySelector("#reviewSummaryGrid");
  const missedBtn = document.querySelector("#reviewMissedButton");
  const fill = document.querySelector("#reviewProgressFill");

  bodyEl?.classList.add("is-hidden");
  headerEl?.classList.add("is-hidden");
  grades?.classList.add("is-hidden");
  completeEl?.classList.remove("is-hidden");
  if (fill) fill.style.width = "100%";

  const { again, hard, good, easy } = reviewStudio.sessionCounts;
  const total = again + hard + good + easy;
  const correct = good + easy;
  const accuracy = total ? Math.round((correct / total) * 100) : 100;
  const daily = getDailyReviewStats();
  const hasBookOrPageFilter = Boolean(reviewStudio.bookFilter || String(reviewStudio.pageSpec || "").trim());

  if (completeHeading) {
    completeHeading.textContent = total ? "Session Complete!" : "No matching words";
  }
  if (completeText) {
    completeText.textContent = total
      ? `Reviewed ${total} ${total === 1 ? "card" : "cards"} · ${accuracy}% recall accuracy · ${daily.streak}-day streak`
      : (hasBookOrPageFilter
          ? "No saved words match this book or page filter. Clear the page filter or pick another book."
          : "Try switching deck scope (e.g., All saved words) to keep practicing.");
  }
  if (summaryGrid) {
    summaryGrid.innerHTML = total
      ? `<div class="review-sum-box sum-again"><strong>${again}</strong><span>Again</span></div>
         <div class="review-sum-box sum-hard"><strong>${hard}</strong><span>Hard</span></div>
         <div class="review-sum-box sum-good"><strong>${good}</strong><span>Good</span></div>
         <div class="review-sum-box sum-easy"><strong>${easy}</strong><span>Easy</span></div>`
      : "";
  }
  if (missedBtn) {
    const missedCount = reviewStudio.missedIds.size;
    missedBtn.classList.toggle("is-hidden", missedCount === 0);
    missedBtn.textContent = `Review missed (${missedCount})`;
  }
}

function renderReviewCard() {
  const backdrop = document.querySelector("#reviewBackdrop");
  if (!backdrop) return;
  refreshReviewStatsBar();
  syncReviewControlsUi();

  const entry = reviewStudio.queue[reviewStudio.cursor];
  if (!entry) {
    renderReviewSummary();
    return;
  }

  const headerEl = document.querySelector(".review-card-header");
  const bodyEl = document.querySelector("#reviewBody");
  const completeEl = document.querySelector("#reviewComplete");
  const progress = document.querySelector("#reviewProgress");
  const fill = document.querySelector("#reviewProgressFill");
  const sourceBadge = document.querySelector("#reviewSourceBadge");
  const accPill = document.querySelector("#reviewAccuracyPill");
  const word = document.querySelector("#reviewWord");
  const context = document.querySelector("#reviewContext");
  const hintBox = document.querySelector("#reviewHintBox");
  const revealBtn = document.querySelector("#reviewRevealButton");
  const quizArea = document.querySelector("#reviewQuizArea");
  const quizOptions = document.querySelector("#reviewQuizOptions");
  const quizFeedback = document.querySelector("#reviewQuizFeedback");
  const quizNextBtn = document.querySelector("#reviewQuizNextButton");
  const typeForm = document.querySelector("#reviewTypeForm");
  const typeInput = document.querySelector("#reviewTypeInput");
  const typeFeedback = document.querySelector("#reviewTypeFeedback");
  const answer = document.querySelector("#reviewAnswer");
  const grades = document.querySelector("#reviewGradeButtons");

  completeEl?.classList.add("is-hidden");
  headerEl?.classList.remove("is-hidden");
  bodyEl?.classList.remove("is-hidden");

  const pct = Math.round((reviewStudio.cursor / Math.max(1, reviewStudio.queue.length)) * 100);
  if (fill) fill.style.width = `${pct}%`;
  if (progress) {
    const tag = reviewStudio.isPracticeMode ? "Practice · " : "";
    progress.textContent = `${tag}${reviewStudio.cursor + 1} / ${reviewStudio.queue.length}`;
  }
  if (sourceBadge) {
    const srcLabel = entry.documentName
      ? `${entry.documentName.replace(/\.pdf$/i, "")}${entry.pageNumber ? ` · p.${entry.pageNumber}` : ""}`
      : "";
    sourceBadge.textContent = srcLabel;
    sourceBadge.classList.toggle("is-hidden", !srcLabel);
  }
  const doneCount = reviewStudio.sessionCounts.again + reviewStudio.sessionCounts.hard + reviewStudio.sessionCounts.good + reviewStudio.sessionCounts.easy;
  if (accPill) {
    if (doneCount > 0) {
      const acc = Math.round(((reviewStudio.sessionCounts.good + reviewStudio.sessionCounts.easy) / doneCount) * 100);
      accPill.textContent = `${acc}%`;
      accPill.classList.remove("is-hidden");
    } else {
      accPill.classList.add("is-hidden");
    }
  }

  const frontWord = reviewStudio.reverse
    ? (entry.translation || entry.meaning || entry.word || "")
    : (entry.vocalizedForm || entry.word || entry.lemma || "");
  setDirectionalText(word, frontWord);

  if (context) {
    const ctxText = reviewStudio.reverse
      ? (entry.meaning && entry.meaning !== entry.translation ? entry.meaning : "")
      : (entry.context || "");
    setDirectionalText(context, ctxText);
    context.classList.toggle("is-hidden", !ctxText);
  }

  if (hintBox) {
    const morph = formatEntryMorphologySummary(entry);
    const targetWord = String(entry.vocalizedForm || entry.word || "").trim();
    const firstLetterHint = reviewStudio.reverse && targetWord ? `Starts with: ${targetWord.slice(0, 2)}…` : "";
    const hintText = [morph, firstLetterHint].filter(Boolean).join(" · ") || "No extra grammar hint saved for this card.";
    setDirectionalText(hintBox, hintText);
    hintBox.classList.add("is-hidden");
  }

  populateAnswerDetails(entry);

  reviewStudio.revealed = false;
  reviewStudio.quizAnswered = false;
  reviewStudio.typeChecked = false;

  answer?.classList.add("is-hidden");
  grades?.classList.add("is-hidden");
  revealBtn?.classList.add("is-hidden");
  quizArea?.classList.add("is-hidden");
  typeForm?.classList.add("is-hidden");

  if (reviewStudio.mode === "flashcard") {
    revealBtn?.classList.remove("is-hidden");
  } else if (reviewStudio.mode === "quiz") {
    quizArea?.classList.remove("is-hidden");
    quizFeedback?.classList.add("is-hidden");
    quizNextBtn?.classList.add("is-hidden");
    if (quizOptions) {
      quizOptions.replaceChildren();
      const choices = buildQuizChoices(entry, state.dictionary, reviewStudio.reverse);
      choices.forEach((choice, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "review-quiz-option";
        btn.dataset.choiceIndex = String(idx);
        const keyBadge = document.createElement("kbd");
        keyBadge.textContent = String(idx + 1);
        const labelSpan = document.createElement("span");
        setDirectionalText(labelSpan, choice.label);
        btn.append(keyBadge, labelSpan);
        btn.addEventListener("click", () => handleQuizChoiceClick(choice, btn, choices));
        quizOptions.appendChild(btn);
      });
    }
  } else if (reviewStudio.mode === "type") {
    typeForm?.classList.remove("is-hidden");
    typeFeedback?.classList.add("is-hidden");
    if (typeInput) {
      typeInput.value = "";
      typeInput.disabled = false;
      typeInput.placeholder = reviewStudio.reverse ? "Type the word (harakat optional)…" : "Type the translation or meaning…";
      window.setTimeout(() => typeInput.focus(), 30);
    }
  }
}

function recordCardGrade(entry, rating) {
  const index = state.dictionary.findIndex((item) => item.id === entry.id);
  let updatedEntry = entry;
  if (index >= 0) {
    updatedEntry = gradeReview(state.dictionary[index], rating);
    state.dictionary[index] = updatedEntry;
    reviewStudio.queue[reviewStudio.cursor] = updatedEntry;
    persistDictionary();
  }
  if (reviewStudio.sessionCounts[rating] !== undefined) {
    reviewStudio.sessionCounts[rating] += 1;
  }
  recordReviewActivity();
  if (rating === "again") {
    reviewStudio.missedIds.add(entry.id);
    if (reviewStudio.queue.length < Math.max(12, state.dictionary.length * 3)) {
      reviewStudio.queue.push(updatedEntry);
    }
  }
  return updatedEntry;
}

function handleQuizChoiceClick(choice, clickedBtn, allChoices) {
  if (reviewStudio.quizAnswered) return;
  const entry = reviewStudio.queue[reviewStudio.cursor];
  if (!entry) return;
  reviewStudio.quizAnswered = true;
  reviewStudio.revealed = true;

  const optionBtns = [...document.querySelectorAll("#reviewQuizOptions .review-quiz-option")];
  optionBtns.forEach((btn, i) => {
    btn.disabled = true;
    if (allChoices[i]?.isCorrect) btn.classList.add("is-correct");
    else if (btn === clickedBtn) btn.classList.add("is-wrong");
  });

  const feedback = document.querySelector("#reviewQuizFeedback");
  if (feedback) {
    feedback.classList.remove("is-hidden", "is-correct", "is-wrong");
    if (choice.isCorrect) {
      feedback.classList.add("is-correct");
      feedback.textContent = "✓ Correct! Scheduled with SRS.";
    } else {
      feedback.classList.add("is-wrong");
      feedback.textContent = "✕ Not quite — this card will come back shortly.";
    }
  }
  recordCardGrade(entry, choice.isCorrect ? "good" : "again");
  document.querySelector("#reviewAnswer")?.classList.remove("is-hidden");
  document.querySelector("#reviewQuizNextButton")?.classList.remove("is-hidden");
  refreshReviewStatsBar();
}

function handleTypeSubmit(event) {
  event?.preventDefault();
  const entry = reviewStudio.queue[reviewStudio.cursor];
  if (!entry) return;
  if (reviewStudio.typeChecked) {
    gradeCurrentReview("good");
    return;
  }
  const input = document.querySelector("#reviewTypeInput");
  const feedback = document.querySelector("#reviewTypeFeedback");
  const typed = String(input?.value || "").trim();
  const result = checkTypedRecall(typed, entry, reviewStudio.reverse);
  reviewStudio.typeChecked = true;
  reviewStudio.revealed = true;
  if (input) input.disabled = true;

  if (feedback) {
    feedback.classList.remove("is-hidden", "is-correct", "is-wrong");
    if (result.correct) {
      feedback.classList.add("is-correct");
      feedback.textContent = result.close ? "✓ Close match! Grade how confident you felt:" : "✓ Exact match! Grade your recall:";
    } else {
      feedback.classList.add("is-wrong");
      const expected = reviewStudio.reverse
        ? (entry.vocalizedForm || entry.word || "")
        : (entry.translation || entry.meaning || "");
      feedback.textContent = `✕ Expected: ${expected}`;
    }
  }
  document.querySelector("#reviewAnswer")?.classList.remove("is-hidden");
  document.querySelector("#reviewGradeButtons")?.classList.remove("is-hidden");
}

function openReviewSession(options = {}) {
  if (!state.dictionary.length) {
    showToast("Save some vocabulary words first to start reviewing.", { kind: "info" });
    return;
  }
  if (options.mode) reviewStudio.mode = options.mode;
  if (options.practiceAll) reviewStudio.scope = "all";
  else if (options.scope) reviewStudio.scope = options.scope;

  if (Object.prototype.hasOwnProperty.call(options, "book")) {
    reviewStudio.bookFilter = String(options.book || "").trim();
  } else if (reviewStudio.scope === "current-book" && state.pdfFile?.name) {
    reviewStudio.bookFilter = state.pdfFile.name;
  }
  if (Object.prototype.hasOwnProperty.call(options, "pages")) {
    reviewStudio.pageSpec = String(options.pages || "").trim();
  }

  reviewStudio.sessionCounts = { again: 0, hard: 0, good: 0, easy: 0 };
  reviewStudio.missedIds = new Set();
  reviewStudio.cursor = 0;

  buildReviewQueueForScope(reviewStudio.scope, { customEntries: options.customEntries || null });

  const backdrop = document.querySelector("#reviewBackdrop");
  backdrop?.classList.remove("is-hidden");
  backdrop?.setAttribute("aria-hidden", "false");
  renderReviewCard();
}

function revealReviewAnswer() {
  if (reviewStudio.revealed) return;
  reviewStudio.revealed = true;
  document.querySelector("#reviewAnswer")?.classList.remove("is-hidden");
  document.querySelector("#reviewGradeButtons")?.classList.remove("is-hidden");
  document.querySelector("#reviewRevealButton")?.classList.add("is-hidden");
}

function gradeCurrentReview(rating) {
  const current = reviewStudio.queue[reviewStudio.cursor];
  if (!current) return;
  recordCardGrade(current, rating);
  reviewStudio.cursor += 1;
  renderReviewCard();
}

function setupReviewUi() {
  updateDictionaryReviewBadge();
  document.querySelector("#reviewDictionaryButton")?.addEventListener("click", () => {
    const dictFilter = els.dictionaryFilterSelect?.value || "";
    const openDoc = String(state.pdfFile?.name || "").trim();
    const preselectBook = dictFilter === "current-book" && openDoc ? openDoc : "";
    openReviewSession({ scope: "due", book: preselectBook, pages: "" });
  });
  document.querySelector("#reviewCloseButton")?.addEventListener("click", closeReviewSession);
  document.querySelector("#reviewDoneButton")?.addEventListener("click", closeReviewSession);
  document.querySelector("#reviewRepeatButton")?.addEventListener("click", () => {
    openReviewSession({
      scope: reviewStudio.scope === "due" ? "all" : reviewStudio.scope,
      book: reviewStudio.bookFilter,
      pages: reviewStudio.pageSpec,
    });
  });
  document.querySelector("#reviewMissedButton")?.addEventListener("click", () => {
    const missedEntries = state.dictionary.filter((e) => reviewStudio.missedIds.has(e.id));
    if (missedEntries.length) openReviewSession({ customEntries: missedEntries });
  });
  document.querySelector("#reviewRevealButton")?.addEventListener("click", revealReviewAnswer);
  document.querySelector("#reviewQuizNextButton")?.addEventListener("click", () => {
    reviewStudio.cursor += 1;
    renderReviewCard();
  });
  document.querySelector("#reviewTypeForm")?.addEventListener("submit", handleTypeSubmit);
  document.querySelector("#reviewHintButton")?.addEventListener("click", () => {
    document.querySelector("#reviewHintBox")?.classList.toggle("is-hidden");
  });
  document.querySelector("#reviewSpeakButton")?.addEventListener("click", () => {
    const entry = reviewStudio.queue[reviewStudio.cursor];
    if (entry) speakWord(entry.vocalizedForm || entry.word || entry.lemma || "", "auto");
  });

  document.querySelectorAll("#reviewModeTabs [data-review-mode]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const nextMode = tab.dataset.reviewMode || "flashcard";
      if (reviewStudio.mode === nextMode) return;
      reviewStudio.mode = nextMode;
      renderReviewCard();
    });
  });

  document.querySelector("#reviewScopeSelect")?.addEventListener("change", (event) => {
    reviewStudio.scope = event.target.value || "due";
    if (reviewStudio.scope === "current-book" && state.pdfFile?.name) {
      reviewStudio.bookFilter = state.pdfFile.name;
    } else if (reviewStudio.scope === "quran" && reviewStudio.bookFilter && !reviewStudio.bookFilter.startsWith("القرآن")) {
      reviewStudio.bookFilter = "";
      reviewStudio.pageSpec = "";
    }
    restartReviewWithCurrentFilters();
  });

  document.querySelector("#reviewBookSelect")?.addEventListener("change", (event) => {
    reviewStudio.bookFilter = String(event.target.value || "").trim();
    reviewStudio.pageSpec = "";
    const pagesEl = document.querySelector("#reviewPagesInput");
    if (pagesEl) pagesEl.value = "";
    if (reviewStudio.bookFilter && (reviewStudio.scope === "current-book" || reviewStudio.scope === "quran")) {
      reviewStudio.scope = "due";
    }
    restartReviewWithCurrentFilters();
  });

  let reviewPagesDebounce = null;
  document.querySelector("#reviewPagesInput")?.addEventListener("input", (event) => {
    reviewStudio.pageSpec = String(event.target.value || "");
    clearTimeout(reviewPagesDebounce);
    reviewPagesDebounce = window.setTimeout(() => restartReviewWithCurrentFilters(), 180);
  });
  document.querySelector("#reviewPagesInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(reviewPagesDebounce);
      reviewStudio.pageSpec = String(event.target.value || "");
      restartReviewWithCurrentFilters();
      event.target.blur();
    }
  });
  document.querySelector("#reviewPagesClearBtn")?.addEventListener("click", () => {
    reviewStudio.pageSpec = "";
    const pagesEl = document.querySelector("#reviewPagesInput");
    if (pagesEl) pagesEl.value = "";
    restartReviewWithCurrentFilters();
  });

  document.querySelector("#reviewCurrentPageBtn")?.addEventListener("click", () => {
    const openDoc = String(state.pdfFile?.name || "").trim();
    const curPageNum = Number(state.currentPage || 0);
    if (!openDoc || !Number.isInteger(curPageNum) || curPageNum < 1) return;
    const parsed = parseReviewPageSpec(reviewStudio.pageSpec);
    const alreadyOnlyCurrentPage = reviewStudio.bookFilter === openDoc
      && parsed.active
      && !parsed.invalid
      && parsed.pages.size === 1
      && parsed.pages.has(curPageNum);
    reviewStudio.bookFilter = openDoc;
    reviewStudio.pageSpec = alreadyOnlyCurrentPage ? "" : String(curPageNum);
    const pagesEl = document.querySelector("#reviewPagesInput");
    if (pagesEl) pagesEl.value = reviewStudio.pageSpec;
    if (reviewStudio.scope === "current-book" || reviewStudio.scope === "quran") {
      reviewStudio.scope = "due";
    }
    restartReviewWithCurrentFilters();
  });

  document.querySelector("#reviewReverseToggle")?.addEventListener("click", () => {
    reviewStudio.reverse = !reviewStudio.reverse;
    renderReviewCard();
  });

  document.querySelector("#reviewShuffleButton")?.addEventListener("click", () => {
    if (reviewStudio.cursor < reviewStudio.queue.length - 1) {
      const head = reviewStudio.queue.slice(0, reviewStudio.cursor);
      const rest = shuffleEntries(reviewStudio.queue.slice(reviewStudio.cursor));
      reviewStudio.queue = [...head, ...rest];
      renderReviewCard();
      showToast("Shuffled remaining cards.", { duration: 1200 });
    }
  });

  document.querySelectorAll("[data-review-grade]").forEach((button) => {
    button.addEventListener("click", () => gradeCurrentReview(button.dataset.reviewGrade));
  });

  document.querySelector("#reviewBackdrop")?.addEventListener("click", (event) => {
    if (event.target?.id === "reviewBackdrop") closeReviewSession();
  });

  // Keyboard shortcuts while Review Studio is open
  window.addEventListener("keydown", (event) => {
    const bd = document.querySelector("#reviewBackdrop");
    if (!bd || bd.classList.contains("is-hidden")) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const isInputFocused = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");
    if (event.key === "Escape") {
      event.preventDefault();
      closeReviewSession();
      return;
    }
    if (isInputFocused) return;
    const key = event.key.toLowerCase();
    if (key === "a") {
      event.preventDefault();
      document.querySelector("#reviewSpeakButton")?.click();
    } else if (key === "h") {
      event.preventDefault();
      document.querySelector("#reviewHintBox")?.classList.toggle("is-hidden");
    } else if (event.code === "Space" || event.key === "Enter") {
      if (reviewStudio.mode === "flashcard" && !reviewStudio.revealed && reviewStudio.queue[reviewStudio.cursor]) {
        event.preventDefault();
        revealReviewAnswer();
      } else if (reviewStudio.mode === "quiz" && reviewStudio.quizAnswered) {
        event.preventDefault();
        reviewStudio.cursor += 1;
        renderReviewCard();
      }
    } else if (["1", "2", "3", "4"].includes(key)) {
      if (reviewStudio.mode === "quiz" && !reviewStudio.quizAnswered) {
        const opt = document.querySelector(`#reviewQuizOptions .review-quiz-option[data-choice-index="${Number(key) - 1}"]`);
        if (opt && !opt.disabled) {
          event.preventDefault();
          opt.click();
        }
      } else if (reviewStudio.revealed && !document.querySelector("#reviewGradeButtons")?.classList.contains("is-hidden")) {
        event.preventDefault();
        const ratings = ["again", "hard", "good", "easy"];
        gradeCurrentReview(ratings[Number(key) - 1]);
      }
    }
  });
}

// --- Native Android overlay bridge (Capacitor build only) ---
let nativeOverlayMedia = null;

async function setupNativeOverlayUi() {
  const section = document.querySelector("#nativeOverlaySection");
  if (!section) return;
  const status = document.querySelector("#nativeOverlayStatus");
  const permissionBtn = document.querySelector("#nativeOverlayPermissionBtn");
  const mediaBtn = document.querySelector("#nativeOverlayMediaBtn");
  const startBtn = document.querySelector("#nativeOverlayStartBtn");
  const stopBtn = document.querySelector("#nativeOverlayStopBtn");

  if (getRuntimeKind() !== "capacitor-android") {
    section.classList.add("is-hidden");
    return;
  }
  section.classList.remove("is-hidden");

  const refresh = async () => {
    const capability = await getOverlayCapability();
    status.textContent = capability.granted
      ? "Overlay permission granted"
      : "Grant display-over-other-apps permission, then select the lesson media.";
    status.dataset.kind = capability.granted ? "success" : "warning";
    permissionBtn.classList.toggle("is-hidden", Boolean(capability.granted));
    startBtn.disabled = !capability.granted || !nativeOverlayMedia;
  };

  permissionBtn?.addEventListener("click", async () => {
    try {
      await requestOverlayPermission();
      await refresh();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not request overlay permission.";
      status.dataset.kind = "error";
    }
  });

  mediaBtn?.addEventListener("click", async () => {
    try {
      nativeOverlayMedia = await pickOverlayMedia();
      mediaBtn.textContent = nativeOverlayMedia.name || "Media selected";
      await refresh();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not select media.";
      status.dataset.kind = "error";
    }
  });

  startBtn?.addEventListener("click", async () => {
    try {
      if (!nativeOverlayMedia) throw new Error("Select media for the native overlay first.");
      await startAndroidOverlay({
        mediaUri: nativeOverlayMedia.uri,
        mediaName: nativeOverlayMedia.name || state.mediaFile?.name || "Mutalaah lesson",
        cues: state.cues,
        startMs: Math.round((els.mediaElement?.currentTime || 0) * 1000),
        fontSp: Number(els.fontSizeInput?.value || 22),
      });
      status.textContent = "Overlay started. Open your PDF reader or another app.";
      status.dataset.kind = "success";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not start the overlay.";
      status.dataset.kind = "error";
    }
  });

  stopBtn?.addEventListener("click", async () => {
    await stopAndroidOverlay();
    status.textContent = "Overlay stopped.";
    status.dataset.kind = "success";
  });

  await refresh();
}


function syncPublicWebUi() {
  if (!isPublicWeb()) return;
  const lang = state.uiLang, active = publicCloudActive();
  const choose = (en,ar,ur) => lang === "ar" ? ar : lang === "ur" ? ur : en;
  const text = active
    ? choose("Cloud access enabled. Reading and prepared books stay local. Choose Page word map to send page images for recognition.", "الخدمة السحابية متاحة. الكتب المجهزة محلية. اختر خريطة الكلمات لإرسال صور الصفحات للتعرف عليها.", "کلاؤڈ دستیاب ہے۔ تیار شدہ کتب مقامی ہیں۔ صفحے کی شناخت کے لیے ورڈ میپ منتخب کریں۔")
    : cloudWebEnabled() ? choose("Read without an account. Sign in to use Mutalaah AI and cloud recognition.","اقرأ دون حساب. سجّل الدخول لاستخدام مطالعة AI والتعرف السحابي.","بغیر اکاؤنٹ پڑھیں۔ مطالعہ AI اور کلاؤڈ شناخت کے لیے سائن ان کریں۔")
    : choose("Local PDFs and prepared books are available. Shared cloud services are not enabled.","الكتب المحلية والمجهزة متاحة. الخدمة السحابية غير متاحة حالياً.","مقامی اور تیار شدہ کتب دستیاب ہیں۔ کلاؤڈ سروس ابھی دستیاب نہیں۔");
  for (const id of ["publicWebNotice", "publicWebSettingsNotice"]) {
    const el = document.getElementById(id);
    if (el) { el.hidden = false; el.textContent = text; }
  }
  const back = document.getElementById("publicWebsiteLink");
  if (back) { back.hidden = false; back.textContent = choose("Website","الموقع","ویب سائٹ"); }
  for (const id of ["pageOcrProviderSelect", "nuqtaModelInput", "testNuqtaButton", "geminiApiKeyInput"]) {
    const group = document.getElementById(id)?.closest("label, .gemini-actions");
    if (group) group.hidden = true;
  }
  for (const id of ["testPageOcrButton","testGeminiButton"]) {
    const group = document.getElementById(id)?.closest(".gemini-actions");
    if(group) group.hidden = !active;
  }
  for (const value of ["page_ocr", "auto"]) {
    const option = els.extractionModeSelect.querySelector(`option[value="${value}"]`);
    if (option) { option.disabled = !active; option.hidden = !active; }
  }
  for (const value of ["smart","nuqta"]) {
    const opt = els.ocrEngineSelect.querySelector(`option[value="${value}"]`);
    if (opt) { opt.disabled = true; opt.hidden = true; }
  }
  const erase = document.getElementById("cloudEraseCache");
  if (erase) { erase.hidden = !active; erase.textContent = choose("Clear my server cache", "مسح ذاكرة التخزين السحابية الخاصة بي", "میری کلاؤڈ کیش صاف کریں"); }
  els.rescanCurrentPageButton.hidden = true;
  els.rescanCurrentPageButton.disabled = true;
  if (!active && ["page_ocr","auto"].includes(state.extractionMode)) {
    state.extractionMode = "pdf_text"; els.extractionModeSelect.value = "pdf_text";
  } else if (active) {
    const preferred = storageGet("captionReader.extractionMode", "page_ocr");
    state.extractionMode = ["page_ocr", "auto", "pdf_text", "tap_ocr"].includes(preferred) ? preferred : "page_ocr";
    els.extractionModeSelect.value = state.extractionMode;
  }
  applyUserEntitlements();
}

function registerPwaServiceWorker() {
  if (getRuntimeKind() !== "web" || !("serviceWorker" in navigator) || location.protocol === "file:" || import.meta.env?.DEV) return;
  navigator.serviceWorker.register(new URL("./sw.js", document.baseURI), { updateViaCache: "none" }).catch((error) => {
    console.warn("Mutalaah offline installation failed.", error);
  });
}

function bootstrapMutalaahApp() {
  // 1. Restore UI language & theme tokens first (after ALL consts are initialized)
  state.uiLang = storageGet("captionReader.uiLang", "ar");
  let savedTheme = storageGet("captionReader.themeMode", "obsidian");
  if (!storageGet("mutalaah.themeMigrated.obsidianV1", "")) {
    savedTheme = "obsidian";
    storageSet("mutalaah.themeMigrated.obsidianV1", "1");
    storageSet("captionReader.themeMode", "obsidian");
  }
  setThemeMode(savedTheme);

  // 2. Restore playback & subtitle preferences
  state.holdSubtitle = storageGet("captionReader.holdSubtitle", "true") !== "false";
  state.autoPauseCue = storageGet("captionReader.autoPauseCue", "false") === "true";
  if (els.holdSubtitleToggle) els.holdSubtitleToggle.checked = state.holdSubtitle;
  if (els.autoPauseCueToggle) els.autoPauseCueToggle.checked = state.autoPauseCue;

  // 3. Restore drawing, typography & calligraphy preferences
  loadDrawings();
  loadDrawSizes();
  loadBlankPages();
  loadTextNotes();
  state.drawFontFamily = storageGet("captionReader.drawFontFamily", "Noto Naskh Arabic");
  state.drawFontSize = Number(storageGet("captionReader.drawFontSize", "18")) || 18;
  state.drawFontWeight = Number(storageGet("captionReader.drawFontWeight", "600")) || 600;
  if (els.drawFontFamilySelect) els.drawFontFamilySelect.value = state.drawFontFamily;
  if (els.drawFontSizeSelect) els.drawFontSizeSelect.value = String(state.drawFontSize);
  if (els.drawFontWeightSelect) els.drawFontWeightSelect.value = String(state.drawFontWeight);
  state.qalamAngle = Number(storageGet("captionReader.qalamAngle", "38")) || 38;
  if (els.qalamAngleSelect) els.qalamAngleSelect.value = String(state.qalamAngle);

  // 4. Load persisted user data (never modifies IndexedDB schema or localStorage keys)
  loadBookmarks();
  loadFawaid();
  populatePreferenceSelects();
  applySettingsFromStorage();
  loadDictionary();
  setViewMode(
    storageGet("captionReader.viewMode", storageGet("captionReader.spreadMode", "false") === "true" ? "spread" : "single"),
    { rerender: false },
  );
  syncAbLoopUi();

  // The workspace consumes the existing data and controllers; no new database or storage namespace.
  homeDashboard = createHomeDashboard({
    getStudy: () => ({ dictionary: state.dictionary, fawaid: state.fawaid, bookmarks: state.bookmarks }),
    openBook: openSavedBook,
    openDictionary: () => { els.dictionarySearchInput.value = ""; openDictionary({ defaultFilter: "all" }); },
    openWord: entry => {
      state.currentLookupRequest?.abort();
      state.currentLookupRequest = null;
      state.currentLookupEntry = normalizeEntry(entry, entry.word, entry.targetLanguage);
      state.currentLookupContext = entry;
      openLookupPanel();
      renderLookupEntry(state.currentLookupEntry, entry);
    },
    openReview: openReviewSession,
    addPdf: () => els.pdfInput?.click(),
    getPreparedBook,
    toast: showToast,
  });

  // 5. Apply UI language & render home library + cover/theme pickers
  applyUiLanguage(state.uiLang || "ar");
  validateSetup();
  initDrawDock();
  // Warm the local module without blocking the library.
  void loadPdfJs().catch(() => {});

  // 6. Async server checks (non-blocking)
  void loadServerConfig();
  void testPageOcrProvider();
  if (isPublicWeb() && cloudWebEnabled()) {
    document.getElementById("cloudEraseCache")?.addEventListener("click",async () => {
      if(!confirm("Clear your server OCR and AI cache? Your local books and study data will not be deleted; future recognition may need to run again."))return;
      try {
        const res=await apiFetch("/api/ocr/my-cache",{method:"DELETE"});
        if(!res.ok)throw Error("Could not clear the server cache.");
        showToast("Server cache cleared.",{kind:"success"});
      }catch{showToast("Could not clear the server cache. Try again later.",{kind:"warning"});}
    });
    void initCloudUi(signedIn => {
      state.geminiApiKey = "";
      state.geminiConfigured = false;
      state.pageOcrAvailable = false;
      if (!signedIn) {
        state.userIsAdmin = false;
        state.userPlan = "free";
        state.canChangeModel = false;
        state.canUseProFeatures = false;
        state.ocrEngine = "none";
        els.ocrEngineSelect.value = "none";
        void clearCloudOnlyBooksOnSignOut().then(() => renderLibrary());
      }
      syncPublicWebUi(); applyUserEntitlements(); updateGeminiOptionState();
      if (signedIn) {
        void renderLibrary();
        void loadServerConfig();
        void testPageOcrProvider();
        void syncCloudLibrary({ onChanged: renderLibrary }).then((boot) => {
          if (boot?.user) {
            state.userIsAdmin = Boolean(boot.user.isAdmin);
            state.userPlan = String(boot.user.plan || (state.userIsAdmin ? "pro" : "free"));
            state.canChangeModel = Boolean(boot.user.canChangeModel ?? state.userIsAdmin);
            state.canUseProFeatures = Boolean(boot.user.canUseProFeatures ?? (state.userIsAdmin || state.userPlan === "pro"));
            applyUserEntitlements();
          }
        });
      }
    }).catch(() => showToast("Account service is unavailable. Local reading still works.", {kind:"warning"}));
  }
  if (getRuntimeKind() === "tauri") {
    void waitForLocalPdfServer().then((ready) => {
      if (ready) { void loadServerConfig(); void testPageOcrProvider(); }
    });
  }
  void setupNativeOverlayUi();
  setupReviewUi();
  registerPwaServiceWorker();

  // 7. Lazily & safely initialize the separate Quran module (never blocks core app)
  import("./quran.js")
    .then((mod) => mod.initQuranSpace?.())
    .catch((err) => console.warn("Quran module load warning:", err));
}


function initObsidianNavPopover() {
  const trigger = document.getElementById("obsStudyMenuBtn");
  const panel = document.getElementById("dashMobileTools");
  if (!trigger || !panel || trigger.dataset.obsBound) return;
  trigger.dataset.obsBound = "1";

  const studyViews = new Set(["dictionary", "notes", "bookmarks", "revision", "roots", "storage"]);
  const syncStudyActive = () => {
    const active = [...panel.querySelectorAll('.dash-nav[data-home-view]')].some(
      (b) => b.getAttribute("aria-current") === "page" && studyViews.has(b.dataset.homeView)
    );
    if (active) trigger.setAttribute("aria-current", "page");
    else trigger.removeAttribute("aria-current");
  };

  const setOpen = (open) => {
    panel.classList.toggle("obs-popover-open", Boolean(open));
    trigger.setAttribute("aria-expanded", String(Boolean(open)));
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!panel.classList.contains("obs-popover-open"));
  });

  panel.addEventListener("click", (e) => {
    if (e.target.closest("button, a")) {
      setOpen(false);
      requestAnimationFrame(syncStudyActive);
    }
  });

  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("obs-popover-open")) return;
    if (panel.contains(e.target) || trigger.contains(e.target)) return;
    setOpen(false);
  });

  document.getElementById("setupScreen")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-home-view]")) {
      requestAnimationFrame(syncStudyActive);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("obs-popover-open")) {
      setOpen(false);
    }
  });

  syncStudyActive();
}

bootstrapMutalaahApp();

function initObsidianModalDismiss() {
  if (window.__obsModalDismissBound) return;
  window.__obsModalDismissBound = true;
  const panelIds = ["dictionaryPanel", "bookmarksPanel", "fawaidPanel"];
  const triggerSel = "#dictionaryButton, #bookmarksButton, #fawaidButton, #quranDictBtn, [data-home-view='dictionary'], [data-proxy-click='#dictionaryButton'], [data-proxy-click='#bookmarksButton'], [data-proxy-click='#fawaidButton']";

  document.addEventListener("mousedown", (e) => {
    if (e.target.closest?.(triggerSel)) return;
    for (const id of panelIds) {
      const panel = document.getElementById(id);
      if (panel && !panel.classList.contains("is-hidden") && !panel.contains(e.target)) {
        panel.classList.add("is-hidden");
      }
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    for (const id of panelIds) {
      const panel = document.getElementById(id);
      if (panel && !panel.classList.contains("is-hidden")) {
        panel.classList.add("is-hidden");
      }
    }
  });
}

initObsidianNavPopover();

function initObsidianLanguageDropdown() {
  const select = document.getElementById("uiLangSelect");
  const trigger = document.getElementById("obsLangTrigger");
  const menu = document.getElementById("obsLangMenu");
  const label = document.getElementById("obsLangLabel");
  if (!select || !trigger || !menu || !label || trigger.dataset.obsBound) return;
  trigger.dataset.obsBound = "1";

  const names = { ar: "العربية", en: "English", ur: "اردو" };
  const sync = () => {
    const val = select.value || document.documentElement.lang || "en";
    label.textContent = names[val] || val;
    menu.querySelectorAll(".obs-lang-option").forEach((opt) => {
      const active = opt.dataset.lang === val;
      opt.classList.toggle("is-active", active);
      opt.setAttribute("aria-selected", String(active));
    });
  };
  const setOpen = (open) => {
    menu.classList.toggle("is-open", Boolean(open));
    trigger.setAttribute("aria-expanded", String(Boolean(open)));
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!menu.classList.contains("is-open"));
  });

  menu.addEventListener("click", (e) => {
    const opt = e.target.closest(".obs-lang-option");
    if (!opt) return;
    const next = opt.dataset.lang;
    setOpen(false);
    if (next && select.value !== next) {
      select.value = next;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    sync();
  });

  document.addEventListener("click", (e) => {
    if (!menu.classList.contains("is-open")) return;
    if (menu.contains(e.target) || trigger.contains(e.target)) return;
    setOpen(false);
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.classList.contains("is-open")) setOpen(false);
  });

  select.addEventListener("change", sync);
  window.addEventListener("mutalaah:langchange", sync);
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  sync();
  requestAnimationFrame(sync);
}

initObsidianModalDismiss();

function initObsidianPdfPaperToggle() {
  const btn = document.getElementById("pdfDarkPaperToggle");
  const label = document.getElementById("pdfDarkPaperLabel");
  if (!btn || btn.dataset.obsBound) return;
  btn.dataset.obsBound = "1";

  const labels = { ar: "صفحة PDF داكنة", ur: "ڈارک PDF صفحہ", en: "Dark PDF paper" };
  let darkPaper = storageGet("mutalaah.pdfDarkPaper", "true") !== "false";

  const apply = () => {
    document.body.classList.toggle("pdf-light-paper", !darkPaper);
    btn.classList.toggle("is-active", darkPaper);
    btn.setAttribute("aria-pressed", String(darkPaper));
    if (label) {
      const lang = document.documentElement.lang || state.uiLang || "en";
      label.textContent = labels[lang] || labels.en;
    }
    if (typeof refreshTashkilThemeColor === "function") refreshTashkilThemeColor();
  };

  btn.addEventListener("click", () => {
    darkPaper = !darkPaper;
    storageSet("mutalaah.pdfDarkPaper", String(darkPaper));
    apply();
  });

  window.addEventListener("mutalaah:langchange", apply);
  apply();
}

initObsidianLanguageDropdown();
initObsidianPdfPaperToggle();
applyUserEntitlements();
