# Android release

## Create the native project

```bash
npm install
npm run android:init
npm run android:sync
npm run android:open
```

## Debug APK

From the `android/` folder:

```bash
./gradlew assembleDebug
```

## Signed release

Create a keystore, add signing configuration through Android Studio/Gradle secrets, then run:

```bash
npm run android:aab
```

Use the AAB for Google Play. Keep the keystore and passwords outside source control.

## Overlay permission

The native plugin declares `SYSTEM_ALERT_WINDOW`, foreground-service and media-playback permissions. The user must explicitly grant special overlay access. Explain why the permission is core to the reading workflow before opening Settings.

## Remote API

Set `VITE_API_BASE_URL` before `android:sync`. Use HTTPS in production.
