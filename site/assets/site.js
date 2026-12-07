(() => {
  const menu = document.querySelector('.mobile-toggle');
  const nav = document.querySelector('#main-nav');
  const closeMenu = () => { nav?.classList.remove('open'); menu?.setAttribute('aria-expanded','false'); };
  menu?.addEventListener('click', () => { const open = !nav.classList.contains('open'); nav.classList.toggle('open',open); menu.setAttribute('aria-expanded',String(open)); });
  nav?.addEventListener('click', e => { if(e.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', e=>{if(e.key==='Escape')closeMenu();});
  const words = {
    library: {word:'الْمَكْتَبَةِ',pronunciation:'al-maktabati · Noun',meaning:'The library',root:'ك ت ب',label:'PLURAL',form:'مَكْتَبَات'},
    book: {word:'كِتَابًا',pronunciation:'kitāban · Noun',meaning:'A book',root:'ك ت ب',label:'PLURAL',form:'كُتُب'},
    wrote: {word:'كَتَبَ',pronunciation:'kataba · Verb',meaning:'He wrote',root:'ك ت ب',label:'PRESENT',form:'يَكْتُبُ'}
  };
  const saved = new Set(); let selected='library';
  const save=document.querySelector('#save-demo');
  const setSave=()=>{ if(save){save.textContent=saved.has(selected)?'✓ Saved in preview':'+ Save word';save.disabled=saved.has(selected);} };
  for(const btn of document.querySelectorAll('.word-pick')) btn.addEventListener('click',()=>{
    selected=btn.dataset.word; const word=words[selected]; if(!word)return;
    document.querySelectorAll('.word-pick').forEach(b=>{b.classList.toggle('chosen',b===btn);b.setAttribute('aria-pressed',String(b===btn));});
    for(const [key,value] of Object.entries(word)) { const id=key==='label'?'demo-form-label':`demo-${key}`;document.getElementById(id).textContent=value; }
    document.querySelector('#demo-status').textContent='Prepared vocabulary · preview';setSave();
  });
  save?.addEventListener('click',()=>{saved.add(selected);setSave();document.querySelector('#demo-status').textContent='Saved for this preview only.';});
  const play=document.querySelector('.demo-play');let running=false,interval=null,seconds=134;const duration=318;
  const timeLabel=document.querySelector('.track-time');const fill=document.querySelector('.track-fill');
  const pause=()=>{running=false;clearInterval(interval);play.setAttribute('aria-pressed','false');play.setAttribute('aria-label','Play preview timing');play.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="m9 5 11 7-11 7z"/></svg>';};
  play?.addEventListener('click',()=>{if(running){pause();return;}if(seconds>=duration)seconds=0;running=true;play.setAttribute('aria-pressed','true');play.setAttribute('aria-label','Pause preview timing');play.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M9 5v14m6-14v14"/></svg>';interval=setInterval(()=>{seconds++;timeLabel.textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;fill.style.width=`${seconds/duration*100}%`;if(seconds>=duration)pause();},1000);});
  // Release links are enabled only when a maintainer supplies a real release URL.
  const cards=[...document.querySelectorAll('[data-platform]')];
  if(cards.length)fetch(new URL('./releases.json',document.baseURI),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('No releases');return r.json();}).then(manifest=>{
    if(manifest.schemaVersion!==1||!manifest.releases)return;
    for(const card of cards){const release=manifest.releases[card.dataset.platform];if(!release||release.available!==true||typeof release.url!=='string'||typeof release.version!=='string')continue;
      const url=new URL(release.url,document.baseURI);if(url.protocol!=='https:'&&!(url.origin===location.origin&&url.protocol==='http:'))continue;
      const button=document.createElement('a');button.className='button button-primary';button.href=url.href;button.textContent='Download';button.rel='noopener';card.querySelector('.release-button').replaceWith(button);card.querySelector('.release-status').textContent='Available';card.querySelector('.release-detail').textContent=`Version ${release.version}${release.size?' · '+release.size:''}`;
    }
  }).catch(()=>{});
})();
