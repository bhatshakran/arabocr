cat <<'EOF' > tools/publish_to_cloud.sh
#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 3 ]; then
  echo "Usage: ./tools/publish_to_cloud.sh <pdf_path> <book_id> <title> [version]"
  exit 1
fi

PDF_PATH="$1"
BOOK_ID="$2"
TITLE="$3"
VERSION="${4:-1.0.0}"

source .env.build
mkdir -p tmp_packs
TMP_PACK="tmp_packs/${BOOK_ID}.mutalaah"

# 1. Export pack from local OCR cache
python3 tools/book_publisher.py export "$PDF_PATH" \
  --book-id "$BOOK_ID" \
  --title "$TITLE" \
  --version "$VERSION" \
  --out "$TMP_PACK" \
  --allow-partial

# 2. Register in web/public/library/catalogue.json and covers/
PACK_PATH=$(python3 tools/book_publisher.py publish "$TMP_PACK" --rights-confirmed | sed -n 's/^Published: //p')
PACK_NAME=$(basename "$PACK_PATH")

# 3. Upload only this new pack to Cloudflare R2
npx wrangler r2 object put "mutalaah-books/library/packs/${PACK_NAME}" --file="$PACK_PATH" --remote

# 4. Rebuild and deploy updated catalogue + cover to Cloudflare Pages
npm run site:build
npx wrangler pages deploy site-dist --project-name=mutalaah --branch=master

echo "Live in catalogue: $TITLE ($BOOK_ID v$VERSION)"
EOF
chmod +x tools/publish_to_cloud.sh
