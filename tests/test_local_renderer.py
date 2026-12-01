"""Local-only smoke test using a caller-supplied PDF (no cloud credentials needed)."""
import os
import sys
import tempfile
from pathlib import Path
from fastapi.testclient import TestClient

if len(sys.argv) != 2:
    raise SystemExit('Usage: python tests/test_local_renderer.py path/to/book.pdf')
pdf = Path(sys.argv[1])
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
with tempfile.TemporaryDirectory() as data_dir:
    os.environ['MUTALAAH_DATA_DIR'] = data_dir
    os.environ['MUTALAAH_API_ONLY'] = '1'
    import server
    with TestClient(server.app) as client:
        health = client.get('/api/health')
        assert health.status_code == 200 and health.json()['ok']
        with pdf.open('rb') as fh:
            result = client.post('/api/pdf/open', files={'pdf': (pdf.name, fh, 'application/pdf')})
        assert result.status_code == 200, result.text
        document = result.json()
        session = document['sessionId']
        try:
            assert document['pageCount'] > 0
            for page in sorted({1, min(52, document['pageCount']), document['pageCount']}):
                response = client.get(f'/api/pdf/{session}/page/{page}?scale=1.5')
                assert response.status_code == 200 and response.content[:8] == b'\x89PNG\r\n\x1a\n'
                text = client.get(f'/api/pdf/{session}/page/{page}/text')
                assert text.status_code == 200 and 'words' in text.json()
                print(f'Local PDF page {page} rendered; PNG size {len(response.content)} bytes')
            print(f'PASS: {document["pageCount"]}-page PDF opened without a cloud call')
        finally:
            assert client.delete(f'/api/pdf/{session}').status_code == 200
