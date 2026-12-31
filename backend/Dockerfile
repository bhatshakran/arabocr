FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MUTALAAH_HOST=0.0.0.0 \
    CAPTIONREADER_PORT=9000 \
    MUTALAAH_DATA_DIR=/data

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    curl \
    sqlite3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN pip install --upgrade pip && pip install \
    fastapi \
    "uvicorn[standard]" \
    python-multipart \
    python-dotenv \
    pydantic \
    PyMuPDF \
    opencv-python-headless \
    numpy \
    Pillow \
    certifi \
    litellm \
    "PyJWT[crypto]" \
    boto3 \
    google-cloud-vision

COPY . /app

RUN mkdir -p /data/pdfs /data/backups /data/logs && \
    adduser --disabled-password --gecos "" mutalaah && \
    chown -R mutalaah:mutalaah /app /data

USER mutalaah
EXPOSE 9000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:9000/api/health || exit 1

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "9000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
