# Page OCR setup

CaptionReader supports two page word-map providers. Configure one provider in `captionreader.env`; do not put Google credentials in `app.js` or any browser storage.

## Option A - Google Cloud Vision

This is the simplest provider to start with.

1. Create or choose a Google Cloud project.
2. Enable the Cloud Vision API for that project.
3. Create a service account with permission to call Vision OCR.
4. Download its JSON key to a private location outside the CaptionReader ZIP.
5. Copy `captionreader.env.example` to `captionreader.env`.
6. Add the absolute key path:

```text
GOOGLE_APPLICATION_CREDENTIALS=C:\Users\your-name\Documents\private\captionreader-vision.json
```

macOS/Linux example:

```text
GOOGLE_APPLICATION_CREDENTIALS=/Users/your-name/Documents/private/captionreader-vision.json
```

7. Keep the provider selector on **Automatic** or choose **Google Cloud Vision**.
8. Restart CaptionReader and select **Check page OCR**.

A restricted API key can also be placed in `CAPTIONREADER_GOOGLE_VISION_API_KEY`, but a narrowly permissioned service account is the recommended local configuration.

## Option B - Google Document AI Enterprise OCR

1. Create or choose a Google Cloud project.
2. Enable the Document AI API.
3. Create an Enterprise Document OCR processor and record its location and processor ID.
4. Create a service account that can process documents and download its JSON key.
5. Configure:

```text
GOOGLE_APPLICATION_CREDENTIALS=C:\path\to\captionreader-document-ai.json
CAPTIONREADER_GOOGLE_CLOUD_PROJECT=your-project-id
CAPTIONREADER_DOCUMENT_AI_LOCATION=us
CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID=your-processor-id
CAPTIONREADER_DOCUMENT_AI_PROCESSOR_VERSION=
```

Leave the processor version blank to use the processor default.

## Cost guard

```text
CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT=1000
CAPTIONREADER_PAGE_OCR_SCALE=3.0
```

The first value is a local hard stop. CaptionReader checks it before making another cloud page call. The value is not a billing report; verify actual billing in Google Cloud.

A forced rescan counts as a new page call. Ordinary taps do not call OCR again because they use the cached word map.

## Verify the setup

1. Start CaptionReader with the launcher.
2. Open **Vocabulary settings**.
3. Select the page OCR provider.
4. Select **Check page OCR**.
5. Load a scanned PDF and enable **Word lookup**.
6. The current page should show **Preparing word selection...**, followed by a mapped-word count.

## Common errors

### Google OCR credentials were not detected

- Confirm the file is named `captionreader.env`.
- Confirm it is beside `server.py`.
- Use an absolute credential path.
- Restart CaptionReader after editing the file.

### Permission denied or API not enabled

- Confirm the correct API is enabled in the same project as the credential.
- Confirm the service account has the required OCR/process permission.
- Confirm the Document AI processor location matches the configured location.

### Monthly local limit reached

Inspect your cloud billing first. Then raise `CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT` intentionally and restart the server.

### Page mapped but the text is wrong

- Review the confidence shown in the lookup card.
- Configure Nuqta as the low-confidence rereader.
- Select **Rescan current page** after changing provider or scan quality settings.
- Use the editable recognized-word field as the final correction path.
