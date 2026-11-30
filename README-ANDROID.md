# Mutaala Android wrapper project

This is an Android Studio project for installing Mutaala as an Android app. It is a WebView client for the existing Mutaala Python/FastAPI server; it does **not** embed the computer-vision Python backend in the APK. The app asks for a server URL once and remembers it.

## Requirements

- Android Studio (current stable)
- Android SDK Platform 35
- JDK 17 or newer
- A running Mutaala Python server reachable from the phone

## Prepare the server on your computer

From the folder containing `server.py`, start it with a LAN bind:

**Windows PowerShell**

```powershell
$env:MUTAALA_HOST = "0.0.0.0"
python server.py
```

**macOS / Linux**

```bash
MUTAALA_HOST=0.0.0.0 python server.py
```

Keep port 9000 open on the computer's private network only. Find the computer's Wi-Fi/LAN IP address, for example `192.168.1.10`. Do not expose the development server directly to the public internet; for remote access use a properly secured HTTPS deployment.

The app and computer should be on the same Wi-Fi network. In Mutaala Android, enter:

```text
http://192.168.1.10:9000
```

Replace the example address with the computer's real LAN IP.

## Build the APK

1. Open the `MutaalaAndroid` folder in Android Studio.
2. Allow Gradle sync and install Android SDK Platform 35 if prompted.
3. Select **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
4. Android Studio creates the debug APK at:
   `app/build/outputs/apk/debug/app-debug.apk`
5. Copy the APK to your phone and install it. You may need to allow installation from that source.

## Notes

- PDF uploads, local rendering, OCR, and Gemini-backed reading still depend on the Python server being online.
- The APK stores the server URL on-device. Gemini keys pasted into Mutaala's in-app settings remain in the app's browser session storage and are sent from the WebView directly to Google for dictionary requests.
- HTTP is enabled for private LAN development only. For an internet-facing deployment, use HTTPS.
