Optional PDF.js bundle location.

The packaged start scripts use server.py + PyMuPDF, so these files are not required for the normal local workflow.

For a completely static deployment, place matching PDF.js 6.5.438 files here:
- pdf.min.mjs
- pdf.worker.min.mjs

Loading order in the browser:
1. These bundled files
2. The local PyMuPDF service started by the included launcher
3. cdnjs
4. jsDelivr

The old native-browser iframe fallback was removed because it can show a blank white area on Android and in browsers without an embedded PDF plug-in.
