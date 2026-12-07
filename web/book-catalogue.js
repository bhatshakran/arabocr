import { MAX_PACK_BYTES, readBookPack, validateCatalogueEntry } from "./book-pack.js";
import { listBooks, savePreparedBook, removePreparedDownload } from "./library.js";

const CATALOGUE_CACHE = "mutalaah.preparedCatalogue.v1";
const BASE = new URL("./library/", document.baseURI);
// The catalogue remains first-party and validates each pack path and SHA-256.
const assetBase = String(import.meta.env?.VITE_MUTALAAH_BOOK_ASSET_BASE_URL || "").trim();
const PACK_BASE = assetBase ? new URL(assetBase.replace(/\/+$/, "") + "/") : BASE;
let catalogue = null;
let catalogueTask = null;
let renderSequence = 0;
let busy = false;
const LABELS = {
  en: {title:"Mutalaah Library",subtitle:"Prepared books with selectable words, ready to study offline.",import:"Import book pack",refresh:"Refresh catalogue",personal:"My library",download:"Download & open",open:"Open book",update:"Update book",remove:"Remove download",ready:"Available offline",prepared:"Prepared text",demo:"Demo",pages:"pages",loading:"Preparing book…",verify:"Verifying and saving book…",empty:"No published books yet. Import a prepared book pack to get started.",offline:"Catalogue unavailable. Downloaded books are still available.",removed:"Download removed. Reading progress and corrections were kept.",confirm:"Remove the downloaded PDF and word maps? You can download them again later.",error:"Could not open the prepared book.",size:"MB"},
  ar: {title:"مكتبة مطالعة",subtitle:"كتب مجهّزة مسبقًا، مع إمكانية اختيار الكلمات والدراسة دون اتصال.",import:"استيراد حزمة كتاب",refresh:"تحديث المكتبة",personal:"مكتبتي",download:"تنزيل وفتح",open:"فتح الكتاب",update:"تحديث الكتاب",remove:"إزالة التنزيل",ready:"متاح دون اتصال",prepared:"نص مجهّز",demo:"تجريبي",pages:"صفحة",loading:"جارٍ تجهيز الكتاب…",verify:"جارٍ التحقق من الكتاب وحفظه…",empty:"لا توجد كتب منشورة بعد. يمكنك استيراد حزمة كتاب مجهّزة.",offline:"المكتبة غير متاحة الآن. الكتب المنزّلة لا تزال متاحة.",removed:"تمت إزالة التنزيل مع الاحتفاظ بالتقدم والتصحيحات.",confirm:"إزالة الملف وخرائط الكلمات؟ يمكنك تنزيلهما مجددًا.",error:"تعذر فتح الكتاب المجهّز.",size:"م.ب"},
  ur: {title:"مطالعہ کی لائبریری",subtitle:"پہلے سے تیار شدہ کتابیں، الفاظ منتخب کریں اور آف لائن پڑھیں۔",import:"کتاب پیک درآمد کریں",refresh:"فہرست تازہ کریں",personal:"میری لائبریری",download:"ڈاؤن لوڈ اور کھولیں",open:"کتاب کھولیں",update:"کتاب اپ ڈیٹ کریں",remove:"ڈاؤن لوڈ ہٹائیں",ready:"آف لائن دستیاب",prepared:"تیار شدہ متن",demo:"نمونہ",pages:"صفحات",loading:"کتاب تیار ہو رہی ہے…",verify:"کتاب کی تصدیق اور محفوظ کیا جا رہا ہے…",empty:"ابھی کوئی کتاب شائع نہیں ہوئی۔ تیار کتاب پیک درآمد کریں۔",offline:"فہرست دستیاب نہیں۔ ڈاؤن لوڈ شدہ کتابیں دستیاب ہیں۔",removed:"ڈاؤن لوڈ ہٹا دیا گیا، پیش رفت اور اصلاحات محفوظ ہیں۔",confirm:"پی ڈی ایف اور الفاظ کے نقشے ہٹا دیں؟ دوبارہ ڈاؤن لوڈ کر سکتے ہیں۔",error:"کتاب نہیں کھل سکی۔",size:"MB"},
};

function parseCatalogue(value) {
  if(value?.formatVersion!==1||!Array.isArray(value.books)||value.books.length>500)throw new Error("Invalid catalogue.");
  const entries=value.books.map(validateCatalogueEntry);
  if(new Set(entries.map(e=>e.bookId)).size!==entries.length||new Set(entries.map(e=>e.pdfSha256)).size!==entries.length)throw new Error("Duplicate catalogue book.");
  return entries;
}
async function loadCatalogue(force=false) {
  if(catalogueTask)return catalogueTask;
  if(catalogue&&!force)return catalogue;
  catalogueTask=(async()=>{
    try {
      const response=await fetch(new URL("catalogue.json",BASE),{cache:"no-store",signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error("Catalogue unavailable.");
      const raw=await response.text();
      if(raw.length>1024*1024)throw new Error("Catalogue too large.");
      const entries=parseCatalogue(JSON.parse(raw));
      try{localStorage.setItem(CATALOGUE_CACHE,raw);}catch{}
      return {entries,offline:false};
    } catch {
      let entries=catalogue?.entries||[];
      try{entries=parseCatalogue(JSON.parse(localStorage.getItem(CATALOGUE_CACHE)||"null"));}catch{}
      return {entries,offline:true};
    }
  })();
  try{catalogue=await catalogueTask;return catalogue;}finally{catalogueTask=null;}
}
function dataUrl(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error("Could not read cover."));r.readAsDataURL(blob);});}
async function downloadPack(entry, progress) {
  const response=await fetch(new URL(entry.pack,PACK_BASE),{credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw new Error(`Book download failed (${response.status}).`);
  if(!response.body){const blob=await response.blob();if(blob.size!==entry.bytes)throw new Error("Incomplete book download.");return blob;}
  const reader=response.body.getReader(),chunks=[];let length=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>entry.bytes||length>MAX_PACK_BYTES){await reader.cancel();throw new Error("Book download is larger than expected.");}chunks.push(value);progress(Math.min(100,Math.floor(length/entry.bytes*100)));}
  }finally{reader.releaseLock();}
  if(length!==entry.bytes)throw new Error("Incomplete book download.");
  return new Blob(chunks,{type:"application/octet-stream"});
}
function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function semverGreater(a,b){const x=a.split(".").map(Number),y=b.split(".").map(Number);for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;}

// All publisher operations stay outside the public web app; readers only fetch static packs.
export async function renderPreparedLibrary({lang="en",books,openBook,toast,refresh=false,onLibraryChanged=()=>{}}) {
  const section=document.querySelector("#preparedLibrarySection");
  if(!section)return;
  const sequence=++renderSequence;
  const L=LABELS[lang]||LABELS.en;
  const grid=section.querySelector("#preparedLibraryGrid"), status=section.querySelector("#preparedLibraryStatus");
  const importBtn=section.querySelector("#importPreparedBookButton"), input=section.querySelector("#preparedBookInput"), refreshBtn=section.querySelector("#refreshPreparedLibraryButton");
  section.classList.remove("is-hidden");
  section.querySelector("#preparedLibraryTitle").textContent=L.title;
  section.querySelector("#preparedLibrarySubtitle").textContent=L.subtitle;
  importBtn.textContent=L.import;refreshBtn.textContent=L.refresh;
  section.querySelector("#studyTransferLink").textContent=lang==="ar"?"نقل بيانات الدراسة":lang==="ur"?"مطالعے کا ڈیٹا منتقل کریں":"Transfer study data";
  importBtn.onclick=()=>input.click();
  const rerender=async(force=false)=>renderPreparedLibrary({lang:document.documentElement.lang||lang,books:await listBooks(),openBook,toast,refresh:force,onLibraryChanged});
  refreshBtn.onclick=()=>void rerender(true);
  const install=async({file,entry,button})=>{
    if(busy)return;
    busy=true;
    importBtn.disabled=true;refreshBtn.disabled=true;
    for(const btn of grid.querySelectorAll("button"))btn.disabled=true;
    status.textContent=L.loading;
    try{
      // Request durable storage on explicit download/import; browsers may decline.
      void navigator.storage?.persist?.().catch(()=>{});
      const blob=file||await downloadPack(entry,p=>{status.textContent=`${L.loading} ${p}%`;if(button)button.textContent=`${p}%`;});
      status.textContent=L.verify;
      const pack=await readBookPack(blob,entry);
      const old=(await listBooks()).find(b=>b.id===`prepared:${pack.manifest.pdfSha256}`);
      if(old?.prepared&&semverGreater(old.prepared.version,pack.manifest.version))throw new Error("A newer version of this book is already installed.");
      const id=await savePreparedBook(pack,await dataUrl(pack.coverBlob));
      await onLibraryChanged();
      await rerender();
      await openBook(id);
    }catch(error){toast(error instanceof Error?error.message:L.error,{kind:"error",duration:6500});status.textContent=error instanceof Error?error.message:L.error;}
    finally{busy=false;importBtn.disabled=false;refreshBtn.disabled=false;await rerender().catch(()=>{});}
  };
  input.onchange=()=>{const file=input.files?.[0];input.value="";if(file)void install({file});};
  const result=await loadCatalogue(refresh);
  if(sequence!==renderSequence)return;
  const installed=new Map(books.filter(b=>b.prepared).map(b=>[b.prepared.pdfSha256,b]));
  const rows=result.entries.map(entry=>({entry,book:installed.get(entry.pdfSha256)}));
  const listed=new Set(result.entries.map(e=>e.pdfSha256));
  for(const book of installed.values())if(!listed.has(book.prepared.pdfSha256)&&book.hasPdfBlob)rows.push({entry:null,book});
  grid.replaceChildren();
  status.textContent=rows.length?(result.offline?L.offline:""):result.offline?L.offline:L.empty;
  for(const {entry,book} of rows){
    const m=entry||book.prepared, downloaded=Boolean(book?.hasPdfBlob), update=downloaded&&entry&&semverGreater(entry.version,book.prepared.version);
    const card=node("article","prepared-book-card");
    const cover=node("div","prepared-book-cover");
    if(book?.coverDataUrl||entry?.cover){const img=node("img");img.alt="";img.loading="lazy";img.src=book?.coverDataUrl||new URL(entry.cover,BASE).href;img.onerror=()=>img.remove();cover.append(img);}else cover.append(node("span","prepared-book-monogram","م"));
    const body=node("div","prepared-book-body"), name=node("h3","prepared-book-name",m.title);name.dir="auto";
    const detail=node("p","prepared-book-meta",[m.author,`${m.pageCount} ${L.pages}`,m.demo?L.demo:null].filter(Boolean).join(" · "));detail.dir="auto";
    const ready=node("span",`prepared-book-state${downloaded?" is-downloaded":""}`,downloaded?L.ready:L.prepared);
    const action=node("button","prepared-book-action",downloaded?L.open:L.download);action.type="button";action.disabled=busy||(!downloaded&&!entry);
    action.onclick=()=>downloaded?void openBook(book.id):void install({entry,button:action});
    const footer=node("div","prepared-book-actions");footer.append(action);
    if(update){const btn=node("button","prepared-book-link",L.update);btn.type="button";btn.disabled=busy;btn.onclick=()=>void install({entry,button:btn});footer.append(btn);}
    if(downloaded){const btn=node("button","prepared-book-link",L.remove);btn.type="button";btn.disabled=busy;btn.onclick=async()=>{if(!window.confirm(L.confirm))return;try{await removePreparedDownload(book.id);await onLibraryChanged();toast(L.removed,{kind:"success"});await rerender();}catch(error){toast(error.message,{kind:"error"});}};footer.append(btn);}
    body.append(name,detail,ready,footer);card.append(cover,body);grid.append(card);
  }
}
