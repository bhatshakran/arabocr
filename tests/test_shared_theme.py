"""Inspect computed styles in the actual reader markup, not a redrawn mockup."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,sys
root=Path(__file__).resolve().parents[1]/'web'
output=Path(sys.argv[1]) if len(sys.argv)>1 else root.parent/'theme-previews';output.mkdir(parents=True,exist_ok=True)
html=re.sub(r'<link\b[^>]*>|<script\b[^>]*>.*?</script>','',(root/'index.html').read_text(),flags=re.S|re.I)
css='\n'.join((root/f).read_text() for f in ('styles.css','home-dashboard.css','theme.css'))
html=html.replace('</head>', '<style>'+css+'</style></head>')
# An original illustrative passage, not a real uploaded document.
page_sample='<div class="pdf-page" style="background:#fff;color:#253128;width:min(690px,92vw);height:980px;padding:64px 48px;font-size:30px;line-height:2.2;direction:rtl;font-family:serif"><h2 style="margin:0 0 22px;font-size:34px;text-align:center">في طلب العلم</h2><p>يقرأ الطالب كتابه في المكتبة، ويكتب الكلمات الجديدة في دفتره. ثم يستمع إلى الدرس ويعيد ما تعلمه. العلم نور، والصبر مفتاح النجاح.</p><p>يحرص على فهم الكلمات ومعانيها، ويراجع دروسه كل يوم.</p></div>'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
 for width,height,theme in [(1360,900,'light'),(1360,900,'dark'),(390,844,'light'),(1360,900,'sepia'),(1360,900,'emerald'),(1360,900,'dim'),(1360,900,'navy')]:
  p=b.new_page(viewport={'width':width,'height':height});p.set_content(html,wait_until='domcontentloaded');p.evaluate('''([theme,sample])=>{document.documentElement.lang='en';document.documentElement.dir='ltr';document.body.dataset.theme=theme;if(['dark','dim','navy'].includes(theme))document.body.classList.add(theme+'-mode');document.querySelector('#setupScreen').classList.add('is-hidden');document.querySelector('#readerScreen').classList.remove('is-hidden');document.querySelector('#documentName').textContent='Arabic reading practice.pdf';document.querySelector('#pdfPages').innerHTML=sample;document.querySelector('#pdfStatus').classList.add('is-hidden');document.querySelector('#drawToolbar').classList.remove('is-hidden');document.querySelector('#readerScreen').classList.add('draw-docked');document.querySelector('#readerScreen').style.setProperty('--draw-dock-top','58px');document.querySelector('#readerScreen').style.setProperty('--draw-content-top','172px');document.querySelector('#drawStudioRow').classList.remove('is-hidden');document.querySelector('#drawStudioRow').hidden=false;document.querySelector('#drawToolPen').classList.add('is-active');}''',[theme,page_sample]);
  colors=p.evaluate('''()=>{const bg=s=>getComputedStyle(document.querySelector(s)).backgroundColor;const fg=s=>getComputedStyle(document.querySelector(s)).color;return {paper:bg('.reader-toolbar'),draw:bg('#drawToolbar'),dock:bg('#playbackDock'),dialog:bg('#lookupPanel'),dictionary:bg('#dictionaryPanel'),fawaid:bg('#fawaidPanel'),accent:bg('.play-button'),active:bg('#drawToolPen'),inactive:bg('#drawToolEraser'),title:fg('#documentName'),ink:fg('#lookupPanel'),button:fg('.play-button'),body:getComputedStyle(document.body).fontFamily}}''');
  assert len({colors[k] for k in ['paper','draw','dock','dialog','dictionary','fawaid']})==1,(theme,colors)
  assert colors['title']==colors['ink'],(theme,colors)
  assert colors['accent']!=colors['paper'] and colors['active']!=colors['inactive'],(theme,colors)
  assert 'Inter' in colors['body'],colors
  print(theme,width,colors)
  if theme in ['light','dark']:
   p.screenshot(path=str(output/f'reader-{theme}-{width}.png'))
   p.evaluate('''()=>{const d=document.querySelector('#lookupBackdrop');d.classList.remove('is-hidden');document.querySelector('#lookupPanel').classList.add('is-open');document.querySelector('#lookupWord').textContent='كِتَابٌ';document.querySelector('#lookupContent').classList.remove('is-hidden');document.querySelector('#lookupLoading').classList.add('is-hidden');document.querySelector('#lookupMeaning').textContent='A book; a written work.';document.querySelector('#lookupTranslation').textContent='Book';document.querySelector('#lookupLemma').textContent='كِتَاب';document.querySelector('#lookupPartOfSpeech').textContent='Noun';document.querySelector('#lookupRecognitionProvider').textContent='Prepared text';document.querySelector('#lookupRecognitionConfidence').textContent='Reviewed';document.querySelector('#lookupCorrectionInput').value='كِتَابٌ';document.querySelector('#lookupTargetLanguage').textContent='English';document.querySelector('#lookupVerbFormsSection').classList.add('is-hidden');document.querySelector('#lookupExamplesSection').classList.add('is-hidden');document.querySelector('#lookupSynonymsSection').classList.add('is-hidden');document.querySelector('#lookupContextSection').classList.add('is-hidden');document.querySelector('#lookupSource').textContent='Sample prepared vocabulary';document.querySelector('#lookupSaveButton').disabled=false;document.querySelector('#lookupArabicMorphologySection').classList.remove('is-hidden');document.querySelector('#arabicMorphologyGrid').innerHTML='<div><dt>Root</dt><dd>ك ت ب</dd></div><div><dt>Plural</dt><dd>كُتُبٌ</dd></div>'; }''');p.screenshot(path=str(output/f'lookup-{theme}-{width}.png'))
  p.close()
 b.close()
print('PASS: all six themes + mobile reader, draw toolbar, playback and study panels share palette.')
