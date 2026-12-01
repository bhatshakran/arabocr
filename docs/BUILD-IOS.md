# iOS release

```bash
npm install
npm run ios:init
npm run ios:sync
npm run ios:open
```

In Xcode:

1. Set a unique bundle identifier and development team.
2. Add Background Modes for audio and PiP when used.
3. Add privacy descriptions only for features actually requested.
4. Run on a physical device.
5. Product > Archive, then distribute through TestFlight/App Store.

## Overlay limitation

iOS does not provide an Android-style permission for arbitrary windows above other apps. Do not promise that behavior. Available designs:

- Keep the PDF and captions inside Mutalaah.
- Use split view/multitasking on iPad.
- Render the lesson video/captions in Picture in Picture.
- Use Live Activities for status/controls, not a free-floating caption window.
