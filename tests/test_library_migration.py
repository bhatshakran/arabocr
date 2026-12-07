"""Offline cache and publisher regression tests: no OCR credentials needed."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'backend'),str(ROOT/'tools')]
from page_ocr import PageOcrService
from migrate_ocr_cache import merge
from book_publisher import export_pack, read_cache, publish, file_sha, apply_corrections

POLY=[{'x':.1,'y':.1},{'x':.3,'y':.1},{'x':.3,'y':.2},{'x':.1,'y':.2}]
def payload(page,text='دُودَةٌ'):
    return {'ok':True,'page':page,'provider':'google_vision','providerVersion':'legacy-v1','wordCount':1,'words':[{'id':f'p{page}','text':text,'polygon':POLY,'confidence':.9}],'text':text}
def insert(db,digest,pages,usage=0,text='دُودَةٌ'):
    PageOcrService(db)
    with sqlite3.connect(db) as c:
        c.executemany('INSERT INTO page_ocr_cache VALUES(?,?,?,?,?,?,?,?,?,?)',[(digest,n,'google_vision','legacy-v1','ar,en',2.0,600,800,json.dumps(payload(n,text),ensure_ascii=False),'2026-11-25T12:00:00+00:00') for n in pages])
        if usage:c.execute('INSERT INTO page_ocr_usage VALUES(?,?,?,?)',('2026-11','google_vision',usage,'2026-11-25T12:00:00+00:00'))

class MigrationTests(unittest.TestCase):
    def test_merge_320_pages_without_duplicate_calls(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);old=root/'old.sqlite3';new=root/'new.sqlite3';h='a'*64
            insert(old,h,range(1,321),320)
            insert(new,h,[1,321],5,'كِتَابٌ')
            preview=merge(old,new)
            self.assertFalse(preview['applied']); self.assertEqual(preview['target_before']['unique_pages'],2)
            self.assertEqual(preview['target_after']['unique_pages'],321)
            self.assertEqual(preview['conflicting_cache_rows_kept_target'],1)
            result=merge(old,new,True);self.assertTrue(result['applied']);self.assertEqual(result['inserted_cache_rows'],319)
            self.assertEqual(result['target_after']['usage'][0]['pages'],320)
            self.assertTrue((Path(result['backup_dir'])/'source.sqlite3').is_file());self.assertTrue((Path(result['backup_dir'])/'target-before.sqlite3').is_file())
            self.assertEqual(merge(old,new,True)['inserted_cache_rows'],0)
            service=PageOcrService(new)
            with patch.object(service,'_run_provider',side_effect=AssertionError('Paid OCR must not run')) as provider:
                r=service.map_page(pdf_hash=h,page_number=50,image_bytes=b'not needed',image_width=900,image_height=1200,provider='google_vision',language_hints=['ar'],render_scale=3,reuse_existing=True)
                self.assertTrue(r['cached']);self.assertTrue(r['reusedExistingPage']);self.assertEqual(r['words'][0]['text'],'دُودَةٌ');provider.assert_not_called()
            with sqlite3.connect(old) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM page_ocr_cache').fetchone()[0],320)
            with sqlite3.connect(new) as c:self.assertIn('كِتَابٌ',c.execute('SELECT payload_json FROM page_ocr_cache WHERE page_number=1').fetchone()[0])
    def test_empty_target_and_export(self):
        import fitz
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);old=root/'old.sqlite3';new=root/'fresh'/'new.sqlite3';pdf=root/'book.pdf'
            with fitz.open() as doc:
                for i in range(2):doc.new_page(width=600,height=800).insert_text((60,60),f'Original test page {i+1}')
                doc.save(pdf)
            h=file_sha(pdf);insert(old,h,[1,2],2)
            self.assertEqual(merge(old,new)['target_after']['unique_pages'],2);self.assertFalse(new.exists())
            merge(old,new,True)
            maps,_=read_cache(new,h,2)
            apply_corrections(maps,[{'page':1,'wordId':'p1','text':'شِبْلٌ'}]);self.assertEqual(maps[1]['words'][0]['text'],'شِبْلٌ')
            pack=root/'book.mutalaah'
            export_pack(pdf,pack,maps,book_id='test-book',title='Original test book')
            dest=publish(pack,root/'public-library');self.assertEqual(file_sha(dest),file_sha(pack))
            self.assertEqual(merge(old,new)['target_after']['usage'][0]['pages'],2)
            with self.assertRaises(ValueError):export_pack(pdf,root/'bad.mutalaah',{1:maps[1]},book_id='test-book',title='Incomplete book')
    def test_unknown_schema_does_not_modify_target(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);old=root/'bad.sqlite3';new=root/'new.sqlite3'
            with sqlite3.connect(old) as c:c.execute('CREATE TABLE unexpected(x)')
            with self.assertRaises(ValueError):merge(old,new,True)
            self.assertFalse(new.exists())

if __name__=='__main__':unittest.main(verbosity=2)
