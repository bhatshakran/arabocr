FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MUTALAAH_API_ONLY=1 \
    MUTALAAH_DATA_DIR=/data \
    MUTALAAH_CONFIG_DIR=/config \
    CAPTIONREADER_PORT=8080

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py page_ocr.py ./
RUN mkdir -p /data /config

EXPOSE 8080
CMD ["python", "server.py", "--host", "0.0.0.0", "--port", "8080", "--api-only"]
