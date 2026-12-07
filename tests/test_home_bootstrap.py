"""Smoke-test full application bootstrap with simulated storage and backend boundaries."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,json, tempfile, subprocess, os
root=Path(__file__).resolve().parents[1]
os.chdir(root)
_tmp=tempfile.TemporaryDirectory()
bundle=Path(_tmp.name)/"test-bundle.js"
# Optional test dependency: npm install --no-save typescript (not required for production).
subprocess.run(["node", "tests/home_bootstrap_bundle.cjs",str(bundle)],check=True)
w=Path('web');html=(w/'index.html').read_text();html=re.sub(r'<link\b[^>]*>','',html);html=re.sub(r'<script\b[^>]*>.*?</script>','',html,flags=re.S);html=html.replace('<head>','<head><base href="https://mutalaah.test/">');html=html.replace('</head>','<style>'+(w/'styles.css').read_text()+(w/'home-dashboard.css').read_text()+(w/'theme.css').read_text()+'</style></head>');
setup='''(()=>{window.fixtureBooks=[{id:'a',title:'Arabic Reader',pdfName:'reader.pdf',hasPdfBlob:true,lastPage:26,pageCount:80,lastOpenedAt:'2026-12-01',hasMedia:true,coverStyle:'ivory-minimal'}];const data=new Map([['captionReader.uiLang','en'],['captionReader.dictionary.v2',JSON.stringify([{id:'1',word:'كِتَابٌ',meaning:'A book',translation:'Book',targetLanguage:'English',arabicMorphology:{root:'ك ت ب'}}])]]);const local={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),key:i=>[...data.keys()][i]??null,get length(){return data.size}};Object.defineProperty(window,'localStorage',{value:local});Object.defineProperty(window,'sessionStorage',{value:local});window.fetch=async(url)=>{if(String(url).includes('catalogue.json'))return new Response(JSON.stringify({formatVersion:1,books:[]}),{status:200});return new Response('{}',{status:503})};})();'''
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.set_content(html,wait_until='domcontentloaded');p.add_script_tag(content=setup);p.add_script_tag(content='(()=>{'+bundle.read_text()+'})();');p.wait_for_timeout(500)
 print('Errors:',errors);print('Dashboard:',p.locator('#dashHeading').inner_text(),p.locator('#dashBookCount').inner_text(),p.locator('#dashWordCount').inner_text());print('Book tiles:',p.locator('.book-tile').count());assert not errors,errors;assert p.locator('#dashBookCount').inner_text()=='1';assert p.locator('#dashWordCount').inner_text()=='1'
 p.locator('.dash-nav[data-home-view="dictionary"]').click();assert p.locator('#dictionaryPanel').is_visible();p.locator('#closeDictionaryButton').click();p.locator('#dashReviewButton').click();assert p.locator('#reviewBackdrop').is_visible();p.locator('#reviewRevealButton').click();p.locator('[data-review-grade="good"]').click();assert p.locator('#dashDueCount').inner_text()=='0';assert p.locator('#reviewBackdrop').is_hidden();p.locator('#newNotebookButton').click();assert p.locator('#newNotebookBackdrop').is_visible();p.locator('#closeNewNotebookButton').click();p.locator('#homeDarkModeButton').click();assert p.locator('#themePickerBackdrop').is_visible();print('PASS full app bootstrap with in-memory storage fixtures, dashboard, dictionary, review grading, notebook and theme controls.');b.close()
_tmp.cleanup()
