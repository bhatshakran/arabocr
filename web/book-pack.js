/* Mutalaah portable prepared book format v1. No cloud dependencies. */
export const MAX_PACK_BYTES = 256 * 1024 * 1024;
const MAX_PAGES = 2000;
const MAX_MAP = 4 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const HASH = /^[a-f0-9]{64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const pageName = page => `ocr/page-${String(page).padStart(6,"0")}.json`;
const safeName = name => /^(?:manifest\.json|book\.pdf|cover\.jpg|lesson\.srt|vocabulary\.json|ocr\/page-\d{6}\.json)$/.test(name);
const assert = (ok, message) => { if (!ok) throw new Error(message); };
export async function digestBytes(bytes) {
  assert(globalThis.crypto?.subtle, "Book verification needs HTTPS or localhost.");
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), v => v.toString(16).padStart(2, "0")).join("");
}

/* Only the documented ZIP_STORED format emitted by the local publisher is accepted.
 * Validate the central directory and local headers; never extract to a filesystem. */
export function readStoredZip(bytes) {
  assert(bytes instanceof Uint8Array && bytes.length >= 22 && bytes.length <= MAX_PACK_BYTES, "Invalid book pack size.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = p => v.getUint16(p,true), u32 = p => v.getUint32(p,true);
  let end = -1;
  for (let i=bytes.length-22; i>=Math.max(0,bytes.length-65557); i--) {
    if (u32(i)===0x06054b50 && i+22+u16(i+20)===bytes.length) { end=i; break; }
  }
  assert(end >= 0 && u16(end+4)===0 && u16(end+6)===0 && u16(end+8)===u16(end+10), "Unsupported ZIP directory.");
  const count=u16(end+10), size=u32(end+12), offset=u32(end+16);
  assert(count>0 && count<=MAX_PAGES+5 && offset+size===end, "Invalid ZIP directory bounds.");
  const files=new Map(), ranges=[];
  let p=offset;
  for (let i=0;i<count;i++) {
    assert(p+46<=end && u32(p)===0x02014b50,"Invalid ZIP entry.");
    const flags=u16(p+8), method=u16(p+10), crc=u32(p+16), compressed=u32(p+20), length=u32(p+24);
    const nameLen=u16(p+28), extra=u16(p+30), comment=u16(p+32), disk=u16(p+34), local=u32(p+42);
    assert((flags & ~0x800)===0 && method===0 && compressed===length && disk===0 && p+46+nameLen+extra+comment<=end, "Use an uncompressed .mutalaah pack from the publisher.");
    const name=decoder.decode(bytes.subarray(p+46,p+46+nameLen));
    assert(safeName(name) && !files.has(name),"Unexpected or duplicate book pack file.");
    assert(local+30<=offset && u32(local)===0x04034b50,"Invalid local ZIP header.");
    const ln=u16(local+26), le=u16(local+28), start=local+30+ln+le;
    assert(u16(local+6)===flags && u16(local+8)===method && u32(local+14)===crc && u32(local+18)===length && u32(local+22)===length && start+length<=offset && decoder.decode(bytes.subarray(local+30,local+30+ln))===name,"Inconsistent ZIP entry.");
    ranges.push([local,start+length]);
    files.set(name,bytes.subarray(start,start+length));
    p+=46+nameLen+extra+comment;
  }
  assert(p===end,"Invalid ZIP directory length.");
  ranges.sort((a,b)=>a[0]-b[0]);
  let last=0;
  for(const [start,stop] of ranges){ assert(start===last,"Overlapping or unexpected ZIP data.");last=stop; }
  assert(last===offset,"Unexpected ZIP data.");
  return files;
}

function parseJson(bytes, limit) {
  assert(bytes && bytes.length<=limit,"Missing or oversized book metadata.");
  return JSON.parse(decoder.decode(bytes));
}
function validPolygon(poly) {
  if(!Array.isArray(poly)||poly.length<3||poly.length>12||!poly.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1))return false;
  const area=Math.abs(poly.reduce((a,p,i)=>a+p.x*poly[(i+1)%poly.length].y-p.y*poly[(i+1)%poly.length].x,0))/2;
  return area>1e-12;
}
export function validatePageMap(map,page) {
  assert(map?.page===page&&Array.isArray(map.words)&&map.words.length===map.wordCount,"Invalid prepared page map.");
  const ids=new Set();
  const words=map.words.map(w=>{
    assert(typeof w.id==="string"&&w.id.length>0&&w.id.length<=128&&!ids.has(w.id)&&typeof w.text==="string"&&w.text.trim()&&w.text.length<=512&&validPolygon(w.polygon),"Invalid prepared word or polygon.");
    assert(w.confidence===null||(Number.isFinite(w.confidence)&&w.confidence>=0&&w.confidence<=1),"Invalid OCR confidence.");
    ids.add(w.id);
    return {id:w.id,text:w.text.trim(),polygon:w.polygon.map(p=>({x:p.x,y:p.y})),confidence:w.confidence};
  });
  return {page, words, wordCount:words.length, text:words.map(w=>w.text).join(" "), provider:"prepared-library",providerLabel:"Prepared library",prepared:true};
}

export function validateCatalogueEntry(entry) {
  assert(entry&&SLUG.test(entry.bookId)&&VERSION.test(entry.version)&&HASH.test(entry.pdfSha256)&&HASH.test(entry.packSha256)&&typeof entry.title==="string"&&entry.title.trim()&&entry.title.length<=200&&Number.isInteger(entry.pageCount)&&entry.pageCount>0&&entry.pageCount<=MAX_PAGES&&Number.isInteger(entry.bytes)&&entry.bytes>0&&entry.bytes<=MAX_PACK_BYTES,"Invalid catalogue entry.");
  const base=`${entry.bookId}-${entry.version}-${entry.packSha256.slice(0,12)}`;
  assert(entry.pack===`packs/${base}.mutalaah`&&entry.cover===`covers/${base}.jpg`,"Invalid catalogue asset path.");
  return {...entry,author:String(entry.author||"").slice(0,200),language:String(entry.language||"ar").slice(0,16),demo:entry.demo===true};
}

export async function readBookPack(blob, expected = null) {
  assert(blob?.size>0&&blob.size<=MAX_PACK_BYTES,"Book pack must be at most 256 MiB.");
  const bytes=new Uint8Array(await blob.arrayBuffer());
  const packSha256=await digestBytes(bytes);
  if(expected){validateCatalogueEntry(expected);assert(blob.size===expected.bytes&&packSha256===expected.packSha256,"Book download failed integrity verification.");}
  const files=readStoredZip(bytes);
  const m=parseJson(files.get("manifest.json"),512*1024);
  const isPartial=m?.partial===true;
  const ocrOk=isPartial?(Number.isInteger(m?.ocr?.processedPages)&&m.ocr.processedPages>0&&m.ocr.processedPages<=m.pageCount):(m?.ocr?.completed===true&&m.ocr.processedPages===m.pageCount);
  assert(m?.formatVersion===1&&SLUG.test(m.bookId)&&VERSION.test(m.version)&&HASH.test(m.pdfSha256)&&typeof m.title==="string"&&m.title.trim()&&m.title.length<=200&&typeof m.pdfName==="string"&&/^[^/\\\x00-\x1f]{1,255}\.pdf$/i.test(m.pdfName)&&Number.isInteger(m.pageCount)&&m.pageCount>0&&m.pageCount<=MAX_PAGES&&ocrOk&&m.ocr?.coordinateSystem==="normalized-top-left","Unsupported or incomplete prepared book manifest.");
  if(expected)assert(m.bookId===expected.bookId&&m.version===expected.version&&m.pdfSha256===expected.pdfSha256&&m.pageCount===expected.pageCount,"Catalogue and pack do not match.");
  assert(m.files&&typeof m.files==="object"&&!Array.isArray(m.files)&&Object.keys(m.files).length===files.size-1&&Object.hasOwn(m.files,"book.pdf")&&Object.hasOwn(m.files,"cover.jpg"),"Missing pack checksums.");
  for(const [name,data] of files){
    if(name==="manifest.json")continue;
    assert(Object.hasOwn(m.files,name)&&HASH.test(m.files[name])&&await digestBytes(data)===m.files[name],`Book file failed verification: ${name}`);
  }
  const pdf=files.get("book.pdf"),cover=files.get("cover.jpg");
  assert(pdf&&pdf.length>5&&new TextDecoder().decode(pdf.subarray(0,5))==="%PDF-"&&m.files["book.pdf"]===m.pdfSha256,"Invalid or mismatched PDF.");
  assert(cover&&cover.length<=1024*1024&&cover[0]===255&&cover[1]===216,"Invalid book cover.");
  const pages={};
  for(let p=1;p<=m.pageCount;p++){
    const raw=files.get(pageName(p));
    if(raw)pages[p]=validatePageMap(parseJson(raw,MAX_MAP),p);
    else if(!isPartial)throw new Error("Missing or oversized book metadata.");
  }
  assert([...files.keys()].filter(n=>n.startsWith("ocr/")).length===m.ocr.processedPages,"Unexpected page maps.");
  const vocabulary=files.has("vocabulary.json")?parseJson(files.get("vocabulary.json"),8*1024*1024):[];
  assert(Array.isArray(vocabulary)&&vocabulary.every(e=>e&&typeof e.word==="string"&&e.word.trim()&&typeof e.meaning==="string"&&e.meaning.trim()),"Invalid offline vocabulary.");
  const srt=files.get("lesson.srt");
  assert(!srt||srt.length<=5*1024*1024,"Subtitle file too large.");
  return {manifest:{formatVersion:1,bookId:m.bookId,title:m.title,author:String(m.author||"").slice(0,200),language:String(m.language||"ar").slice(0,16),version:m.version,pdfName:m.pdfName,pdfSha256:m.pdfSha256,pageCount:m.pageCount,partial:isPartial,demo:m.demo===true},packSha256,pdfBlob:new Blob([pdf],{type:"application/pdf"}),coverBlob:new Blob([cover],{type:"image/jpeg"}),srtBlob:srt?new Blob([srt],{type:"application/x-subrip"}):null,pages,vocabulary};
}

// Only apply a correction to the identical original OCR token, never a different revision's word.
export function applyPreparedCorrections(page, corrections=[]) {
  const byId=new Map(corrections.map(c=>[c.wordId,c]));
  const words=page.words.map(w=>{
    const c=byId.get(w.id);
    return c&&c.originalText===w.text?{...w,text:c.text,originalText:w.text,corrected:true}:w;
  });
  return {...page,words,text:words.map(w=>w.text).join(" ")};
}
