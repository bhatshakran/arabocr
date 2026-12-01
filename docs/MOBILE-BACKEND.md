# Optional mobile OCR/AI backend

Build:

```bash
docker build -t mutalaah-api ./backend
```

Run:

```bash
docker run --rm -p 8080:8080 \
  -e MUTALAAH_CORS_ORIGINS="capacitor://localhost,https://localhost" \
  -e GEMINI_API_KEY="..." \
  -e CAPTIONREADER_GOOGLE_VISION_API_KEY="..." \
  -v mutalaah-data:/data \
  mutalaah-api
```

Production requirements:

- HTTPS
- Authentication
- Per-user rate limits
- A hard monthly provider budget
- Persistent SQLite or managed database storage
- No long-term page-image retention
- Do not expose Google service account files to clients
