const MINUTE = 60_000;
const DAY = 86_400_000;
const REVIEW_STATS_KEY = "captionReader.reviewActivity.v1";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function getReviewState(entry) {
  const raw = entry?.review && typeof entry.review === "object" ? entry.review : {};
  return {
    repetitions: Math.max(0, Number(raw.repetitions || 0)),
    lapses: Math.max(0, Number(raw.lapses || 0)),
    intervalDays: Math.max(0, Number(raw.intervalDays || 0)),
    ease: clamp(Number(raw.ease || 2.35), 1.3, 3.2),
    dueAt: Number(raw.dueAt || 0),
    lastReviewedAt: Number(raw.lastReviewedAt || 0),
    lastRating: String(raw.lastRating || ""),
  };
}

export function isEntryDue(entry, now = Date.now()) {
  const dueAt = getReviewState(entry).dueAt;
  return !dueAt || dueAt <= now;
}

export function isEntryMastered(entry) {
  const st = getReviewState(entry);
  return st.repetitions >= 3 && st.intervalDays >= 7;
}

export function isEntryWeak(entry) {
  const st = getReviewState(entry);
  return st.lapses > 0 || st.lastRating === "again" || st.lastRating === "hard" || st.ease < 2.1;
}

export function getDueEntries(entries, now = Date.now()) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => isEntryDue(entry, now))
    .sort((a, b) => getReviewState(a).dueAt - getReviewState(b).dueAt);
}

export function getPracticeEntries(entries) {
  return [...(Array.isArray(entries) ? entries : [])].sort((a, b) => {
    const ra = getReviewState(a);
    const rb = getReviewState(b);
    if (ra.dueAt !== rb.dueAt) return ra.dueAt - rb.dueAt;
    return ra.lastReviewedAt - rb.lastReviewedAt;
  });
}

export function getReviewStats(entries, now = Date.now()) {
  const list = Array.isArray(entries) ? entries : [];
  let due = 0;
  let mastered = 0;
  let weak = 0;
  let learning = 0;
  for (const entry of list) {
    const st = getReviewState(entry);
    if (!st.dueAt || st.dueAt <= now) due += 1;
    if (st.repetitions >= 3 && st.intervalDays >= 7) mastered += 1;
    else if (st.lastReviewedAt > 0) learning += 1;
    if (isEntryWeak(entry)) weak += 1;
  }
  return { total: list.length, due, learning, mastered, weak };
}

export function filterReviewEntries(entries, { scope = "due", currentDocName = "", isQuranFn = null, now = Date.now() } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  let filtered = list;
  if (scope === "current-book" && currentDocName) {
    filtered = list.filter((e) => e.documentName === currentDocName);
  } else if (scope === "quran") {
    filtered = list.filter((e) => (typeof isQuranFn === "function" ? isQuranFn(e) : e.sourceKind === "quran"));
  } else if (scope === "weak") {
    filtered = list.filter((e) => isEntryWeak(e));
  } else if (scope === "due") {
    return getDueEntries(list, now);
  }
  return getPracticeEntries(filtered);
}

export function shuffleEntries(entries) {
  const arr = [...(Array.isArray(entries) ? entries : [])];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function gradeReview(entry, rating, now = Date.now()) {
  const current = getReviewState(entry);
  let { repetitions, lapses, intervalDays, ease } = current;
  let nextDelayMs;

  switch (rating) {
    case "again":
      repetitions = 0;
      lapses += 1;
      intervalDays = 0;
      ease = clamp(ease - 0.2, 1.3, 3.2);
      nextDelayMs = 10 * MINUTE;
      break;
    case "hard":
      repetitions += 1;
      intervalDays = intervalDays > 0 ? Math.max(1, intervalDays * 1.2) : 1;
      ease = clamp(ease - 0.08, 1.3, 3.2);
      nextDelayMs = intervalDays * DAY;
      break;
    case "easy":
      repetitions += 1;
      intervalDays = intervalDays > 0 ? Math.max(4, intervalDays * ease * 1.35) : 4;
      ease = clamp(ease + 0.12, 1.3, 3.2);
      nextDelayMs = intervalDays * DAY;
      break;
    case "good":
    default:
      repetitions += 1;
      if (repetitions === 1) intervalDays = 1;
      else if (repetitions === 2) intervalDays = 3;
      else intervalDays = Math.max(3, intervalDays * ease);
      nextDelayMs = intervalDays * DAY;
      break;
  }

  return {
    ...entry,
    review: {
      repetitions,
      lapses,
      intervalDays: Number(intervalDays.toFixed(2)),
      ease: Number(ease.toFixed(2)),
      dueAt: Math.round(now + nextDelayMs),
      lastReviewedAt: now,
      lastRating: rating,
    },
  };
}

export function formatShortDuration(ms) {
  if (ms < 60 * MINUTE) return `${Math.max(1, Math.round(ms / MINUTE))}m`;
  if (ms < DAY) return `${Math.max(1, Math.round(ms / (60 * MINUTE)))}h`;
  const days = Math.max(1, Math.round(ms / DAY));
  if (days >= 30) return `${Math.round((days / 30) * 10) / 10}mo`;
  return `${days}d`;
}

export function previewIntervals(entry, now = Date.now()) {
  const out = {};
  for (const rating of ["again", "hard", "good", "easy"]) {
    const simulated = gradeReview(entry, rating, now);
    out[rating] = formatShortDuration(Math.max(MINUTE, simulated.review.dueAt - now));
  }
  return out;
}

export function formatNextReview(entry, now = Date.now()) {
  const dueAt = getReviewState(entry).dueAt;
  if (!dueAt || dueAt <= now) return "Due now";
  const delta = dueAt - now;
  if (delta < DAY) return `In ${Math.max(1, Math.round(delta / 3_600_000))} h`;
  return `In ${Math.max(1, Math.round(delta / DAY))} d`;
}

export function normalizeAnswerForCheck(text) {
  return String(text || "")
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ىي]/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[،؛؟.,:;!?()[\]{}"'`«»\-–—/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function checkTypedRecall(userInput, entry, reverse = false) {
  const normInput = normalizeAnswerForCheck(userInput);
  if (!normInput) return { correct: false, close: false };
  const candidates = [];
  if (reverse) {
    if (entry.word) candidates.push(entry.word);
    if (entry.vocalizedForm) candidates.push(entry.vocalizedForm);
    if (entry.lemma) candidates.push(entry.lemma);
  } else {
    if (entry.translation) {
      candidates.push(entry.translation);
      for (const piece of String(entry.translation).split(/[;,،/؛|]+/)) candidates.push(piece);
    }
    if (entry.meaning) {
      candidates.push(entry.meaning);
      for (const piece of String(entry.meaning).split(/[;,،/؛|]+/)) candidates.push(piece);
    }
    if (Array.isArray(entry.synonyms)) {
      for (const syn of entry.synonyms) candidates.push(syn);
    }
  }
  const normalizedCandidates = [...new Set(candidates.map(normalizeAnswerForCheck).filter(Boolean))];
  for (const cand of normalizedCandidates) {
    if (normInput === cand) return { correct: true, close: false };
    if (normInput.length >= 3 && (cand.includes(normInput) || normInput.includes(cand))) {
      return { correct: true, close: true };
    }
  }
  return { correct: false, close: false };
}

export function buildQuizChoices(targetEntry, allEntries, reverse = false) {
  const getLabel = (e) => {
    if (reverse) return String(e?.vocalizedForm || e?.word || e?.lemma || "").trim();
    return String(e?.translation || e?.meaning || "").trim();
  };
  const targetLabel = getLabel(targetEntry);
  const seen = new Set([normalizeAnswerForCheck(targetLabel)]);
  const distractors = [];
  for (const candidate of shuffleEntries(allEntries)) {
    if (!candidate || candidate.id === targetEntry.id) continue;
    const label = getLabel(candidate);
    const norm = normalizeAnswerForCheck(label);
    if (!label || !norm || seen.has(norm)) continue;
    seen.add(norm);
    distractors.push({ label, isCorrect: false, entryId: candidate.id });
    if (distractors.length >= 3) break;
  }
  return shuffleEntries([
    { label: targetLabel || "(No translation saved)", isCorrect: true, entryId: targetEntry.id },
    ...distractors,
  ]);
}

function getTodayKey(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getDailyReviewStats(now = Date.now()) {
  try {
    const raw = JSON.parse(window.localStorage?.getItem(REVIEW_STATS_KEY) || "{}");
    const days = raw && typeof raw === "object" ? raw : {};
    const todayKey = getTodayKey(now);
    const reviewedToday = Number(days[todayKey] || 0);
    let streak = 0;
    let cursor = new Date(now);
    if (reviewedToday === 0) cursor.setDate(cursor.getDate() - 1);
    while (streak < 3650) {
      const key = getTodayKey(cursor.getTime());
      if (Number(days[key] || 0) > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return { reviewedToday, streak };
  } catch {
    return { reviewedToday: 0, streak: 0 };
  }
}

export function recordReviewActivity(now = Date.now()) {
  try {
    const raw = JSON.parse(window.localStorage?.getItem(REVIEW_STATS_KEY) || "{}");
    const days = raw && typeof raw === "object" ? raw : {};
    const todayKey = getTodayKey(now);
    days[todayKey] = Number(days[todayKey] || 0) + 1;
    const keys = Object.keys(days).sort();
    while (keys.length > 400) {
      delete days[keys.shift()];
    }
    window.localStorage?.setItem(REVIEW_STATS_KEY, JSON.stringify(days));
  } catch {
    // Ignore storage quota errors
  }
  return getDailyReviewStats(now);
}
