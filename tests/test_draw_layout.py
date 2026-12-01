from pathlib import Path
import re, os
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1] / 'web'
html=root.joinpath('index.html').read_text()
# No navigation or network access: only isolated local DOM/CSS and the exact dock functions.
html=re.sub(r'<script\b[^>]*>.*?</script>','',html,flags=re.S|re.I)
html=re.sub(r'<link\b[^>]*>','',html,flags=re.I)
html=html.replace('</head>','<style>'+root.joinpath('styles.css').read_text()+root.joinpath('home-dashboard.css').read_text()+root.joinpath('theme.css').read_text()+'</style></head>')
js=root.joinpath('app.js').read_text()
dock=js[js.index('function syncDrawDockLayout()'):js.index('// 2. Interact vs Scroll Mode Toggle')]
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox'])
 for width,height in [(1440,900),(390,844),(900,650)]:
  page=browser.new_page(viewport={'width':width,'height':height})
  page.set_content(html,wait_until='domcontentloaded')
  page.evaluate('''() => {
    document.querySelector('#setupScreen').classList.add('is-hidden');
    document.querySelector('#readerScreen').classList.remove('is-hidden');
    document.querySelector('#readerScreen').classList.add('draw-docked','draw-interact-locked','no-captions','no-media');
    document.querySelector('#drawToolbar').classList.remove('is-hidden');
    document.querySelector('#pdfPages').innerHTML='<div class="pdf-page" style="height:1000px;width:95%;background:white"></div>';
  }''')
  page.evaluate('''() => { const state={drawMode:true,studioOpen:false,tashkeelOpen:false}; const els=Object.fromEntries(['readerScreen','drawToolbar','captionOverlay','tashkeelRow','tashkeelBarToggle'].map(id=>[id,document.getElementById(id)])); const getUiDict=()=>({dtStudioOpen:'Studio open',dtStudioClosed:'Studio closed'}); '''+dock+'''
  document.getElementById('drawStudioToggle').addEventListener('click',()=>{state.studioOpen=!state.studioOpen;syncDrawSections();syncDrawDockLayout();});
  els.tashkeelBarToggle.addEventListener('click',()=>{state.tashkeelOpen=!state.tashkeelOpen;syncDrawSections();syncDrawDockLayout();});
  initDrawDock();syncDrawDockLayout(); }''')
  page.wait_for_timeout(100)
  def check(label, studio,tashkeel):
   page.wait_for_timeout(90)
   assert page.locator('#drawStudioRow').is_visible()==studio,(label,'studio')
   assert page.locator('#tashkeelRow').is_visible()==tashkeel,(label,'tashkeel')
   a=page.locator('#drawToolbar').bounding_box(); b=page.locator('#pdfScroll').bounding_box();
   assert b['y']>=a['y']+a['height']-1,(label,a,b)
   assert b['height']>120,(label,b)
   print(f'{width}x{height} {label}: toolbar bottom={a["y"]+a["height"]:.0f}; PDF top={b["y"]:.0f}; viewport={b["height"]:.0f}')
  check('closed',False,False)
  page.locator('#drawStudioToggle').click();check('studio',True,False)
  page.locator('#tashkeelBarToggle').click();check('both',True,True)
  page.locator('#drawStudioToggle').click();check('tashkeel',False,True)
  page.locator('#tashkeelBarToggle').click();check('closed again',False,False)
  page.close()
 browser.close()
