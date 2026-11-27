# QA tests

Run from the project directory after dependencies are installed:

```sh
.venv/bin/python -m unittest qa/test_page_word_map.py -v
```

Windows:

```text
.venv\Scripts\python.exe -m unittest qa/test_page_word_map.py -v
```

The tests use a mock OCR provider, so they validate the page-map API, normalized polygons, Arabic fragment merging, exact-polygon reread contract, and SQLite cache without making a paid cloud request.
