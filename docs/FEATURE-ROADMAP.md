# Recommended feature roadmap

## Priority 0 - reliability before more scope

1. Split `app.js` into reader, media, annotation, vocabulary, export and platform modules.
2. Add automated tests for SRT parsing, Arabic normalization, OCR polygon hit testing, backup migrations and review scheduling.
3. Replace direct localStorage writes with versioned repositories and migrations.
4. Add crash/error reporting that strips PDF text and user notes from telemetry.

## Priority 1 - features already scaffolded here

### Android cross-app captions

- Media3 background playback
- System overlay captions
- Play/pause, +/-10 seconds, seek and close controls
- Persistent Android content URI selection
- SRT cue synchronization

### Vocabulary review

The dictionary now has a **Review due words** action. It stores a small review state per entry and schedules Again/Hard/Good/Easy intervals. It is intentionally described as lightweight spaced repetition, not full FSRS.

### Installable offline web shell

The PWA service worker caches static application assets. PDFs, media and personal data remain local. OCR/AI still need their configured backend/provider.

## Priority 2 - best next product features

### Subtitle studio

- Edit cue text and timing
- Waveform timeline
- Split/merge cues
- Shift all cues by an offset
- Import/export SRT and WebVTT
- Automatic speech-to-text draft from the media
- AI translation with a review-before-save workflow

### Shadowing and pronunciation practice

- Loop one subtitle cue
- Record the learner
- Speech-to-text comparison
- Arabic phoneme/word difference highlighting
- Playback at 0.5x-1.25x
- Save difficult phrases into a review deck

### OCR correction memory

When a user corrects OCR:

```text
PDF hash + page + polygon + provider version -> corrected surface form
```

Use the correction immediately, preserve the vocalized and normalized forms, and optionally sync it across devices. This will materially improve the same book over time.

### Study sessions and analytics

- Reading minutes
- Pages completed
- Listening minutes
- New/reviewed words
- Subtitle-cue completion
- Weekly goals and streaks

Keep analytics local by default.

### Encrypted cross-device sync

Sync only small study records by default:

- dictionary and review state
- notes/Fawaid
- bookmarks and media timestamps
- drawings and text annotations
- settings

Do not automatically upload multi-gigabyte PDFs/videos. Let users connect cloud-file references or explicitly opt in.

## Priority 3

- Shared study packs containing PDF reference, media/SRT, dictionary and notes
- Teacher-created courses and assignments
- Collaborative annotations
- Optional on-device Arabic model packs
- iOS video PiP caption renderer
- Android widgets for due vocabulary and continue reading
