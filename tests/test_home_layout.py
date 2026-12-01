"""Isolated Chromium test of the actual dashboard module + markup + CSS.
No network navigation, API credentials, IndexedDB or PDF engine needed. Fixture data is not user data.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, re, base64, zipfile, sys
ROOT=Path(__file__).resolve().parents[1]
WEB=ROOT/'web'
OUT=Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'dashboard-previews'
OUT.mkdir(parents=True,exist_ok=True)
# Module declarations are wrapped in separate scopes, preserving the real implementations.
def wrap(file,names,imports=''):
    text=(WEB/file).read_text()
    text=re.sub(r'^import\s+[^;]+;\s*','',text,flags=re.M)
    text=re.sub(r'\bexport\s+(?=(?:async\s+)?(?:function|const|class|let)\b)','',text)
    return f'(()=>{{{imports}\n{text}\nreturn {{{names}}};}})()'
js='const review='+wrap('review.js','getDueEntries')+';\n'
js+='const vocab='+wrap('vocabulary.js','normalizeWord')+';\n'
js+='const packs='+wrap('book-pack.js','applyPreparedCorrections')+';\n'
js+='const home='+wrap('home-dashboard.js','createHomeDashboard','const {getDueEntries}=review;const {normalizeWord}=vocab;const {applyPreparedCorrections}=packs;')+';\n'
# Use actual demo cover and OCR maps, plus explicitly simulated personal study history.
cat=json.loads((WEB/'public/library/catalogue.json').read_text())['books'][0]
cover='data:image/jpeg;base64,'+base64.b64encode((WEB/'public/library'/cat['cover']).read_bytes()).decode()
with zipfile.ZipFile(WEB/'public/library'/cat['pack']) as pack:
    pages={str(json.loads(pack.read(p))['page']):json.loads(pack.read(p)) for p in pack.namelist() if p.startswith('ocr/')}
book={'id':'demo','title':'Arabic vocabulary · Practice sample','pdfName':'demo.pdf','hasPdfBlob':True,'lastPage':2,'pageCount':2,'lastOpenedAt':'2026-11-30','prepared':{},'coverDataUrl':cover}
fixtures=[{'id':'a','title':'Arabic Reading Notes','pdfName':'reader.pdf','hasPdfBlob':True,'lastPage':26,'pageCount':80,'lastOpenedAt':'2026-12-01','hasMedia':True}, {'id':'b','title':'Foundations of Arabic Grammar','pdfName':'grammar.pdf','hasPdfBlob':True,'lastPage':14,'pageCount':120,'lastOpenedAt':'2026-11-27'}, {'id':'c','title':'Personal Study Notebook','pdfName':'notebook.pdf','hasPdfBlob':True,'lastPage':3,'pageCount':10,'lastOpenedAt':'2026-11-26'},book]
study={'dictionary':[{'id':'1','word':'كِتَابٌ','translation':'Book','arabicMorphology':{'root':'ك ت ب'}},{'id':'2','word':'كَتَبَ','meaning':'He wrote','arabicMorphology':{'root':'ك ت ب'}},{'id':'3','word':'دَرَسَ','meaning':'He studied','arabicMorphology':{'root':'د ر س'},'review':{'dueAt':9999999999999}}], 'fawaid':[{'title':'Seeking knowledge','personalNote':'طَلَبُ الْعِلْمِ','documentName':'reader.pdf','pageNumber':26}], 'bookmarks':[{'title':'Lesson 2','documentName':'reader.pdf','page':14,'mediaTime':42}]}
css=(WEB/'styles.css').read_text()+'\n'+(WEB/'home-dashboard.css').read_text()+'\n'+(WEB/'theme.css').read_text()
html=(WEB/'index.html').read_text();html=re.sub(r'<link\b[^>]*>','',html);html=re.sub(r'<script\b[^>]*>.*?</script>','',html,flags=re.S)
html=html.replace('</head>','<style>'+css+'</style></head>')
# Old app shell stays intact. Personal card DOM mirrors the real renderLibrary structure.
fixture_js='''
window.dashboardCalls=[];
window.fixtureStudy=STUDY;
window.fixtureBooks=BOOKS;
window.fixturePack={pages:PAGES,corrections:[]};
const $=id=>document.getElementById(id);
window.dashboard=home.createHomeDashboard({getStudy:()=>fixtureStudy,openBook:(id,options)=>dashboardCalls.push({action:'open',id,options}),openDictionary:()=>dashboardCalls.push({action:'dictionary'}),openWord:entry=>dashboardCalls.push({action:'word',word:entry.word}),openReview:()=>dashboardCalls.push({action:'review'}),addPdf:()=>dashboardCalls.push({action:'import'}),getPreparedBook:async()=>fixturePack,toast:()=>{}});
window.seed=(language,empty=false)=>{
 document.documentElement.lang=language;document.documentElement.dir=language==='en'?'ltr':'rtl';
 $('appTitle').textContent=language==='en'?'Mutalaah':'مطالعة';$('appSubtitle').textContent=language==='en'?'Study workspace':'مساحة الدراسة';
 const rows=empty?[]:fixtureBooks;
 $('libraryList').replaceChildren();$('libraryList').classList.toggle('is-hidden',empty);$('libraryEmpty').classList.toggle('is-hidden',!empty);
 for(const [i,b] of rows.entries()){
   const el=document.createElement('article');el.className='book-tile';el.dataset.bookId=b.id;
   const cover=document.createElement('div');cover.className='book-cover';
   if(b.coverDataUrl){const img=document.createElement('img');img.src=b.coverDataUrl;cover.append(img);}else{
     cover.style.background=['#304d40','#a28b63','#3c5369'][i%3];
     const interior=document.createElement('div');interior.style.cssText='position:absolute;inset:12px;border:1px solid #d9c7a1;color:#faf3e2;display:grid;place-items:center;padding:12px;text-align:center;font:600 16px Georgia,serif';interior.textContent=b.title;cover.append(interior);
   }
   const body=document.createElement('div');body.className='book-tile-body';const t=document.createElement('strong');t.className='book-tile-title';t.textContent=b.title;
   const m=document.createElement('div');m.className='book-tile-meta';m.textContent=`p. ${b.lastPage} / ${b.pageCount}`;body.append(t,m);el.append(cover,body);$('libraryList').append(el);
 }
 $('preparedLibrarySection').classList.remove('is-hidden');$('preparedLibraryGrid').innerHTML='<article class="prepared-book-card"><div class="prepared-book-cover"><img alt="" /></div><div class="prepared-book-body"><h3 class="prepared-book-name">Arabic vocabulary · Practice sample</h3><p class="prepared-book-meta">Mutalaah · 2 pages · Demo</p><span class="prepared-book-state">Prepared text</span><div class="prepared-book-actions"><button class="prepared-book-action">Download &amp; open</button></div></div></article>';
 $('preparedLibraryGrid').querySelector('img').src=COVER;
 if(empty)window.fixtureStudy={dictionary:[],fawaid:[],bookmarks:[]};
 dashboard.update(rows,language);
};
'''
for key,val in [('STUDY',study),('BOOKS',fixtures),('PAGES',pages),('COVER',cover)]:
    fixture_js=fixture_js.replace(key,json.dumps(val,ensure_ascii=False),1)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
    for w,h,lang,theme in [(1440,1000,'en','light'),(1440,1000,'ar','light'),(390,844,'en','light'),(768,1024,'ar','light'),(1440,1000,'en','dark'),(390,844,'ur','light')]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_content(html,wait_until='domcontentloaded');page.add_script_tag(content=js+'\n'+fixture_js)
        page.evaluate('(lang)=>seed(lang)',lang)
        if theme=='dark':page.evaluate("document.body.classList.add('dark-mode');document.body.dataset.theme='dark'")
        assert page.locator('#dashBookCount').inner_text() in ['4','٤'],page.locator('#dashBookCount').inner_text()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'{w} page overflow'
        assert page.evaluate('document.getElementById("setupScreen").scrollWidth <= innerWidth'),f'{w} home overflow'
        assert page.locator('#libraryEmpty').is_hidden()
        if lang=='en' and w==1440:
            page.screenshot(path=str(OUT/('desktop-dark.png' if theme=='dark' else 'desktop.png')))
        if lang=='ar' and w==1440: page.screenshot(path=str(OUT/'arabic.png'))
        if w==390 and lang=='en':page.screenshot(path=str(OUT/'mobile.png'))
        page.locator('#dashResumeContent button').click();assert page.evaluate('dashboardCalls.at(-1).id')=='a'
        page.locator('.dash-nav[data-home-view="personal"]').click();assert page.locator('#dashOverview').is_hidden();assert page.locator('#dashCatalogue').is_hidden()
        page.locator('#dashBookFilter').fill('grammar');assert page.locator('.book-tile:visible').count()==1
        page.locator('#dashBookFilter').fill('no match');assert page.locator('#dashNoMatchingBooks').is_visible();page.locator('#dashBookFilter').fill('')
        if w<=780:page.locator('#dashMobileMenu').click()
        page.locator('.dash-nav[data-home-view="notes"]').click();assert page.locator('#dashStudyContent').get_by_text('Seeking knowledge').is_visible();page.locator('#dashStudyContent button').click();assert page.evaluate('dashboardCalls.at(-1).options.pageNumber')==26
        if w<=780:page.locator('#dashMobileMenu').click()
        page.locator('.dash-nav[data-home-view="bookmarks"]').click();page.locator('#dashStudyContent button').click();assert page.evaluate('dashboardCalls.at(-1).options.mediaTime')==42
        if w<=780:page.locator('#dashMobileMenu').click()
        page.locator('.dash-nav[data-home-view="roots"]').click();assert page.locator('.dash-root-word').count()==3
        page.locator('.dash-root-word').first.click();assert page.evaluate('dashboardCalls.at(-1).action')=='word'
        if w<=780:page.locator('#dashMobileMenu').click()
        page.locator('.dash-nav[data-home-view="revision"]').click();page.locator('#dashStudyContent button').click();assert page.evaluate('dashboardCalls.at(-1).action')=='review'
        page.locator('#dashSearchButton').click();page.locator('#dashGlobalQuery').fill('كتاب');page.locator('.dash-search-form button[type="submit"]').click();page.wait_for_timeout(250);assert page.locator('#dashStudyContent').get_by_text('كِتَابٌ',exact=True).count()>=1
        if lang=='en' and w==1440 and theme=='light':page.screenshot(path=str(OUT/'search.png'))
        page.locator('.dash-nav[data-home-view="overview"]').click();page.evaluate('(lang)=>seed(lang,true)',lang);assert page.locator('#libraryEmpty').is_visible();assert page.locator('#addBookButton').is_visible();assert page.locator('#dashReviewButton').is_disabled()
        if lang=='en' and w==1440 and theme=='light':page.screenshot(path=str(OUT/'empty.png'))
        assert not errors,errors
        page.close();print(f'{w}x{h} {lang}/{theme}: layout, filters, resume, notes, bookmarks, roots, review, search and empty state PASS')
    browser.close()
