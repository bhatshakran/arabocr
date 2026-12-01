"""Create a private, consistent SQLite snapshot of each cloud cache DB."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import os


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--data-dir', type=Path, default=Path('/var/data'))
    p.add_argument('--out', type=Path, required=True, help='Private backup directory; transfer offsite securely')
    a = p.parse_args()
    os.umask(0o077)
    dest = a.out / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    dest.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name in ('cloud_ocr.sqlite3', 'cloud_quotas.sqlite3'):
        source = (a.data_dir / name).resolve(strict=True)
        with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src, closing(sqlite3.connect(dest / name)) as dst:
            src.backup(dst)
            if dst.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError(f'Backup integrity check failed: {name}')
    print(f'Private snapshot saved: {dest}. Move to encrypted offsite storage. Do not publish.')


if __name__ == '__main__':
    main()
