# @mutalaah/overlay

Local Capacitor plugin used by Mutalaah.

- Android: Media3 background playback plus `TYPE_APPLICATION_OVERLAY` caption and control windows.
- iOS: reports `pip-only`; arbitrary overlays over other apps are not available on iOS.

The Android service expects an Android document/content URI. Use `pickMedia()` to obtain one and persist read permission.
