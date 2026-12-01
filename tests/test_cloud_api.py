"""Local security/contract tests; no external credentials or provider requests."""
import concurrent.futures
import io
import json
import sqlite3
import sys
import tempfile
import time
import unittest
import uuid
from dataclasses import replace
from pathlib import Path
from unittest.mock import Mock

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'backend'))
from cloud_server import Settings, TokenVerifier, QuotaStore, create_app, MAX_BODY
from page_ocr import PageOcrService

A=str(uuid.uuid4()); B=str(uuid.uuid4())
ORIGIN='https://mutalaah.pages.dev'; ISSUER='https://test.supabase.co/auth/v1'

def png(color='white', size=(200,300)):
    buf=io.BytesIO();Image.new('RGB',size,color).save(buf,format='PNG');return buf.getvalue()

class CloudTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        self.settings=Settings(ISSUER,(ORIGIN,),self.root,frozenset({A,B}),'google_vision','server-model','secret-key',requests_minute=100,ocr_day=2,ai_day=2,ocr_month=3,ai_month=3)
        self.key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        jwk=jwt.PyJWK.from_json(json.dumps({**json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key())), 'kid':'test-key','alg':'RS256'}))
        self.verify=TokenVerifier(self.settings);self.verify.jwks=Mock();self.verify.jwks.get_signing_keys.return_value=[jwk]
        self.ocr=PageOcrService(self.root/'cloud_ocr.sqlite3');self.calls=[];self.ai_calls=[]
        def fake_ocr(**kwargs):
            self.calls.append(kwargs)
            polygon=[{'x':.1,'y':.1},{'x':.3,'y':.1},{'x':.3,'y':.2},{'x':.1,'y':.2}]
            return {'words':[{'text':'دُودَةٌ','confidence':.98,'polygon':polygon,'bboxRatio':{'x0':.1,'y0':.1,'x1':.3,'y1':.2}}],'text':'دُودَةٌ'}
        self.ocr._run_provider=fake_ocr
        def fake_ai(settings,payload):
            self.ai_calls.append((settings.ai_model,payload))
            return {'candidates':[{'content':{'parts':[{'text':'test response'}]}}]}
        self.app=create_app(self.settings,verifier=self.verify,ocr_service=self.ocr,ai_call=fake_ai)
        self.client=TestClient(self.app)
    def tearDown(self):self.client.close();self.tmp.cleanup()
    def token(self,user=A,**extra):
        now=int(time.time());return jwt.encode({'sub':user,'iss':ISSUER,'aud':'authenticated','role':'authenticated','iat':now,'exp':now+600,**extra},self.key,algorithm='RS256',headers={'kid':'test-key'})
    def headers(self,user=A,**extra):return {'Authorization':'Bearer '+self.token(user,**extra),'Origin':ORIGIN}
    def page(self,user=A,number=1,data=None):
        return self.client.post('/api/ocr/page-image',headers=self.headers(user),files={'image':('page.png',data if data is not None else png(),'image/png')},data={'pdf_hash':'a'*64,'page_number':str(number),'provider':'arbitrary','force':'true','render_scale':'3'})
    def ai(self,user=A,text='Explain this word',**extra):
        return self.client.post('/api/gemini/generate',headers=self.headers(user),json={'model':'expensive-client-model','contents':[{'role':'user','parts':[{'text':text}]}],'generation_config':{'maxOutputTokens':99999,'temperature':.2,'tools':[{'bad':True}]},**extra})
    def test_auth_and_route_allowlist(self):
        self.assertEqual(self.client.get('/api/health').status_code,200)
        self.assertEqual(self.client.get('/api/config').status_code,401)
        for claims in ({'aud':'other'},{'iss':'https://evil.test'},{'exp':int(time.time())-10},{'role':'anon'},{'is_anonymous':True}):
            self.assertEqual(self.client.get('/api/config',headers=self.headers(**claims)).status_code,401)
        self.assertEqual(self.client.get('/api/config',headers=self.headers(str(uuid.uuid4()))).status_code,403)
        self.assertEqual(self.client.get('/api/config',headers={**self.headers(),'Origin':'https://evil.test'}).status_code,403)
        self.assertEqual(self.client.get('/api/config',headers=self.headers()).status_code,200)
        self.assertNotIn('secret-key',self.client.get('/api/config',headers=self.headers()).text)
        for path in ('/api/pdf/open','/api/ocr/status','/openapi.json','/captionreader.env','/cloud_ocr.sqlite3','/tools/book_publisher.py'):
            self.assertEqual(self.client.get(path,headers=self.headers()).status_code,404)
        self.assertEqual(self.client.post('/api/pdf/open',headers=self.headers()).status_code,404)
        pre=self.client.options('/api/ocr/page-image',headers={'Origin':ORIGIN,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'})
        self.assertEqual(pre.status_code,200);self.assertEqual(pre.headers['access-control-allow-origin'],ORIGIN)
    def test_ocr_cache_scoped_content_bound_and_quota(self):
        first=self.page(); self.assertEqual(first.status_code,200,first.text);self.assertEqual(first.json()['words'][0]['text'],'دُودَةٌ')
        second=self.page();self.assertTrue(second.json()['cached']);self.assertEqual(len(self.calls),1)
        # Restart the service with the same database: no repeated paid request.
        with TestClient(create_app(self.settings,verifier=self.verify,ocr_service=self.ocr)) as reopened:
            r=reopened.post('/api/ocr/page-image',headers=self.headers(),files={'image':('page.png',png(),'image/png')},data={'pdf_hash':'a'*64,'page_number':'1','render_scale':'3'});self.assertEqual(r.status_code,200);self.assertTrue(r.json()['cached'])
        self.assertEqual(len(self.calls),1)
        self.assertEqual(self.page(B).status_code,200);self.assertEqual(len(self.calls),2)
        # Client can't poison a cache key with changed image content.
        self.assertEqual(self.page(data=png('black')).status_code,200);self.assertEqual(len(self.calls),3)
        self.assertEqual(self.page(number=2).status_code,429);self.assertEqual(len(self.calls),3)
        self.assertEqual(QuotaStore(self.root/'cloud_quotas.sqlite3').usage('ocr'),3)
        self.assertEqual(self.client.delete('/api/ocr/my-cache',headers=self.headers()).status_code,200)
        self.assertEqual(self.page(B).status_code,200);self.assertEqual(len(self.calls),3)
        self.assertEqual(self.page().status_code,429) # erasing cache does not reset quota
    def test_ai_limits_and_cache(self):
        self.assertEqual(self.ai().status_code,200);self.assertEqual(len(self.ai_calls),1)
        model,payload=self.ai_calls[0];self.assertEqual(model,'server-model');self.assertEqual(payload['generationConfig']['maxOutputTokens'],4096);self.assertNotIn('tools',payload['generationConfig'])
        self.assertEqual(self.ai().status_code,200);self.assertEqual(len(self.ai_calls),1)
        self.assertEqual(self.ai(B).status_code,200);self.assertEqual(len(self.ai_calls),2)
        self.assertEqual(self.ai(text='x'*20001).status_code,413)
        self.assertEqual(self.ai(api_key='not-accepted').status_code,400)
        self.assertEqual(self.ai(text='different question').status_code,200)
        self.assertEqual(self.ai(text='another question').status_code,429);self.assertEqual(len(self.ai_calls),3)
        self.assertEqual(QuotaStore(self.root/'cloud_quotas.sqlite3').usage('ai'),3)
    def test_upload_boundaries(self):
        self.assertEqual(self.page(data=b'not an image').status_code,400)
        self.assertEqual(self.page(data=png(size=(6001,2))).status_code,413)
        self.assertEqual(self.client.post('/api/gemini/generate',headers={**self.headers(),'Content-Length':str(MAX_BODY+1)},content=b'').status_code,413)
        self.assertEqual(self.client.post('/api/gemini/generate',headers=self.headers(),content=(b'x'*(1024*1024) for _ in range(9))).status_code,413)
        self.assertEqual(len(self.calls),0);self.assertEqual(len(self.ai_calls),0)
    def test_atomic_quota(self):
        store=QuotaStore(self.root/'concurrency.sqlite3')
        def task(_):
            try:store.reserve([('ocr-month','*','2026-12',5)]);return True
            except HTTPException:return False
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            self.assertEqual(sum(pool.map(task,range(30))),5)
    def test_attempts_count_on_upstream_failure(self):
        def failed(**_): raise RuntimeError('private provider details /etc/secrets/vision.json')
        self.ocr._run_provider=failed
        r=self.page();self.assertEqual(r.status_code,503);self.assertNotIn('vision.json',r.text)
        self.assertEqual(QuotaStore(self.root/'cloud_quotas.sqlite3').usage('ocr'),1)
    def test_fail_closed_config(self):
        from unittest.mock import patch
        with patch.dict('os.environ',{},clear=True):
            with self.assertRaises(RuntimeError): Settings.from_env()

if __name__=='__main__': unittest.main()
