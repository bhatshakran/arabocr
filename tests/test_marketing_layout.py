from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess, os, urllib.request, time, re
root=Path(__file__).resolve().parents[1]
preview=root/'site-previews';preview.mkdir(exist_ok=True)
site=root/'site'
server=subprocess.Popen(['node','scripts/preview-site.mjs','site'],cwd=root,env={**os.environ,'PORT':'4289'},stdout=subprocess.PIPE,stderr=subprocess.PIPE)
try:
 for _ in range(20):
  try:
   with urllib.request.urlopen('http://127.0.0.1:4289/') as r: assert r.status==200
   break
  except: time.sleep(.1)
 for path in ['/','/downloads/','/privacy/','/downloads/releases.json','/assets/site.css','/assets/site.js']:
  with urllib.request.urlopen('http://127.0.0.1:4289'+path) as r: assert r.status==200
 print('All marketing routes served by preview server.')
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
  css=(site/'assets/site.css').read_text();js=(site/'assets/site.js').read_text()
  def open_page(page,filename):
   html=(site/filename).read_text();html=re.sub(r'<link\b[^>]*>','',html);html=re.sub(r'<script\b[^>]*>.*?</script>','',html,flags=re.S)
   page.set_content(html.replace('</head>','<style>'+css+'</style></head>'),wait_until='domcontentloaded');page.add_script_tag(content=js)
  for w,h in [(1440,1000),(390,844),(768,1024)]:
   page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
   open_page(page,'index.html')
   assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(w,'horizontal overflow')
   if w==1440: page.screenshot(path=str(preview/'homepage.png'),full_page=True)
   if w==390:
    page.screenshot(path=str(preview/'mobile.png'),full_page=True)
    page.locator('.mobile-toggle').click(); assert page.locator('#main-nav').is_visible();page.keyboard.press('Escape');assert not page.locator('#main-nav').is_visible()
   page.locator('[data-word="book"]').click();assert page.locator('#demo-meaning').text_content()=='A book'
   page.locator('#save-demo').click();assert page.locator('#save-demo').is_disabled();assert 'preview only' in page.locator('#demo-status').text_content()
   page.locator('.demo-play').click();page.wait_for_timeout(1100);assert page.locator('.track-time').text_content()=='02:15';page.locator('.demo-play').click();assert page.locator('.demo-play').get_attribute('aria-pressed')=='false'
   open_page(page,'downloads/index.html');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(w,'downloads overflow');assert page.locator('.release-button:disabled').count()==4
   if w==1440:page.screenshot(path=str(preview/'downloads.png'),full_page=True)
   open_page(page,'privacy/index.html');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(w,'privacy overflow')
   page.close();print(f'{w}x{h}: all layouts fit; word preview, save, timing and release states passed.')
  browser.close()
finally: server.terminate(); server.wait(timeout=3)
