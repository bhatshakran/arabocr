#!/usr/bin/env python3
"""Inspect or safely merge older Mutalaah/CaptionReader SQLite OCR caches. No network calls."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import shutil
import sys
import tempfile
from contextlib import closing

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = Path(os.environ.get('MUTALAAH_DATA_DIR', ROOT / 'backend/captionreader_data')) / 'ocr_cache.sqlite3'
TABLES = {
    'page_ocr_cache': ('pdf_hash','page_number','provider','provider_version','language_key','render_scale','image_width','image_height','payload_json','created_at'),
    'page_ocr_usage': ('month_key','provider','pages','updated_at'),
}
KEY = TABLES['page_ocr_cache'][:6]


def readonly(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=30)


def verify(conn):
    if conn.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
        raise ValueError('SQLite integrity check failed')
    for table, columns in TABLES.items():
        info = conn.execute(f'PRAGMA table_info({table})').fetchall()
        if not set(columns).issubset({r[1] for r in info}):
            raise ValueError(f'Incompatible or missing {table} schema. Keep the original database and request a schema-specific migration.')


def snapshot(source, dest):
    # SQLite backup includes committed WAL records; copying a live .sqlite3 alone may not.
    with closing(readonly(source)) as src, closing(sqlite3.connect(dest)) as dst:
        src.backup(dst)
        verify(dst)


def stats(conn):
    return {
        'cached_rows': conn.execute('SELECT COUNT(*) FROM page_ocr_cache').fetchone()[0],
        'unique_pages': conn.execute('SELECT COUNT(*) FROM (SELECT DISTINCT pdf_hash,page_number FROM page_ocr_cache)').fetchone()[0],
        'books': conn.execute('SELECT COUNT(DISTINCT pdf_hash) FROM page_ocr_cache').fetchone()[0],
        'usage': [dict(zip(TABLES['page_ocr_usage'], row)) for row in conn.execute('SELECT month_key,provider,pages,updated_at FROM page_ocr_usage ORDER BY month_key,provider')],
        'book_pages': [dict(zip(('pdf_hash','unique_pages','first_page','last_page'), row)) for row in conn.execute('SELECT pdf_hash,COUNT(DISTINCT page_number),MIN(page_number),MAX(page_number) FROM page_ocr_cache GROUP BY pdf_hash ORDER BY pdf_hash')],
    }


def merge(source: Path, target: Path, apply=False):
    source, target = source.resolve(), target.resolve()
    if not source.is_file(): raise ValueError(f'Source database not found: {source}')
    if source == target or (target.exists() and source.samefile(target)):
        with closing(readonly(source)) as conn:
            verify(conn)
            return {'message':'Already using the same database; no migration necessary.', 'source':stats(conn)}
    # Create stable read snapshots, leaving both user databases unmodified during a dry run.
    with tempfile.TemporaryDirectory(prefix='mutalaah-ocr-migrate-') as temp:
        src_copy, dst_copy = Path(temp)/'source.sqlite3', Path(temp)/'target.sqlite3'
        snapshot(source, src_copy)
        if target.exists(): snapshot(target, dst_copy)
        else:
            sys.path.insert(0, str(ROOT/'backend'))
            from page_ocr import PageOcrService
            PageOcrService(dst_copy)
        with closing(readonly(src_copy)) as src, closing(sqlite3.connect(dst_copy)) as dst:
            before, incoming = stats(dst), stats(src)
            dst.execute('ATTACH DATABASE ? AS incoming', (src_copy.as_uri()+'?mode=ro',))
            cols = ','.join(TABLES['page_ocr_cache'])
            join = ' AND '.join(f'a.{c}=b.{c}' for c in KEY)
            collisions = dst.execute(f'SELECT COUNT(*) FROM main.page_ocr_cache a JOIN incoming.page_ocr_cache b ON {join} WHERE a.payload_json<>b.payload_json').fetchone()[0]
            dst.execute(f'INSERT OR IGNORE INTO main.page_ocr_cache ({cols}) SELECT {cols} FROM incoming.page_ocr_cache')
            # Preserve the greater counter for each month/provider, without double-counting overlapping histories.
            # The separate original source/target snapshots retain both exact histories.
            dst.execute('''INSERT INTO main.page_ocr_usage(month_key,provider,pages,updated_at)
                SELECT month_key,provider,pages,updated_at FROM incoming.page_ocr_usage WHERE 1
                ON CONFLICT(month_key,provider) DO UPDATE SET
                pages=MAX(page_ocr_usage.pages,excluded.pages),
                updated_at=MAX(page_ocr_usage.updated_at,excluded.updated_at)''')
            dst.commit()
            after = stats(dst)
            verify(dst)
            dst.execute('DETACH DATABASE incoming')
        report = {'source_path':str(source), 'target_path':str(target), 'source':incoming, 'target_before':before, 'target_after':after, 'inserted_cache_rows':after['cached_rows']-before['cached_rows'], 'new_unique_pages':after['unique_pages']-before['unique_pages'], 'conflicting_cache_rows_kept_target':collisions, 'usage_policy':'maximum of source and target per month/provider, not added; provider billing is authoritative', 'applied':False}
        if not apply: return report
        # The caller must stop both apps before applying. Backup destination and use a SQLite transaction,
        # not replacement of the live database file (which could leave stale WAL/SHM sidecars).
        target.parent.mkdir(parents=True, exist_ok=True)
        stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        backup_dir=target.parent/'migration-backups'/stamp
        backup_dir.mkdir(parents=True, exist_ok=False)
        shutil.copyfile(src_copy, backup_dir/'source.sqlite3')
        if target.exists(): snapshot(target, backup_dir/'target-before.sqlite3')
        else:
            sys.path.insert(0, str(ROOT/'backend'))
            from page_ocr import PageOcrService
            PageOcrService(target)
        with closing(sqlite3.connect(target, timeout=30)) as dst:
            verify(dst)
            dst.execute('ATTACH DATABASE ? AS incoming', (src_copy.as_uri()+'?mode=ro',))
            dst.execute('BEGIN IMMEDIATE')
            # Abort rather than applying a plan to a destination changed since inspection.
            if stats(dst) != before:
                dst.rollback()
                raise ValueError('Destination changed during migration. Stop both applications and retry.')
            dst.execute(f'INSERT OR IGNORE INTO main.page_ocr_cache ({cols}) SELECT {cols} FROM incoming.page_ocr_cache')
            dst.execute('''INSERT INTO main.page_ocr_usage(month_key,provider,pages,updated_at)
                SELECT month_key,provider,pages,updated_at FROM incoming.page_ocr_usage WHERE 1
                ON CONFLICT(month_key,provider) DO UPDATE SET pages=MAX(page_ocr_usage.pages,excluded.pages), updated_at=MAX(page_ocr_usage.updated_at,excluded.updated_at)''')
            verify(dst)
            if stats(dst) != after: raise ValueError('Post-merge count verification failed; transaction rolled back')
            dst.commit()
        report.update(applied=True, backup_dir=str(backup_dir))
        (backup_dir/'migration-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
        return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--source',required=True,type=Path,help='Old ocr_cache.sqlite3 path')
    p.add_argument('--target',type=Path,default=DEFAULT_DB,help='New database (defaults to backend/captionreader_data/ocr_cache.sqlite3)')
    p.add_argument('--apply',action='store_true',help='Apply merge after closing both apps; default is a read-only preview')
    a=p.parse_args()
    print(json.dumps(merge(a.source,a.target,a.apply),ensure_ascii=False,indent=2))
    if not a.apply: print('\nPreview only. Close both applications, then add --apply to commit.')

if __name__=='__main__':
    try: main()
    except (ValueError,OSError,sqlite3.Error) as exc: sys.exit(f'Migration failed: {exc}')
