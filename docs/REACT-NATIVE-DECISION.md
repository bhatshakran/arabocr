# React Native assessment

React Native is a strong choice for a new native-first Android/iOS product. It is not the lowest-risk choice for this existing codebase.

## Advantages

- Native component model
- Mature Android/iOS ecosystem
- Good performance for ordinary application screens
- Native modules can implement the Android overlay

## Cost for Mutalaah

The existing DOM, CSS, canvas, PDF.js text layers, Web Workers, IndexedDB code and 10,000+ line controller cannot be dropped into React Native unchanged. The following would need replacement or substantial adaptation:

- PDF reader and word-coordinate overlays
- Drawing canvases and text notes
- All panels/toolbars
- File handling and exports
- Quran layouts
- Browser media and worker integrations
- Desktop packaging

React Native Windows and React Native macOS are separate platform projects. They do not make the current UI automatically portable to `.exe` and `.dmg`.

## Recommendation

Ship the current product with Tauri + Capacitor. Refactor business logic into framework-independent TypeScript over time. Reconsider React Native only if user testing proves that the WebView UI cannot meet performance/accessibility goals or if the team intentionally funds a native UI rewrite.
