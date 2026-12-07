# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_all, collect_submodules

fitz_data, fitz_bins, fitz_hidden = collect_all("fitz")
cv2_data, cv2_bins, cv2_hidden = collect_all("cv2")
google_hidden = collect_submodules("google.cloud") + collect_submodules("google.api_core")

analysis = Analysis(
    ["server.py"],
    pathex=["."],
    binaries=fitz_bins + cv2_bins,
    datas=fitz_data + cv2_data,
    hiddenimports=fitz_hidden + cv2_hidden + google_hidden + [
        "multipart",
        "dotenv",
        "google.auth",
        "google.oauth2.service_account",
    ],
    hookspath=[],
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "pytest"],
    noarchive=False,
)
pyz = PYZ(analysis.pure)
exe = EXE(
    pyz,
    analysis.scripts,
    analysis.binaries,
    analysis.datas,
    [],
    name="mutalaah-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
)
