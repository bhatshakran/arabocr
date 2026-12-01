const MINUTE = 60_000;
const DAY = 86_400_000;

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
  };
}

export function getDueEntries(entries, now = Date.now()) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => {
      const dueAt = getReviewState(entry).dueAt;
      return !dueAt || dueAt <= now;
    })
    .sort((a, b) => getReviewState(a).dueAt - getReviewState(b).dueAt);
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

export function formatNextReview(entry, now = Date.now()) {
  const dueAt = getReviewState(entry).dueAt;
  if (!dueAt || dueAt <= now) return "Due now";
  const delta = dueAt - now;
  if (delta < DAY) return `In ${Math.max(1, Math.round(delta / 3_600_000))} h`;
  return `In ${Math.max(1, Math.round(delta / DAY))} d`;
}
