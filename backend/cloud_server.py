"""Restricted public web API. Never deploy the local reader server publicly.

Only page images, cropped text images and bounded AI requests are accepted.
Run one instance/worker with a persistent disk. Prepared books never use this API.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import http.client
import io
import json
import logging
import math
import os
import re
import sqlite3
import ssl
import threading
import time
import uuid
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlparse, urlsplit
from urllib.request import Request as UrlRequest
from urllib.request import urlopen

import jwt
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from page_ocr import PageOcrError, PageOcrMonthlyLimitExceeded, PageOcrService
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

LOG = logging.getLogger('mutalaah.cloud')
MIB = 1024 * 1024
MAX_BODY = 8 * MIB
MAX_IMAGE = 5 * MIB
MAX_CROP = 3 * MIB
MAX_PIXELS = 12_000_000
MAX_TEXT = 20_000
MAX_OUTPUT = 16384
ROUTES = {
    ('GET', '/api/config'), ('GET', '/api/ocr/providers/status'),
    ('POST', '/api/ocr/page-image'), ('POST', '/api/ocr/reread-image'),
    ('POST', '/api/openai/generate'), ('POST', '/api/ai/generate'),
    ('POST', '/api/gemini/generate'), ('DELETE','/api/ocr/my-cache'),
}


def positive(name, default):
    value = int(os.environ.get(name, str(default)))
    if value < 1:
        raise RuntimeError(f'{name} must be positive')
    return value


@dataclass(frozen=True)
class Settings:
    issuer: str
    origins: tuple[str, ...]
    data_dir: Path
    allowed_ids: frozenset[str]
    provider: str
    ai_model: str
    ai_key: str = field(repr=False)
    requests_minute: int = 30
    ocr_day: int = 60
    ai_day: int = 30
    ocr_month: int = 1000
    ai_month: int = 500
    concurrency: int = 3

    @classmethod
    def from_env(cls):
        issuer = os.environ.get('MUTALAAH_AUTH_ISSUER', '').rstrip('/')
        p = urlparse(issuer)
        if (p.scheme != 'https' or not p.hostname or p.hostname == 'supabase.co'
                or not p.hostname.endswith('.supabase.co') or p.path != '/auth/v1'
                or p.query or p.fragment or p.username or p.password or p.port):
            raise RuntimeError('Set MUTALAAH_AUTH_ISSUER to https://PROJECT.supabase.co/auth/v1')
        origins = tuple(x.strip().rstrip('/') for x in os.environ.get('MUTALAAH_CORS_ORIGINS', '').split(',') if x.strip())
        if not origins or any(urlparse(o).scheme != 'https' or not urlparse(o).hostname or urlparse(o).path or urlparse(o).query or urlparse(o).fragment or '*' in o for o in origins):
            raise RuntimeError('Set MUTALAAH_CORS_ORIGINS to exact HTTPS frontend origins')
        directory = os.environ.get('MUTALAAH_DATA_DIR', '')
        if not directory or not Path(directory).is_absolute():
            raise RuntimeError('Set MUTALAAH_DATA_DIR to the persistent disk mount path')
        data_dir = Path(directory)
        data_dir.mkdir(parents=True, exist_ok=True)
        raw_allowed = os.environ.get('MUTALAAH_ALLOWED_USER_IDS', '')
        allow_all = os.environ.get('MUTALAAH_ALLOW_ALL_USERS', '').strip().lower() in {'1', 'true', 'yes', 'on'} or raw_allowed.strip() == '*'
        allowed = frozenset({'*'}) if allow_all else frozenset(str(uuid.UUID(x.strip())) for x in raw_allowed.split(',') if x.strip())
        if not allowed:
            raise RuntimeError('Set MUTALAAH_ALLOWED_USER_IDS to invited UUIDs or set MUTALAAH_ALLOW_ALL_USERS=1')
        provider = os.environ.get('MUTALAAH_CLOUD_OCR_PROVIDER','google_vision')
        if provider not in {'surya','google_vision','google_document_ai'}:
            raise RuntimeError('Unsupported server OCR provider')
        model = (os.environ.get('OPENAI_MODEL') or 'gpt-4.1-mini').strip()
        if not re.fullmatch(r'[A-Za-z0-9._:-]{1,100}', model):
            raise RuntimeError('Invalid server AI model')
        api_key = os.environ.get('OPENAI_API_KEY', '').strip()
        return cls(issuer, origins, data_dir, allowed, provider, model,
                   api_key,
                   positive('MUTALAAH_REQUESTS_PER_MINUTE',30), positive('MUTALAAH_OCR_PER_USER_DAY',60),
                   positive('MUTALAAH_AI_PER_USER_DAY',30), positive('MUTALAAH_OCR_MONTHLY_LIMIT',1000),
                   positive('MUTALAAH_AI_MONTHLY_LIMIT',500), positive('MUTALAAH_MAX_CONCURRENT',3))


class QuotaStore:
    """Atomic, persistent reservations; attempts (including failed upstream calls) count."""
    def __init__(self, path):
        self.path = path
        with closing(self.connect()) as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS quota (bucket TEXT NOT NULL, subject TEXT NOT NULL, window TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(bucket,subject,window))')
            db.execute('CREATE TABLE IF NOT EXISTS ai_cache (subject TEXT NOT NULL, cache_key TEXT NOT NULL, result TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(subject,cache_key))')

    def connect(self):
        return sqlite3.connect(self.path, timeout=10, isolation_level=None)

    def reserve(self, rows):
        with closing(self.connect()) as db:
            db.execute('BEGIN IMMEDIATE')
            try:
                for bucket, subject, window, limit in rows:
                    row = db.execute('SELECT count FROM quota WHERE bucket=? AND subject=? AND window=?',(bucket,subject,window)).fetchone()
                    if row and row[0] >= limit:
                        raise HTTPException(429, 'Usage limit reached. Try again when your allowance resets.', headers={'Retry-After':'60'})
                for bucket, subject, window, _ in rows:
                    db.execute('INSERT INTO quota VALUES (?,?,?,1) ON CONFLICT(bucket,subject,window) DO UPDATE SET count=count+1',(bucket,subject,window))
                # Minute counters need not grow forever; retain daily/monthly cost history.
                db.execute("DELETE FROM quota WHERE bucket LIKE '%minute' AND window < ?",(datetime.now(timezone.utc).strftime('%Y-%m-%dT%H'),))
                db.execute('COMMIT')
            except BaseException:
                db.execute('ROLLBACK')
                raise

    def requests(self, user, settings):
        window = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M')
        self.reserve([('requests-minute',user,window,settings.requests_minute),('global-minute','*',window,300)])

    def paid(self, kind, user, settings):
        now = datetime.now(timezone.utc)
        daily = settings.ocr_day if kind=='ocr' else settings.ai_day
        monthly = settings.ocr_month if kind=='ocr' else settings.ai_month
        self.reserve([(kind+'-day',user,now.strftime('%Y-%m-%d'),daily),(kind+'-month','*',now.strftime('%Y-%m'),monthly)])

    def cached_ai(self,user,key):
        with closing(self.connect()) as db:
            row=db.execute('SELECT result FROM ai_cache WHERE subject=? AND cache_key=? AND expires_at>?',(user,key,int(time.time()))).fetchone()
        return json.loads(row[0]) if row else None

    def save_ai(self,user,key,result):
        # No raw prompt/image is stored; cache only the generated response for 30 days.
        raw=json.dumps(result,ensure_ascii=False,separators=(',',':'))
        if len(raw.encode('utf-8'))>256*1024:return
        with closing(self.connect()) as db:
            db.execute('DELETE FROM ai_cache WHERE expires_at<=?',(int(time.time()),))
            db.execute('INSERT OR REPLACE INTO ai_cache VALUES (?,?,?,?)',(user,key,raw,int(time.time())+30*86400))

    def delete_ai(self,user):
        with closing(self.connect()) as db:
            db.execute('DELETE FROM ai_cache WHERE subject=?',(user,))

    def usage(self, kind):
        with closing(self.connect()) as db:
            row = db.execute('SELECT count FROM quota WHERE bucket=? AND subject=? AND window=?',(kind+'-month','*',datetime.now(timezone.utc).strftime('%Y-%m'))).fetchone()
        return row[0] if row else 0


class TokenVerifier:
    def __init__(self, settings):
        self.settings = settings
        self.jwks = jwt.PyJWKClient(settings.issuer+'/.well-known/jwks.json', lifespan=300, timeout=5)

    def __call__(self, token):
        try:
            if len(token)>8192:
                raise ValueError('token too large')
            header = jwt.get_unverified_header(token)
            alg, kid = header.get('alg'), header.get('kid')
            if alg not in {'ES256','RS256'} or not isinstance(kid,str) or len(kid)>128:
                raise ValueError('unsupported signing key')
            # No forced network refresh for arbitrary unknown key IDs.
            key = next((k for k in self.jwks.get_signing_keys() if k.key_id==kid and k.algorithm_name==alg),None)
            if key is None:
                raise ValueError('unknown signing key')
            claims = jwt.decode(token,key.key,algorithms=[alg],issuer=self.settings.issuer,audience='authenticated',options={'require':['exp','iat','sub','iss','aud']})
            if claims.get('role') != 'authenticated' or claims.get('is_anonymous') is True:
                raise ValueError('not a registered user')
            user = str(uuid.UUID(claims['sub']))
        except Exception:
            raise HTTPException(401,'Sign in to use Mutalaah AI.',headers={'WWW-Authenticate':'Bearer'}) from None
        if '*' not in self.settings.allowed_ids and user not in self.settings.allowed_ids:
            raise HTTPException(403,'This account does not have cloud access yet.')
        return user


class ApiGuard:
    """Bound the body before multipart/JSON parsing, including chunked uploads."""
    def __init__(self, app, settings, quotas, verify):
        self.app,self.settings,self.quotas,self.verify=app,settings,quotas,verify
        self.slots=asyncio.Semaphore(settings.concurrency)

    async def __call__(self, scope, receive, send):
        if scope['type']!='http':
            return await self.app(scope,receive,send)
        method,path=scope['method'],scope['path']
        if (method,path)==('GET','/api/health'):
            return await self.app(scope,receive,send)
        headers=dict(scope['headers'])
        async def error(status, detail, extra=None):
            await JSONResponse({'detail':detail},status_code=status,headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',**(extra or {})})(scope,receive,send)
        if (method,path) not in ROUTES:
            return await error(404,'Endpoint not available.')
        origin=headers.get(b'origin',b'').decode('latin1')
        if origin and origin not in self.settings.origins:
            return await error(403,'Origin not allowed.')
        try:
            length=int(headers.get(b'content-length',b'0'))
        except ValueError:
            return await error(400,'Invalid request size.')
        if length<0 or length>MAX_BODY:
            return await error(413,'Request too large (8 MiB maximum).')
        if headers.get(b'content-encoding',b'identity').lower()!=b'identity':
            return await error(415,'Compressed request bodies are not supported.')
        auth=headers.get(b'authorization',b'').decode('latin1')
        if not auth.startswith('Bearer ') or len(auth)>8200:
            return await error(401,'Sign in to use Mutalaah AI.',{'WWW-Authenticate':'Bearer'})
        if self.slots.locked():
            return await error(429,'Service busy. Try again shortly.',{'Retry-After':'5'})
        async with self.slots:
            try:
                user=await asyncio.to_thread(self.verify,auth[7:])
                await asyncio.to_thread(self.quotas.requests,user,self.settings)
                scope.setdefault('state',{})['user_id']=user
                body=bytearray()
                async with asyncio.timeout(26):
                    while True:
                        msg=await receive()
                        if msg['type']=='http.disconnect': return
                        chunk=msg.get('body',b'')
                        if len(body)+len(chunk)>MAX_BODY:
                            return await error(413,'Request too large (8 MiB maximum).')
                        body.extend(chunk)
                        if not msg.get('more_body'): break
                consumed=False
                async def replay():
                    nonlocal consumed
                    if consumed: return await receive()
                    consumed=True
                    return {'type':'http.request','body':bytes(body),'more_body':False}
                async def safe_send(msg):
                    if msg['type']=='http.response.start':
                        msg['headers']=[(k,v) for k,v in msg.get('headers',[]) if k.lower()!=b'cache-control']+[(b'cache-control',b'no-store'),(b'x-content-type-options',b'nosniff')]
                    await send(msg)
                return await self.app(scope,replay,safe_send)
            except HTTPException as exc:
                return await error(exc.status_code,str(exc.detail),exc.headers)
            except TimeoutError:
                return await error(408,'Request timed out.')
            except Exception:
                LOG.warning('API guard rejected request',exc_info=False)
                return await error(503,'Service temporarily unavailable.')


def checked_image(data, max_bytes=MAX_IMAGE):
    if not data or len(data)>max_bytes:
        raise HTTPException(413,'Image exceeds the allowed size.')
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.format not in {'PNG','JPEG'} or getattr(im,'n_frames',1)!=1:
                raise ValueError('invalid format')
            w,h=im.size
            if min(w,h)<1 or max(w,h)>6000 or w*h>MAX_PIXELS:
                raise HTTPException(413,'Image dimensions exceed the allowed limit.')
            im.verify()
        with Image.open(io.BytesIO(data)) as im:
            im.load()
            # Canonicalize to PNG and strip metadata; bound expanded bytes too.
            out=io.BytesIO(); im.convert('RGB').save(out,format='PNG')
            clean=out.getvalue()
        if len(clean)>max_bytes:
            raise HTTPException(413,'Decoded image exceeds the allowed size.')
        return clean,w,h
    except HTTPException: raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(400,'Upload a valid PNG or JPEG image.') from None


class AiBody(BaseModel):
    # Existing reader sends a model field; it is intentionally ignored.
    model: str | None = Field(default=None,max_length=100)
    contents: list[dict] = Field(min_length=1,max_length=1)
    generation_config: dict = Field(default_factory=dict)
    api_key: str | None = None


def sanitize_ai(body: AiBody):
    if body.api_key:
        raise HTTPException(400,'Client API keys are not accepted.')
    message=body.contents[0]
    parts=message.get('parts')
    if message.get('role','user')!='user' or not isinstance(parts,list) or not 1<=len(parts)<=4:
        raise HTTPException(400,'Invalid AI request.')
    sanitized=[]; chars=0; images=0
    for part in parts:
        if not isinstance(part,dict) or len(part)!=1:
            raise HTTPException(400,'Invalid AI request part.')
        if 'text' in part and isinstance(part['text'],str):
            chars+=len(part['text']); sanitized.append({'text':part['text']})
        elif 'inline_data' in part or 'inlineData' in part:
            images+=1
            raw=part.get('inline_data',part.get('inlineData'))
            if images>1 or not isinstance(raw,dict) or not isinstance(raw.get('data'),str):
                raise HTTPException(400,'Only one image is allowed.')
            try: decoded=base64.b64decode(raw['data'],validate=True)
            except (binascii.Error,ValueError): raise HTTPException(400,'Invalid image encoding.') from None
            image,_,_=checked_image(decoded,MAX_CROP)
            sanitized.append({'inline_data':{'mime_type':'image/png','data':base64.b64encode(image).decode('ascii')}})
        else: raise HTTPException(400,'Unsupported AI request part.')
    if chars>MAX_TEXT or chars<1:
        raise HTTPException(413,'AI text must be between 1 and 20,000 characters.')
    config=body.generation_config
    try:
        n=int(config.get('max_completion_tokens') or config.get('maxOutputTokens') or 2048); temp=float(config.get('temperature',1))
        if not math.isfinite(temp): raise ValueError
    except (ValueError,TypeError,OverflowError): raise HTTPException(400,'Invalid AI options.') from None
    output={'maxOutputTokens':max(1,min(MAX_OUTPUT,n)), 'temperature':1, 'candidateCount':1}
    if config.get('responseMimeType')=='application/json': output['responseMimeType']='application/json'
    return {'contents':[{'role':'user','parts':sanitized}],'generationConfig':output}


_CLOUD_SSL_CONTEXT=ssl.create_default_context()
_CLOUD_CONN_LOCK=threading.Lock()
_CLOUD_CONN_POOL=[]
_CLOUD_REASONING_RE=re.compile(r'^(?:gpt-5|o1|o3|o4)(?:$|[-_])',re.IGNORECASE)

def _cloud_post_openai(url,body_bytes,api_key,timeout=90):
    parsed=urlsplit(url)
    host=parsed.hostname or 'api.openai.com'
    port=parsed.port or 443
    path=parsed.path or '/v1/chat/completions'
    if parsed.query: path=f'{path}?{parsed.query}'
    headers={
        'Host':host,
        'Connection':'keep-alive',
        'Content-Type':'application/json',
        'Accept':'application/json',
        'Authorization':f'Bearer {api_key}',
    }
    for attempt in range(2):
        conn=None
        with _CLOUD_CONN_LOCK:
            while _CLOUD_CONN_POOL:
                cand=_CLOUD_CONN_POOL.pop()
                if cand.sock is not None:
                    cand.timeout=timeout
                    conn=cand
                    break
        if conn is None:
            conn=http.client.HTTPSConnection(host,port,timeout=timeout,context=_CLOUD_SSL_CONTEXT)
        try:
            conn.request('POST',path,body=body_bytes,headers=headers)
            resp=conn.getresponse()
            raw=resp.read(2*MIB+1)
            status=resp.status
            conn_hdr=(resp.getheader('Connection') or '').lower()
            if 'close' in conn_hdr or status>=500:
                conn.close()
            else:
                with _CLOUD_CONN_LOCK:
                    if len(_CLOUD_CONN_POOL)<4: _CLOUD_CONN_POOL.append(conn)
                    else: conn.close()
            if status<200 or status>=300:
                raise RuntimeError(f'upstream status {status}')
            return raw
        except (http.client.HTTPException,OSError):
            try: conn.close()
            except Exception: pass
            if attempt==1: raise
    raise RuntimeError('upstream connection failed')

def call_ai(settings,payload):
    url=os.environ.get('OPENAI_BASE_URL','https://api.openai.com/v1').rstrip('/')+'/chat/completions'
    msg_parts=payload.get('contents',[{}])[0].get('parts',[])
    content_blocks=[]
    for p in msg_parts:
        if 'text' in p and isinstance(p['text'],str):
            content_blocks.append({'type':'text','text':p['text']})
        elif 'inline_data' in p and isinstance(p['inline_data'],dict):
            mime=p['inline_data'].get('mime_type','image/png')
            data=p['inline_data'].get('data','')
            content_blocks.append({'type':'image_url','image_url':{'url':f'data:{mime};base64,{data}'}})
    gen=payload.get('generationConfig') or {}
    model=settings.ai_model
    is_reasoning=bool(_CLOUD_REASONING_RE.match(str(model or '').strip()))
    max_out=int(gen.get('maxOutputTokens',1024))
    body={
        'model':model,
        'messages':[{'role':'user','content':content_blocks[0]['text'] if len(content_blocks)==1 and content_blocks[0]['type']=='text' else content_blocks}],
    }
    body['temperature']=1
    if is_reasoning:
        lm=str(model or '').strip().lower()
        if lm.startswith(('o1','o3','o4')): body['reasoning_effort']='low'
        elif not lm.startswith(('gpt-5-pro','gpt-5-chat')): body['reasoning_effort']='minimal'
        body['max_completion_tokens']=max(max_out,500)
    else:
        body['max_completion_tokens']=max_out
    if gen.get('responseMimeType')=='application/json':
        body['response_format']={'type':'json_object'}
    encoded=json.dumps(body,separators=(',',':')).encode()
    if url.lower().startswith('https://'):
        raw=_cloud_post_openai(url,encoded,settings.ai_key,timeout=90)
    else:
        request=UrlRequest(url,data=encoded,headers={'Content-Type':'application/json','Authorization':f'Bearer {settings.ai_key}'},method='POST')
        with urlopen(request,timeout=90) as response:
            raw=response.read(2*MIB+1)
    if len(raw)>2*MIB: raise RuntimeError('upstream response too large')
    result=json.loads(raw)
    msg=(result.get('choices') or [{}])[0].get('message') or {}
    content=msg.get('content','')
    if isinstance(content,list):
        text=''.join(str(p.get('text','')) for p in content if isinstance(p,dict) and p.get('type')=='text')
    else:
        text=str(content or '')
    # Never forward provider metadata, error messages or credentials.
    return {'candidates':[{'content':{'parts':[{'text':text}]}}],'text':text}


def create_app(settings=None, *, verifier=None, ocr_service=None, ai_call=call_ai):
    settings=settings or Settings.from_env()
    quotas=QuotaStore(settings.data_dir/'cloud_quotas.sqlite3')
    # Keep public user caches separate from any historical private/local cache.
    ocr=ocr_service or PageOcrService(settings.data_dir/'cloud_ocr.sqlite3')
    ocr_lock=asyncio.Lock()
    ai_lock=asyncio.Lock()
    owner_db=settings.data_dir/'cloud_ocr.sqlite3'
    # Keep ownership metadata beside page maps so a user's cache can be erased.
    with closing(sqlite3.connect(owner_db)) as db:
        db.execute('CREATE TABLE IF NOT EXISTS cloud_cache_owner (cache_hash TEXT PRIMARY KEY, subject TEXT NOT NULL)')
        db.commit()
    def reserve_page(user,cache_hash):
        quotas.paid('ocr',user,settings)
        with closing(sqlite3.connect(owner_db,timeout=10)) as db:
            db.execute('INSERT OR IGNORE INTO cloud_cache_owner VALUES (?,?)',(cache_hash,user)); db.commit()
    def delete_pages(user):
        with closing(sqlite3.connect(owner_db,timeout=10)) as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM page_ocr_cache WHERE pdf_hash IN (SELECT cache_hash FROM cloud_cache_owner WHERE subject=?)',(user,))
            db.execute('DELETE FROM cloud_cache_owner WHERE subject=?',(user,));db.commit()
    app=FastAPI(title='Mutalaah cloud API',docs_url=None,redoc_url=None,openapi_url=None)
    app.add_middleware(ApiGuard,settings=settings,quotas=quotas,verify=verifier or TokenVerifier(settings))
    app.add_middleware(CORSMiddleware,allow_origins=list(settings.origins),allow_methods=['GET','POST','DELETE'],allow_headers=['Authorization','Content-Type'],allow_credentials=False,max_age=600)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request,exc):
        return JSONResponse({'detail':'Invalid request parameters.'},status_code=422)

    @app.get('/api/health')
    async def health(): return {'ok':True}

    @app.get('/api/config')
    async def config():
        return {
            'aiProvider':'openai',
            'aiConfigured':bool(settings.ai_key),
            'aiModel':settings.ai_model,
            'openaiConfigured':bool(settings.ai_key),
            'openaiModel':settings.ai_model,
            'geminiConfigured':bool(settings.ai_key),
            'geminiModel':settings.ai_model,
        }

    @app.get('/api/ocr/providers/status')
    async def status():
        data=await asyncio.to_thread(ocr.status)
        info=data.get('providers',{}).get(settings.provider,{})
        # No credential paths, project IDs, local models or account-wide usage.
        return {'defaultProvider':settings.provider,'providers':{settings.provider:{'label':'Mutalaah AI · document recognition','configured':bool(info.get('configured')),'packageInstalled':bool(info.get('packageInstalled'))}}}

    @app.post('/api/ocr/page-image')
    async def page_image(request:Request,image:UploadFile=File(...),pdf_hash:str=Form(...),page_number:int=Form(...),render_scale:float=Form(3.0)):
        user=request.state.user_id
        if not re.fullmatch(r'[a-fA-F0-9]{64}',pdf_hash) or not 1<=page_number<=10000 or not math.isfinite(render_scale) or not 1.5<=render_scale<=4:
            raise HTTPException(422,'Invalid page reference.')
        try: raw=await image.read(MAX_IMAGE+1)
        finally: await image.close()
        clean,w,h=await asyncio.to_thread(checked_image,raw)
        # Include actual image digest to prevent client-supplied hash cache poisoning.
        scoped_hash=hashlib.sha256((user+':'+pdf_hash.lower()+':'+hashlib.sha256(clean).hexdigest()).encode()).hexdigest()
        try:
            async with ocr_lock:
                result=await asyncio.to_thread(ocr.map_page,pdf_hash=scoped_hash,page_number=page_number,image_bytes=clean,image_width=w,image_height=h,provider=settings.provider,language_hints=['ar','en'],render_scale=render_scale,force=False,merge_arabic_fragments=True,reuse_existing=False,before_provider=lambda:reserve_page(user,scoped_hash))
        except HTTPException: raise
        except PageOcrMonthlyLimitExceeded: raise HTTPException(429,'Monthly recognition limit reached.') from None
        except Exception:
            LOG.warning('Page recognition failed')
            raise HTTPException(503,'Page recognition is temporarily unavailable.') from None
        result=dict(result); result.pop('usage',None); result.pop('quality',None); result.pop('providerVersion',None); result['providerLabel']='Mutalaah AI · document recognition'
        return result

    async def generate(user,payload):
        if not settings.ai_key: raise HTTPException(503,'Mutalaah AI is not configured.')
        key=hashlib.sha256(json.dumps([settings.ai_model,payload],sort_keys=True,separators=(',',':')).encode()).hexdigest()
        async with ai_lock:
            cached=await asyncio.to_thread(quotas.cached_ai,user,key)
            if cached is not None:return cached
            await asyncio.to_thread(quotas.paid,'ai',user,settings)
            try:
                result=await asyncio.to_thread(ai_call,settings,payload)
                # Empty or blocked provider responses are not cached.
                if result.get('candidates',[{}])[0].get('content',{}).get('parts',[{}])[0].get('text'):
                    await asyncio.to_thread(quotas.save_ai,user,key,result)
                return result
            except Exception:
                LOG.warning('AI request failed')
                raise HTTPException(503,'Mutalaah AI is temporarily unavailable.') from None

    @app.post('/api/openai/generate')
    @app.post('/api/ai/generate')
    @app.post('/api/gemini/generate')
    async def generate_endpoint(request:Request,body:AiBody):
        payload=await asyncio.to_thread(sanitize_ai,body)
        return await generate(request.state.user_id,payload)

    @app.post('/api/ocr/reread-image')
    async def reread(request:Request,image:UploadFile=File(...)):
        try: raw=await image.read(MAX_CROP+1)
        finally: await image.close()
        clean,_,_=await asyncio.to_thread(checked_image,raw,MAX_CROP)
        result=await generate(request.state.user_id,{'contents':[{'role':'user','parts':[{'inline_data':{'mime_type':'image/png','data':base64.b64encode(clean).decode('ascii')}},{'text':'Transcribe exactly the single Arabic word in this crop, preserving visible diacritics. Return only the word.'}]}],'generationConfig':{'temperature':1,'maxOutputTokens':128,'candidateCount':1}})
        text=result.get('candidates',[{}])[0].get('content',{}).get('parts',[{}])[0].get('text','').strip()
        if not text or len(text)>150 or not re.fullmatch(r'[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\s]+',text): raise HTTPException(422,'The selected word could not be recognized.')
        return {'text':re.sub(r'\s+','',text),'provider':'Mutalaah AI'}

    @app.delete('/api/ocr/my-cache')
    async def erase_cache(request:Request):
        user=request.state.user_id
        async with ocr_lock:
            await asyncio.to_thread(delete_pages,user)
        async with ai_lock:
            await asyncio.to_thread(quotas.delete_ai,user)
        return {'ok':True}

    return app
