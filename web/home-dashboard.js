import { getDueEntries } from './review.js';
import { normalizeWord } from './vocabulary.js';
import { applyPreparedCorrections } from './book-pack.js';

const EN = {
  recentBooks:'Recent books',viewAll:'View library',workspace:'Workspace', overview:'Overview', personal:'My library', catalogue:'Book catalogue', study:'Study', dictionary:'Dictionary', notes:'Fawaid', bookmarks:'Bookmarks', revision:'Revision', roots:'Root explorer', quran:'Quran space', local:'Study library stored on this device', transfer:'Transfer study data', website:'Website', search:'Search your study space', yourWorkspace:'YOUR WORKSPACE', welcome:'Your study space.', welcomeSub:'Pick up where you left off, or make time for something new.', newNotebook:'New notebook', addPdf:'Add PDF', continue:'CONTINUE READING', startReading:'Begin with a book.', startReadingSub:'Import a PDF or open a prepared book to start studying.', openPdf:'Open a PDF', revisionToday:'REVISION', dueWords:'Words due for review', reviewSub:'Return to words from your personal dictionary.', startReview:'Start review', savedBooks:'Books on device', savedWords:'Saved words', savedNotes:'Saved Fawaid', savedBookmarks:'Bookmarks', personalSub:'Your PDFs, notebooks and attached lessons.', filterBooks:'Find a book', noMatchingBooks:'No books match your search.', emptyLibrary:'Your library is ready for you.', emptyLibrarySub:'Add a PDF or make a notebook. Your study data is saved on this device.', resume:'Resume reading', page:'Page', prepared:'Prepared book', personalBook:'Personal book', media:'Lesson attached', catalogueSub:'Download prepared books and select words without rescanning.', notesSub:'Find and revisit saved insights from all your books.', bookmarkSub:'Return to saved places in your books.', rootSub:'Explore roots already saved in your personal dictionary.', revisionSub:'Review words using your existing spaced-repetition schedule.', searchSub:'Search titles, saved vocabulary, Fawaid, bookmarks and downloaded prepared text.', searchAction:'Search', searchPlaceholder:'Search in Arabic or English…', preparedSearch:'Include downloaded prepared pages', searchHint:'Searches stay on this device and never trigger OCR.', searchEmpty:'No matching results.', searchFirst:'Enter a word, phrase or book title.', searchBusy:'Searching local study data…', searchPartial:'Some prepared pages could not be searched. Other results are shown.', results:'Results', capped:'Showing the first 100 matches. Refine the search for more.', noNotes:'No Fawaid saved yet. Save an insight while studying a book.', noBookmarks:'No bookmarks saved yet.', noRoots:'No saved roots yet. Save vocabulary with Arabic morphology to build your root collection.', open:'Open', viewWord:'View word', goToPage:'Open page', sourceMissing:'Source book is not available on this device.', allCaughtUp:'You are up to date. Save more words or return when the next review is due.', reviewReady:'Practice words that are due now.', rootWords:'Saved words', reviewTotal:'Saved vocabulary', reviewDue:'Due now', nextReview:'Scheduled for later', noSource:'No source book saved', notAvailable:'PDF needs to be reattached', unavailable:'Could not read your local library. Check storage and try again.', close:'Close', more:'More', savedStudy:'Saved study material', read:'Reading', noteType:'Fawaid', bookmarkType:'Bookmark', wordType:'Vocabulary', bookType:'Book', preparedType:'Prepared text', dictionarySub:'Browse saved words and their meanings.', unknownTitle:'Untitled', storage:'Local storage', requestPersistence:'Protect local storage', storageInfo:'Browser storage is not a backup. Export your study data regularly.', persistent:'Persistent storage granted', bestEffort:'Browser-managed storage', storageUnavailable:'Storage status unavailable', backup:'Open transfer & backup', storageUsed:'Used / estimated quota',
};
const AR = {
  recentBooks:'الكتب الأخيرة',viewAll:'عرض المكتبة',workspace:'مساحة الدراسة',overview:'نظرة عامة',personal:'مكتبتي',catalogue:'مكتبة مطالعة',study:'الدراسة',dictionary:'المعجم',notes:'الفوائد',bookmarks:'العلامات',revision:'المراجعة',roots:'الجذور',quran:'القرآن الكريم',local:'مكتبة الدراسة محفوظة على هذا الجهاز',transfer:'نقل بيانات الدراسة',website:'الموقع',search:'ابحث في دراستك',yourWorkspace:'مساحة دراستك',welcome:'مساحتك للعلم والقراءة',welcomeSub:'تابع من حيث توقفت، أو ابدأ دراسة جديدة.',newNotebook:'دفتر جديد',addPdf:'إضافة PDF',continue:'متابعة القراءة',startReading:'ابدأ بكتاب',startReadingSub:'أضف ملف PDF أو افتح كتابًا مجهّزًا للبدء.',openPdf:'فتح ملف PDF',revisionToday:'المراجعة',dueWords:'كلمات حان وقت مراجعتها',reviewSub:'راجع الكلمات المحفوظة في معجمك الشخصي.',startReview:'ابدأ المراجعة',savedBooks:'الكتب على الجهاز',savedWords:'الكلمات المحفوظة',savedNotes:'الفوائد المحفوظة',savedBookmarks:'العلامات',personalSub:'كتبك ودفاترك ودروسك المرفقة.',filterBooks:'ابحث عن كتاب',noMatchingBooks:'لا توجد كتب مطابقة.',emptyLibrary:'مكتبتك في انتظارك',emptyLibrarySub:'أضف كتابًا أو دفترًا. بياناتك محفوظة على هذا الجهاز.',resume:'متابعة القراءة',page:'صفحة',prepared:'كتاب مجهّز',personalBook:'كتاب شخصي',media:'درس مرفق',catalogueSub:'نزّل الكتب المجهّزة واختر الكلمات دون إعادة المسح.',notesSub:'تصفّح الفوائد المحفوظة من جميع كتبك.',bookmarkSub:'عُد إلى المواضع المحفوظة في كتبك.',rootSub:'استكشف الجذور المحفوظة في معجمك.',revisionSub:'راجع الكلمات حسب جدول المراجعة المتباعدة الحالي.',searchSub:'ابحث في العناوين والمعجم والفوائد والعلامات وصفحات الكتب المجهّزة المنزّلة.',searchAction:'بحث',searchPlaceholder:'ابحث بالعربية أو الإنجليزية…',preparedSearch:'تضمين الصفحات المجهّزة المنزّلة',searchHint:'البحث محلي ولا يطلب مسحًا جديدًا.',searchEmpty:'لا توجد نتائج مطابقة.',searchFirst:'أدخل كلمة أو عبارة أو عنوان كتاب.',searchBusy:'جارٍ البحث في بياناتك…',searchPartial:'تعذر البحث في بعض الصفحات المجهّزة. تظهر النتائج الأخرى.',results:'النتائج',capped:'أول 100 نتيجة. ضيّق البحث لعرض نتائج أخرى.',noNotes:'لا توجد فوائد محفوظة. احفظ فائدة أثناء الدراسة.',noBookmarks:'لا توجد علامات محفوظة.',noRoots:'لا توجد جذور محفوظة. احفظ كلمات تحتوي على معلومات صرفية.',open:'فتح',viewWord:'عرض الكلمة',goToPage:'فتح الصفحة',sourceMissing:'الكتاب الأصلي غير متاح على هذا الجهاز.',allCaughtUp:'أنهيت المراجعة الحالية. احفظ كلمات جديدة أو عُد لاحقًا.',reviewReady:'راجع الكلمات المستحقة الآن.',rootWords:'الكلمات المحفوظة',reviewTotal:'المفردات المحفوظة',reviewDue:'مستحقة الآن',nextReview:'مجدولة لاحقًا',noSource:'لا يوجد كتاب مرتبط',notAvailable:'يلزم إعادة إرفاق الملف',unavailable:'تعذرت قراءة المكتبة المحلية. تحقق من التخزين.',close:'إغلاق',more:'المزيد',savedStudy:'مواد الدراسة المحفوظة',read:'القراءة',noteType:'فائدة',bookmarkType:'علامة',wordType:'مفردات',bookType:'كتاب',preparedType:'نص مجهّز',dictionarySub:'تصفّح الكلمات المحفوظة ومعانيها.',unknownTitle:'بلا عنوان',storage:'التخزين المحلي',requestPersistence:'حماية التخزين المحلي',storageInfo:'تخزين المتصفح ليس نسخة احتياطية. صدّر بياناتك دوريًا.',persistent:'تم منح التخزين الدائم',bestEffort:'تخزين يديره المتصفح',storageUnavailable:'حالة التخزين غير متاحة',backup:'نقل البيانات والنسخ الاحتياطي',storageUsed:'المستخدم / السعة التقديرية',
};
const UR = {
  recentBooks:'حالیہ کتابیں',viewAll:'لائبریری دیکھیں',workspace:'مطالعے کی جگہ',overview:'جائزہ',personal:'میری لائبریری',catalogue:'کتابوں کی فہرست',study:'مطالعہ',dictionary:'لغت',notes:'فوائد',bookmarks:'نشانات',revision:'دہرائی',roots:'عربی مادے',quran:'قرآن کریم',local:'مطالعے کی لائبریری اسی آلے پر محفوظ ہے',transfer:'ڈیٹا منتقل کریں',website:'ویب سائٹ',search:'مطالعے میں تلاش',yourWorkspace:'مطالعے کی جگہ',welcome:'آپ کی مطالعے کی جگہ',welcomeSub:'جہاں سے چھوڑا تھا وہیں سے شروع کریں یا نیا مطالعہ کریں۔',newNotebook:'نئی نوٹ بک',addPdf:'PDF شامل کریں',continue:'مطالعہ جاری رکھیں',startReading:'کتاب سے آغاز کریں',startReadingSub:'PDF شامل کریں یا تیار شدہ کتاب کھولیں۔',openPdf:'PDF کھولیں',revisionToday:'دہرائی',dueWords:'دہرائی کے لیے الفاظ',reviewSub:'اپنی لغت میں محفوظ الفاظ دہرائیں۔',startReview:'دہرائی شروع کریں',savedBooks:'آلے پر کتابیں',savedWords:'محفوظ الفاظ',savedNotes:'محفوظ فوائد',savedBookmarks:'نشانات',personalSub:'آپ کی کتابیں، نوٹ بکس اور اسباق۔',filterBooks:'کتاب تلاش کریں',noMatchingBooks:'کوئی کتاب نہیں ملی۔',emptyLibrary:'آپ کی لائبریری تیار ہے',emptyLibrarySub:'PDF یا نوٹ بک شامل کریں۔ ڈیٹا اسی آلے پر محفوظ ہے۔',resume:'مطالعہ جاری رکھیں',page:'صفحہ',prepared:'تیار شدہ کتاب',personalBook:'ذاتی کتاب',media:'سبق منسلک',catalogueSub:'تیار شدہ کتابیں ڈاؤن لوڈ کریں، دوبارہ اسکین کی ضرورت نہیں۔',notesSub:'تمام کتابوں کے محفوظ فوائد دیکھیں۔',bookmarkSub:'محفوظ مقامات پر واپس جائیں۔',rootSub:'اپنی لغت میں محفوظ عربی مادے دیکھیں۔',revisionSub:'موجودہ وقفہ وار دہرائی کے مطابق الفاظ دہرائیں۔',searchSub:'کتابوں، لغت، فوائد، نشانات اور تیار شدہ صفحات میں تلاش کریں۔',searchAction:'تلاش',searchPlaceholder:'عربی یا انگریزی میں تلاش…',preparedSearch:'ڈاؤن لوڈ شدہ تیار صفحات شامل کریں',searchHint:'تلاش اسی آلے پر ہوتی ہے اور نیا اسکین نہیں کرتی۔',searchEmpty:'کوئی نتیجہ نہیں ملا۔',searchFirst:'لفظ، عبارت یا کتاب کا عنوان لکھیں۔',searchBusy:'تلاش جاری ہے…',searchPartial:'کچھ تیار شدہ صفحات میں تلاش نہیں ہو سکی۔ باقی نتائج موجود ہیں۔',results:'نتائج',capped:'پہلے 100 نتائج۔ مزید کے لیے تلاش محدود کریں۔',noNotes:'ابھی کوئی فائدہ محفوظ نہیں۔',noBookmarks:'ابھی کوئی نشان محفوظ نہیں۔',noRoots:'ابھی کوئی مادہ محفوظ نہیں۔ صرفی معلومات والے الفاظ محفوظ کریں۔',open:'کھولیں',viewWord:'لفظ دیکھیں',goToPage:'صفحہ کھولیں',sourceMissing:'اصل کتاب اس آلے پر موجود نہیں۔',allCaughtUp:'دہرائی مکمل ہے۔ مزید الفاظ محفوظ کریں یا بعد میں واپس آئیں۔',reviewReady:'اب واجب الادا الفاظ کی مشق کریں۔',rootWords:'محفوظ الفاظ',reviewTotal:'محفوظ الفاظ',reviewDue:'اب واجب الادا',nextReview:'بعد کے لیے مقرر',noSource:'منسلک کتاب نہیں',notAvailable:'PDF دوبارہ منسلک کریں',unavailable:'مقامی لائبریری دستیاب نہیں۔ اسٹوریج چیک کریں۔',close:'بند کریں',more:'مزید',savedStudy:'محفوظ مطالعہ',read:'مطالعہ',noteType:'فائدہ',bookmarkType:'نشان',wordType:'لفظ',bookType:'کتاب',preparedType:'تیار متن',dictionarySub:'محفوظ الفاظ اور معانی دیکھیں۔',unknownTitle:'بلا عنوان',storage:'مقامی اسٹوریج',requestPersistence:'مقامی اسٹوریج محفوظ کریں',storageInfo:'براؤزر اسٹوریج بیک اپ نہیں۔ باقاعدگی سے ڈیٹا ایکسپورٹ کریں۔',persistent:'مستقل اسٹوریج منظور',bestEffort:'براؤزر کے زیر انتظام اسٹوریج',storageUnavailable:'اسٹوریج کی حالت دستیاب نہیں',backup:'ڈیٹا منتقلی اور بیک اپ',storageUsed:'استعمال شدہ / تخمینی گنجائش',
};
const LANG = {en:EN,ar:AR,ur:UR};
const MAX_RESULTS=100;
export function normalizeStudyText(value) {
  return normalizeWord(String(value??'').replace(/\u0640/gu,'').replace(/\s+/gu,' '));
}
const matches=(values,q)=>values.some(v=>normalizeStudyText(v).includes(q));
export function dashboardSummary(books, study, now=Date.now()) {
  const available=books.filter(b=>b.hasPdfBlob);
  return {bookCount:available.length,wordCount:study.dictionary.length,noteCount:study.fawaid.length,bookmarkCount:study.bookmarks.length,dueCount:getDueEntries(study.dictionary,now).length,recent:[...available].sort((a,b)=>String(b.lastOpenedAt||'').localeCompare(String(a.lastOpenedAt||'')))[0]||null};
}
export function savedRootGroups(entries) {
  const groups=new Map();
  for(const entry of entries){
    const raw=String(entry.arabicMorphology?.root||entry.root||'');
    const root=normalizeStudyText(raw).replace(/[^\p{L}]/gu,'');
    if(!/^[\p{Script=Arabic}]{2,5}$/u.test(root))continue;
    if(!groups.has(root))groups.set(root,[]);
    groups.get(root).push(entry);
  }
  return [...groups].map(([root,words])=>({root,words})).sort((a,b)=>b.words.length-a.words.length||a.root.localeCompare(b.root,'ar'));
}
function sourceBook(books,item){
  const exact=books.find(b=>b.id===item.bookId&&b.hasPdfBlob);
  if(exact)return exact;
  const name=item.documentName;
  if(!name)return null;
  const candidates=books.filter(b=>b.hasPdfBlob&&(b.pdfName===name||b.title===name));
  // Do not jump to an arbitrary edition if there are duplicate filenames.
  return candidates.length===1?candidates[0]:null;
}
export function searchSavedStudy(books,study,query) {
  const q=normalizeStudyText(query); if(!q)return [];
  const results=[];
  for(const b of books)if(matches([b.title,b.pdfName,b.mediaName,b.srtName],q))results.push({kind:'book',title:b.title||b.pdfName,detail:b.mediaName||'',book:b,page:b.lastPage});
  for(const e of study.dictionary)if(matches([e.word,e.vocalizedForm,e.lemma,e.meaning,e.translation,e.context,e.arabicMorphology?.root],q))results.push({kind:'word',title:e.vocalizedForm||e.word,detail:e.translation||e.meaning,entry:e,documentName:e.documentName,page:e.pageNumber});
  for(const n of study.fawaid)if(matches([n.title,n.personalNote,n.extractedText,n.meaning,n.translation,n.documentName],q))results.push(noteResult(books,n));
  for(const b of study.bookmarks)if(matches([b.title,b.documentName],q))results.push(bookmarkResult(books,b));
  return results;
}
function noteResult(books,n){return {kind:'note',title:n.title,detail:[n.extractedText,n.meaning,n.translation,n.personalNote].filter(Boolean).join('\n'),book:sourceBook(books,n),documentName:n.documentName,page:n.pageNumber};}
function bookmarkResult(books,b){return {kind:'bookmark',title:b.title,detail:'',book:sourceBook(books,b),documentName:b.documentName,page:b.page,mediaTime:b.mediaTime};}
export function searchPreparedPages(book,pack,query,limit=MAX_RESULTS){
  const q=normalizeStudyText(query);if(!q||!pack||limit<=0)return [];
  const results=[]; const corrections=new Map();
  for(const c of pack.corrections||[]){const page=Number(c.page);if(!corrections.has(page))corrections.set(page,[]);corrections.get(page).push(c);}
  for(const [page,raw] of Object.entries(pack.pages||{})){
    if(!raw?.words?.length)continue;
    const corrected=applyPreparedCorrections(raw,corrections.get(Number(page))||[]);
    const text=corrected.text||'';
    if(!normalizeStudyText(text).includes(q))continue;
    // Show nearby original tokens; never fabricate a quote from normalized text.
    const words=corrected.words.map(w=>w.text);let hit=words.findIndex(w=>normalizeStudyText(w).includes(q));
    if(hit<0){const prefix=q.split(' ')[0];hit=words.findIndex(w=>normalizeStudyText(w).includes(prefix));}
    const i=Math.max(0,hit);const start=Math.max(0,i-5),end=Math.min(words.length,i+Math.max(10,q.split(' ').length+6));
    results.push({kind:'prepared',title:book.title||book.pdfName,detail:(start?'… ':'')+words.slice(start,end).join(' ')+(end<words.length?' …':''),book,page:Number(page)});
    if(results.length>=limit)break;
  }
  return results;
}
function element(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function safeCover(value){return /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(String(value||''));}

export function createHomeDashboard({getStudy,openBook,openDictionary,openWord,openReview,addPdf,getPreparedBook,toast}){
  const $=id=>document.getElementById(id), root=$('setupScreen');
  let books=[],view='overview',lang='ar',L=AR,searchSequence=0,searchValue='',includePrepared=true,searchResults=[],searchNote='',hasSearched=false;
  const number=n=>new Intl.NumberFormat(lang==='ar'?'ar':lang==='ur'?'ur':'en').format(n);
  const current=()=>getStudy();
  function translate(){root.querySelectorAll('[data-home-i18n]').forEach(el=>{const key=el.dataset.homeI18n;el.textContent=L[key]??EN[key]??key;});root.querySelectorAll('[data-home-placeholder]').forEach(el=>{el.placeholder=L[el.dataset.homePlaceholder]||'';el.setAttribute('aria-label',el.placeholder);});$('dashSearchButton').setAttribute('aria-label',L.search);$('dashMobileMenu').setAttribute('aria-label',L.more);$('appTitle').textContent=lang==='en'?'Mutalaah':lang==='ur'?'مطالعہ':'مطالعة';$('appSubtitle').textContent=L.workspace;$('uiLangSelect').value=lang;}
  function button(label,action,primary=false){const el=element('button',`dash-btn ${primary?'dash-primary':'dash-secondary'}`,label);el.type='button';el.addEventListener('click',action);return el;}
  function updateSummary(){
    const s=dashboardSummary(books,current());
    for(const [id,value] of [['dashBookCount',s.bookCount],['dashWordCount',s.wordCount],['dashNoteCount',s.noteCount],['dashBookmarkCount',s.bookmarkCount],['dashDueCount',s.dueCount]])$(id).textContent=number(value);
    $('dashReviewButton').disabled=!s.dueCount;
    const box=$('dashResumeContent');box.replaceChildren();$('dashResumeType').textContent=s.recent?(s.recent.prepared?L.prepared:L.personalBook):'';
    const cover=element('div','dash-resume-cover','م'),info=element('div','dash-resume-info');
    const b=s.recent;
    if(b){
      if(safeCover(b.coverDataUrl)){const img=element('img');img.src=b.coverDataUrl;img.alt='';cover.replaceChildren(img);}
      const name=element('h3','',b.title||b.pdfName||L.unknownTitle);name.dir='auto';
      const page=Number(b.lastPage||1),count=Number(b.pageCount||0);const desc=element('p','',[`${L.page} ${number(page)}${count?` / ${number(count)}`:''}`,b.hasMedia?L.media:null].filter(Boolean).join(' · '));
      info.append(name,desc);
      if(count>0){const bar=element('div','dash-progress'),fill=element('span');const ratio=Math.min(100,Math.max(0,Math.round(page/count*100)));fill.style.width=`${ratio}%`;bar.setAttribute('role','progressbar');bar.setAttribute('aria-label',L.page);bar.setAttribute('aria-valuenow',String(ratio));bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.append(fill);info.append(bar);}
      info.append(button(L.resume,()=>void openBook(b.id),true));
    }else{info.append(element('h3','',L.startReading),element('p','',L.startReadingSub),button(L.openPdf,addPdf,true));}
    box.append(cover,info);
  }
  function filterBooks(){const q=normalizeStudyText($('dashBookFilter').value);const tiles=[...$('libraryList').querySelectorAll('.book-tile')];let shown=0;for(const tile of tiles){const b=books.find(b=>b.id===tile.dataset.bookId);const ok=q?matches([b?.title,b?.pdfName,b?.mediaName,tile.textContent],q):view!=='overview'||shown<6;tile.hidden=!ok;if(ok)shown++;}$('dashNoMatchingBooks').hidden=!tiles.length||shown>0||!q;}
  function resultBox(results,empty){
    const box=element('div','dash-study-box');if(!results.length){box.append(element('p','',empty));return box;}
    for(const r of results.slice(0,MAX_RESULTS)){
      const row=element('article','dash-result'),body=element('div','dash-result-body');
      const title=element('h3','',r.title||L.unknownTitle);title.dir='auto';body.append(title);
      if(r.detail){const detail=element('p','',r.detail);detail.dir='auto';body.append(detail);}
      const kind={book:L.bookType,word:L.wordType,note:L.noteType,bookmark:L.bookmarkType,prepared:L.preparedType}[r.kind];
      const meta=element('small','dash-result-meta',[kind,r.documentName||'',r.page?`${L.page} ${number(r.page)}`:''].filter(Boolean).join(' · '));meta.dir='auto';body.append(meta);row.append(body);
      if(r.entry)row.append(button(L.viewWord,()=>openWord(r.entry)));
      else if(r.book?.hasPdfBlob)row.append(button(r.kind==='book'?L.open:L.goToPage,()=>void openBook(r.book.id,r.kind==='book'?{}:{pageNumber:r.page,mediaTime:r.mediaTime})));
      else row.append(element('small','dash-result-meta',r.kind==='book'?L.notAvailable:L.sourceMissing));
      box.append(row);
    }
    if(results.length>MAX_RESULTS)box.append(element('p','',L.capped));return box;
  }
  async function performSearch(resultsNode,statusNode){
    const seq=++searchSequence;const q=searchValue.trim();hasSearched=Boolean(normalizeStudyText(q));searchNote='';
    if(!hasSearched){searchResults=[];statusNode.textContent='';resultsNode.replaceChildren(resultBox([],L.searchFirst));return;}
    const found=searchSavedStudy(books,current(),q);let partial=false;
    statusNode.textContent=L.searchBusy;resultsNode.replaceChildren(resultBox(found,L.searchEmpty));
    if(includePrepared&&found.length<=MAX_RESULTS){
      for(const b of books.filter(b=>b.prepared&&b.hasPdfBlob)){
        if(seq!==searchSequence)return;
        try{const pack=await getPreparedBook(b.id);if(!pack)partial=true;else found.push(...searchPreparedPages(b,pack,q,MAX_RESULTS+1-found.length));}catch{partial=true;}
        if(found.length>MAX_RESULTS)break;
        // Yield between books so navigation remains responsive.
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    if(seq!==searchSequence)return;searchResults=found;searchNote=partial?L.searchPartial:'';
    statusNode.textContent=`${L.results}: ${number(Math.min(found.length,MAX_RESULTS))}${found.length>MAX_RESULTS?'+':''}${searchNote?' · '+searchNote:''}`;resultsNode.replaceChildren(resultBox(found,L.searchEmpty));
  }
  function renderStudy(){
    const area=$('dashStudyContent');area.replaceChildren();const s=current();
    if(view==='notes'||view==='bookmarks'){
      area.append(view==='notes'?resultBox(s.fawaid.map(n=>noteResult(books,n)),L.noNotes):resultBox(s.bookmarks.map(b=>bookmarkResult(books,b)),L.noBookmarks));
    }else if(view==='roots'){
      const groups=savedRootGroups(s.dictionary);if(!groups.length){area.append(resultBox([],L.noRoots));return;}
      for(const g of groups){const box=element('div','dash-study-box');const h=element('h3','',Array.from(g.root).join(' '));h.dir='rtl';box.append(h,element('p','',`${number(g.words.length)} ${L.rootWords}`));const grid=element('div','dash-root-group');for(const w of g.words){const item=element('button','dash-root-word');item.type='button';const word=element('strong','',w.vocalizedForm||w.word);word.dir='auto';const meaning=element('small','',w.translation||w.meaning||'');meaning.dir='auto';item.append(word,meaning);item.onclick=()=>openWord(w);grid.append(item);}box.append(grid);area.append(box);}
    }else if(view==='revision'){
      const due=getDueEntries(s.dictionary).length,box=element('div','dash-study-box');box.append(element('h3','',`${number(due)} · ${L.reviewDue}`),element('p','',`${L.reviewTotal}: ${number(s.dictionary.length)} · ${L.nextReview}: ${number(s.dictionary.length-due)}`),element('p','',due?L.reviewReady:L.allCaughtUp));const btn=button(L.startReview,openReview,true);btn.disabled=!due;btn.style.marginTop='15px';box.append(btn);area.append(box);
    }else if(view==='search'){
      const form=element('form','dash-search-form'),input=element('input');input.type='search';input.value=searchValue;input.placeholder=L.searchPlaceholder;input.setAttribute('aria-label',L.search);input.id='dashGlobalQuery';
      const submit=element('button','dash-btn dash-primary',L.searchAction);submit.type='submit';
      const label=element('label'),check=element('input');check.type='checkbox';check.checked=includePrepared;label.append(check,element('span','',L.preparedSearch));form.append(input,submit,label);
      const status=element('p','dash-result-meta',hasSearched?`${L.results}: ${number(Math.min(searchResults.length,MAX_RESULTS))}${searchNote?' · '+searchNote:''}`:L.searchHint);status.setAttribute('role','status');status.setAttribute('aria-live','polite');const results=element('div');results.append(resultBox(searchResults,hasSearched?L.searchEmpty:L.searchFirst));
      form.onsubmit=e=>{e.preventDefault();searchValue=input.value;includePrepared=check.checked;void performSearch(results,status);};
      area.append(form,status,results);requestAnimationFrame(()=>input.focus());
    }else if(view==='storage'){
      const box=element('div','dash-study-box');const status=element('p','',L.storageUnavailable);status.setAttribute('role','status');box.append(element('h3','',L.storage),element('p','',L.storageInfo),status);const backup=element('a','dash-btn dash-secondary',L.backup);backup.href='./study-transfer.html';backup.target='_blank';backup.rel='noopener';const persist=button(L.requestPersistence,async()=>{try{await navigator.storage.persist();await storageStatus();}catch{status.textContent=L.storageUnavailable;}});persist.disabled=!navigator.storage?.persist;const actions=element('div','dash-actions');actions.style.marginTop='15px';actions.append(persist,backup);box.append(actions);area.append(box);
      async function storageStatus(){try{const [p,e]=await Promise.all([navigator.storage?.persisted?.(),navigator.storage?.estimate?.()]);const mb=n=>`${number(Math.round(n/1048576))} MB`;status.textContent=[p?L.persistent:L.bestEffort,e?.usage!=null&&e?.quota?`${L.storageUsed}: ${mb(e.usage)} / ${mb(e.quota)}`:''].filter(Boolean).join(' · ');}catch{status.textContent=L.storageUnavailable;}}void storageStatus();
    }
  }
  function renderView({scroll=false}={}){
    const overview=view==='overview',personal=overview||view==='personal',catalogue=overview||view==='catalogue';
    $('personalLibraryTitle').textContent=overview?L.recentBooks:L.personal;$('dashViewAllBooks').hidden=!overview;$('dashOverview').hidden=!overview;$('dashPersonal').hidden=!personal;$('dashCatalogue').hidden=!catalogue;$('dashStudyPanel').hidden=overview||view==='personal'||view==='catalogue';
    const labels={overview:[L.welcome,L.welcomeSub],personal:[L.personal,L.personalSub],catalogue:[L.catalogue,L.catalogueSub],notes:[L.notes,L.notesSub],bookmarks:[L.bookmarks,L.bookmarkSub],roots:[L.roots,L.rootSub],revision:[L.revision,L.revisionSub],search:[L.searchAction,L.searchSub],storage:[L.storage,L.storageInfo]};
    const [heading,sub]=labels[view]||labels.overview;$('dashHeading').textContent=heading;$('dashSubheading').textContent=sub;$('dashCurrentView').textContent=view==='search'?L.searchAction:L[view]||L.overview;
    root.querySelectorAll('.dash-nav[data-home-view]').forEach(btn=>{if(btn.dataset.homeView===view)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');});
    if(!$('dashStudyPanel').hidden)renderStudy();if(personal)filterBooks();if(scroll)root.scrollTo({top:0,behavior:'auto'});
  }
  function toggleMobileTools(force){const menu=$('dashMobileMenu');const expanded=force??menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(expanded));$('dashMobileTools').classList.toggle('dash-tools-open',expanded);}
  $('dashMobileMenu').onclick=()=>toggleMobileTools();
  function selectView(next){toggleMobileTools(false);if(next==='personal'&&view!=='personal')$('dashBookFilter').value='';if(next==='dictionary'){openDictionary();return;}searchSequence++;view=next;renderView({scroll:true});}
  root.addEventListener('click',e=>{const b=e.target.closest('[data-home-view]');if(b)selectView(b.dataset.homeView);});
  $('dashSearchButton').onclick=()=>selectView('search');$('dashReviewButton').onclick=openReview;$('dashBookFilter').oninput=filterBooks;
  window.addEventListener('keydown',e=>{if(root.classList.contains('is-hidden'))return;if(e.key==='Escape'&&$('dashMobileMenu').getAttribute('aria-expanded')==='true'){toggleMobileTools(false);$('dashMobileMenu').focus();return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!root.querySelector('.modal-backdrop:not(.is-hidden)')&&!document.querySelector('.modal-backdrop:not(.is-hidden)')){e.preventDefault();selectView('search');}});
  window.addEventListener('mutalaah:dictionary-change',()=>{updateSummary();if(['revision','roots'].includes(view))renderStudy();});
  window.addEventListener('mutalaah:study-change',()=>{updateSummary();if(['notes','bookmarks'].includes(view))renderStudy();});
  return {
    update(nextBooks,nextLang){searchSequence++;books=nextBooks;lang=LANG[nextLang]?nextLang:'en';L=LANG[lang];translate();updateSummary();renderView();},
    refresh(){updateSummary();},
    showError(){toast(L.unavailable,{kind:'error'});},
  };
}
