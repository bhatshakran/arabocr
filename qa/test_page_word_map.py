from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

import server
from page_ocr import PageOcrService

PROJECT_DIR = Path(__file__).resolve().parents[1]
DEMO_PDF = PROJECT_DIR / "demo" / "the_quiet_garden_arabic.pdf"


def make_word(text: str, x0: float, x1: float, *, confidence: float = 0.96, break_after: str = "SPACE") -> dict:
    polygon = [
        {"x": x0, "y": 0.40},
        {"x": x1, "y": 0.40},
        {"x": x1, "y": 0.47},
        {"x": x0, "y": 0.47},
    ]
    return {
        "text": text,
        "confidence": confidence,
        "polygon": polygon,
        "bboxRatio": {"x0": x0, "y0": 0.40, "x1": x1, "y1": 0.47},
        "breakAfter": break_after,
        "languages": ["ar"],
    }


class PageWordMapTests(unittest.TestCase):
    def test_fragment_merge_and_persistent_cache(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            service = PageOcrService(Path(temp_dir) / "cache.sqlite3")
            calls = {"count": 0}

            def fake_provider(**_kwargs):
                calls["count"] += 1
                return {
                    "text": "دُودَةٌ",
                    "words": [
                        make_word("دُو", 0.40, 0.47, break_after="TYPE_UNSPECIFIED"),
                        make_word("دَةٌ", 0.475, 0.55, break_after="SPACE"),
                    ],
                    "quality": {"mock": True},
                }

            service._run_provider = fake_provider
            arguments = {
                "pdf_hash": "demo-hash",
                "page_number": 1,
                "image_bytes": b"mock-png",
                "image_width": 1000,
                "image_height": 1400,
                "provider": "google_vision",
                "language_hints": ["ar", "en"],
                "render_scale": 3.0,
                "merge_arabic_fragments": True,
            }

            first = service.map_page(**arguments)
            second = service.map_page(**arguments)

            self.assertEqual(first["wordCount"], 1)
            self.assertEqual(first["words"][0]["text"], "دُودَةٌ")
            self.assertTrue(second["cached"])
            self.assertEqual(calls["count"], 1)
            self.assertEqual(service.usage().get("google_vision"), 1)

    def test_page_map_api_contract(self) -> None:
        original_service = server.page_ocr_service
        with tempfile.TemporaryDirectory() as temp_dir:
            service = PageOcrService(Path(temp_dir) / "api-cache.sqlite3")

            def fake_provider(**_kwargs):
                return {
                    "text": "دُودَةٌ شِبْلٌ كِتَابٌ",
                    "words": [
                        make_word("دُودَةٌ", 0.20, 0.36, confidence=0.98),
                        make_word("شِبْلٌ", 0.43, 0.57, confidence=0.72),
                        make_word("كِتَابٌ", 0.65, 0.82, confidence=0.99),
                    ],
                    "quality": {"mock": True},
                }

            service._run_provider = fake_provider
            server.page_ocr_service = service
            client = TestClient(server.app)
            try:
                with DEMO_PDF.open("rb") as file_handle:
                    opened = client.post(
                        "/api/pdf/open",
                        files={"pdf": (DEMO_PDF.name, file_handle, "application/pdf")},
                    )
                self.assertEqual(opened.status_code, 200, opened.text)
                open_payload = opened.json()
                self.assertGreater(open_payload["pageCount"], 0)
                self.assertEqual(len(open_payload["pdfHash"]), 64)

                session_id = open_payload["sessionId"]
                mapped = client.post(
                    f"/api/pdf/{session_id}/page/1/word-map",
                    json={
                        "provider": "google_vision",
                        "language_hints": ["ar", "en"],
                        "render_scale": 2.0,
                    },
                )
                self.assertEqual(mapped.status_code, 200, mapped.text)
                payload = mapped.json()
                self.assertEqual(payload["wordCount"], 3)
                self.assertEqual(payload["words"][0]["text"], "دُودَةٌ")
                for word in payload["words"]:
                    for point in word["polygon"]:
                        self.assertGreaterEqual(point["x"], 0)
                        self.assertLessEqual(point["x"], 1)
                        self.assertGreaterEqual(point["y"], 0)
                        self.assertLessEqual(point["y"], 1)

                cached = client.post(
                    f"/api/pdf/{session_id}/page/1/word-map",
                    json={
                        "provider": "google_vision",
                        "language_hints": ["ar", "en"],
                        "render_scale": 2.0,
                    },
                )
                self.assertEqual(cached.status_code, 200)
                self.assertTrue(cached.json()["cached"])
            finally:
                server.page_ocr_service = original_service

    def test_exact_polygon_reread_contract(self) -> None:
        client = TestClient(server.app)
        with DEMO_PDF.open("rb") as file_handle:
            opened = client.post(
                "/api/pdf/open",
                files={"pdf": (DEMO_PDF.name, file_handle, "application/pdf")},
            )
        self.assertEqual(opened.status_code, 200, opened.text)
        session_id = opened.json()["sessionId"]

        original_recognizer = server._recognize_word_crop
        try:
            server._recognize_word_crop = lambda _image, _request: ("يَدْعُوهُ", "Nuqta mock", [])
            response = client.post(
                f"/api/pdf/{session_id}/page/1/reread-word",
                json={
                    "bbox_ratio": {"x0": 0.10, "y0": 0.10, "x1": 0.25, "y1": 0.20},
                    "provider": "nuqta",
                    "padding_ratio": 0.20,
                },
            )
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["text"], "يَدْعُوهُ")
            self.assertEqual(response.json()["provider"], "Nuqta mock")
        finally:
            server._recognize_word_crop = original_recognizer


if __name__ == "__main__":
    unittest.main(verbosity=2)
