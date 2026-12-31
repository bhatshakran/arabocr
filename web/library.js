const DB_NAME = "MutaalaLibrary";
const DB_VERSION = 4;
const PREPARED_STORE = "preparedBooks";
const CORRECTIONS_STORE = "preparedCorrections";
const PAGE_BUNDLES_STORE = "pageBundles";
const MAX_PAGE_BUNDLES = 600;
const STORE_NAME = "books";
const MAX_STORED_BLOB_BYTES = 25 * 1024 * 1024; // Avoid stuffing 1GB+ media files into IndexedDB

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("lastOpenedAt", "lastOpenedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(PREPARED_STORE)) db.createObjectStore(PREPARED_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(CORRECTIONS_STORE)) {
        const corrections = db.createObjectStore(CORRECTIONS_STORE, { keyPath: ["bookId", "page", "wordId"] });
        corrections.createIndex("bookId", "bookId");
      }
      if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) {
        const bundles = db.createObjectStore(PAGE_BUNDLES_STORE, { keyPath: "id" });
        bundles.createIndex("bookId", "bookId", { unique: false });
        bundles.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onblocked = () => reject(new Error("Close older Mutalaah tabs and retry the library upgrade."));
    request.onerror = () => reject(request.error || new Error("Could not open local library database."));
  });
}

function isQuotaError(error) {
  if (!error) return false;
  const name = String(error.name || "");
  const msg = String(error.message || "");
  return name === "QuotaExceededError"
    || name === "NS_ERROR_DOM_QUOTA_REACHED"
    || /quota|storage/i.test(msg);
}

export function makeBookId(pdfFile) {
  const name = String(pdfFile?.name || "document.pdf").trim().toLowerCase();
  const size = Number(pdfFile?.size || 0);
  return `${name}::${size}`;
}

export async function listBooks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => {
      const rows = (request.result || []).map((row) => ({
        id: row.id,
        prepared: row.prepared || null,
        title: row.title,
        pdfName: row.pdfName,
        pdfSize: row.pdfSize,
        hasPdfBlob: Boolean(row.pdfBlob),
        coverDataUrl: row.coverDataUrl || "",
        coverStyle: row.coverStyle || "",
        hasMedia: Boolean(row.mediaBlob || row.mediaHandle || row.mediaName),
        hasMediaHandle: Boolean(row.mediaHandle),
        mediaName: row.mediaName || "",
        hasSrt: Boolean(row.srtBlob || row.srtName),
        srtName: row.srtName || "",
        lastPage: Number(row.lastPage || 1),
        pageCount: Number(row.pageCount || 0),
        lastScrollRatio: Number(row.lastScrollRatio || 0),
        lastMediaTime: Number(row.lastMediaTime || 0),
        lastOpenedAt: row.lastOpenedAt || "",
        pdfHash: row.pdfHash || "",
        cloudBookId: row.cloudBookId || "",
        hasServerPdf: Boolean(row.hasServerPdf),
        pdfUrl: row.pdfUrl || "",
        cloudSynced: Boolean(row.cloudSynced),
        cloudUserId: row.cloudUserId || "",
        cloudOrigin: Boolean(row.cloudOrigin),
      }));
      rows.sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt)));
      resolve(rows);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function getBook(id) {
  if (!id) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function putRecordQuotaSafe(record) {
  const db = await openDb();
  const tryPut = (rec) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve(rec);
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed."));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted."));
    });

  try {
    return await tryPut(record);
  } catch (error) {
    if (!isQuotaError(error) || record.prepared) throw error;
    // Retry without heavy blobs so library entries and progress are still preserved.
    const slimRecord = {
      ...record,
      pdfBlob: null,
      mediaBlob: null,
      srtBlob: null,
      coverDataUrl: "",
      mediaHandle: record.mediaHandle || null,
    };
    return tryPut(slimRecord);
  }
}

export async function saveBook({ pdfFile, mediaFile = null, mediaHandle = null, srtFile = null, pageCount = 0, coverDataUrl = "", coverStyle = "" }) {
  const id = makeBookId(pdfFile);
  const existing = await getBook(id);
  const now = new Date().toISOString();

  const safePdfBlob = pdfFile && pdfFile.size <= MAX_STORED_BLOB_BYTES * 4
    ? pdfFile
    : (existing?.pdfBlob || null);
  const safeMediaBlob = mediaFile && mediaFile.size <= MAX_STORED_BLOB_BYTES
    ? mediaFile
    : null;
  const safeSrtBlob = srtFile && srtFile.size <= 5 * 1024 * 1024
    ? srtFile
    : (existing?.srtBlob || null);

  const record = {
    id,
    title: pdfFile.name.replace(/\.pdf$/i, ""),
    pdfName: pdfFile.name,
    pdfSize: pdfFile.size,
    pdfBlob: safePdfBlob,
    coverDataUrl: coverDataUrl || existing?.coverDataUrl || "",
    coverStyle: coverStyle || existing?.coverStyle || "",
    mediaName: mediaFile ? mediaFile.name : (existing?.mediaName || ""),
    mediaBlob: mediaFile ? safeMediaBlob : (existing?.mediaBlob || null),
    mediaHandle: mediaHandle || existing?.mediaHandle || null,
    srtName: srtFile ? srtFile.name : (existing?.srtName || ""),
    srtBlob: srtFile ? safeSrtBlob : (existing?.srtBlob || null),
    lastPage: existing?.lastPage || 1,
    pageCount: pageCount || existing?.pageCount || 0,
    lastScrollRatio: existing?.lastScrollRatio || 0,
    lastMediaTime: existing?.lastMediaTime || 0,
    createdAt: existing?.createdAt || now,
    lastOpenedAt: now,
  };

  return putRecordQuotaSafe(record);
}

export async function updateBookProgress(id, patch) {
  if (!id) return;
  const existing = await getBook(id);
  if (!existing) return;

  const nextPatch = { ...patch };
  if (nextPatch.mediaBlob && nextPatch.mediaBlob.size > MAX_STORED_BLOB_BYTES) {
    nextPatch.mediaBlob = null;
  }
  if (!existing.prepared && nextPatch.pdfBlob && nextPatch.pdfBlob.size > MAX_STORED_BLOB_BYTES * 4) {
    nextPatch.pdfBlob = null;
  }

  const updated = {
    ...existing,
    ...nextPatch,
    lastOpenedAt: new Date().toISOString(),
  };

  return putRecordQuotaSafe(updated);
}

export async function deleteBook(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const stores = db.objectStoreNames.contains(PAGE_BUNDLES_STORE)
      ? [STORE_NAME, PAGE_BUNDLES_STORE]
      : [STORE_NAME];
    const tx = db.transaction(stores, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    if (stores.includes(PAGE_BUNDLES_STORE)) {
      const bundleStore = tx.objectStore(PAGE_BUNDLES_STORE);
      const req = bundleStore.index("bookId").openKeyCursor(IDBKeyRange.only(id));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          bundleStore.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// The prepared PDF and word maps are committed in one transaction. Never fall back to a partial download.
export async function savePreparedBook(pack, coverDataUrl = "") {
  const m = pack.manifest;
  const id = `prepared:${m.pdfSha256}`;
  const db = await openDb();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction([STORE_NAME, PREPARED_STORE], "readwrite");
    const books = tx.objectStore(STORE_NAME);
    const request = books.get(id);
    request.onsuccess = () => {
      const old = request.result || {};
      const now = new Date().toISOString();
      const record = {...old, id, title:m.title, pdfName:m.pdfName, pdfSize:pack.pdfBlob.size, pdfBlob:pack.pdfBlob, pageCount:m.pageCount, coverDataUrl:coverDataUrl || old.coverDataUrl || "", coverStyle:old.coverStyle || "", srtBlob:old.srtBlob || pack.srtBlob || null, srtName:old.srtName || (pack.srtBlob ? "lesson.srt" : ""), lastPage:old.lastPage || 1, lastScrollRatio:old.lastScrollRatio || 0, lastMediaTime:old.lastMediaTime || 0, createdAt:old.createdAt || now, lastOpenedAt:now, prepared:{...m,packSha256:pack.packSha256}};
      books.put(record);
      tx.objectStore(PREPARED_STORE).put({id, manifest:m, packSha256:pack.packSha256, pages:pack.pages, vocabulary:pack.vocabulary});
    };
    tx.oncomplete=()=>{db.close();resolve(id);};
    tx.onabort=tx.onerror=()=>{db.close();reject(new Error("Could not save the complete prepared book. Check browser storage space."));};
  });
}

export async function getPreparedBook(id) {
  if (!id?.startsWith("prepared:")) return null;
  const db = await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([PREPARED_STORE,CORRECTIONS_STORE],"readonly");
    const pack=tx.objectStore(PREPARED_STORE).get(id);
    const corrections=tx.objectStore(CORRECTIONS_STORE).index("bookId").getAll(id);
    tx.oncomplete=()=>{db.close();resolve(pack.result?{...pack.result,corrections:corrections.result || []}:null);};
    tx.onabort=tx.onerror=()=>{db.close();reject(tx.error || new Error("Prepared word maps could not be loaded."));};
  });
}

export async function savePreparedCorrection(bookId,page,wordId,originalText,text) {
  const db = await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(CORRECTIONS_STORE,"readwrite");
    tx.objectStore(CORRECTIONS_STORE).put({bookId,page,wordId,originalText,text,updatedAt:new Date().toISOString()});
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onabort=tx.onerror=()=>{db.close();reject(tx.error || new Error("Correction could not be saved."));};
  });
}

export async function removePreparedDownload(id) {
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([STORE_NAME,PREPARED_STORE],"readwrite");
    // Retain progress and attached personal media/notes; clear the downloaded PDF and word maps only.
    const store=tx.objectStore(STORE_NAME),req=store.get(id);
    req.onsuccess=()=>{if(req.result)store.put({...req.result,pdfBlob:null});};
    tx.objectStore(PREPARED_STORE).delete(id);
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onabort=tx.onerror=()=>{db.close();reject(tx.error || new Error("Could not remove the download."));};
  });
}

export async function getPageBundle(id) {
  if (!id) return null;
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PAGE_BUNDLES_STORE, "readonly");
      const req = tx.objectStore(PAGE_BUNDLES_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function savePageBundle(bundle) {
  if (!bundle?.id) return null;
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) return null;
    const record = {
      ...bundle,
      updatedAt: bundle.updatedAt || new Date().toISOString(),
    };
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PAGE_BUNDLES_STORE, "readwrite");
      const store = tx.objectStore(PAGE_BUNDLES_STORE);
      store.put(record);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = Number(countReq.result || 0) - MAX_PAGE_BUNDLES;
        if (excess > 0) {
          let removed = 0;
          const cursorReq = store.index("updatedAt").openKeyCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor && removed < excess) {
              store.delete(cursor.primaryKey);
              removed += 1;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve(record);
      tx.onabort = tx.onerror = () => {
        if (isQuotaError(tx.error)) resolve(null);
        else reject(tx.error || new Error("Could not save page bundle."));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteBookPageBundles(bookId) {
  if (!bookId) return;
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PAGE_BUNDLES_STORE, "readwrite");
      const store = tx.objectStore(PAGE_BUNDLES_STORE);
      const req = store.index("bookId").openKeyCursor(IDBKeyRange.only(bookId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage cleanup errors.
  }
}

export async function deletePageBundle(id) {
  if (!id) return;
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PAGE_BUNDLES_STORE, "readwrite");
      tx.objectStore(PAGE_BUNDLES_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage cleanup errors.
  }
}

export async function listPageBundlesForPage({ bookId = "", pdfName = "", pageNumber, kind = "glossary" } = {}) {
  const num = Number(pageNumber);
  if (!Number.isFinite(num) || num < 1) return [];
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(PAGE_BUNDLES_STORE)) return [];
    const targetBookId = String(bookId || "").trim().toLowerCase();
    const targetName = String(pdfName || "").trim().toLowerCase();
    const targetNamePrefix = targetName ? `${targetName}::` : "";
    const targetBaseName = targetName.replace(/\.pdf$/i, "");

    return await new Promise((resolve) => {
      const tx = db.transaction(PAGE_BUNDLES_STORE, "readonly");
      const store = tx.objectStore(PAGE_BUNDLES_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const all = Array.isArray(req.result) ? req.result : [];
        const matches = all.filter((rec) => {
          if (!rec || typeof rec !== "object") return false;
          const recPage = Number(rec.page || 0);
          if (recPage !== num) return false;
          const recId = String(rec.id || "");
          const isGloss = rec.kind === "glossary" || recId.startsWith("glossary:");
          const isTash = rec.kind === "tashkil" || recId.startsWith("tashkil:");
          if (kind === "glossary" && !isGloss) return false;
          if (kind === "tashkil" && !isTash) return false;

          const recBook = String(rec.bookId || "").trim().toLowerCase();
          if (targetBookId && recBook === targetBookId) return true;
          if (targetName && (recBook === targetName || recBook.startsWith(targetNamePrefix))) return true;
          if (targetBaseName && recBook && recBook.split("::")[0].replace(/\.pdf$/i, "") === targetBaseName) return true;
          if (targetBookId && recId.toLowerCase().includes(targetBookId)) return true;
          if (targetName && recId.toLowerCase().includes(targetName)) return true;
          return false;
        });
        matches.sort((a, b) => String(a.updatedAt || "").localeCompare(String(b.updatedAt || "")));
        resolve(matches);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}


export async function upsertCloudBookRecord(serverBook, userId = "") {
  if (!serverBook?.id) return null;
  const existing = await getBook(serverBook.id);
  const now = new Date().toISOString();
  const record = {
    ...(existing || {}),
    id: existing?.id || serverBook.id,
    cloudBookId: serverBook.id,
    cloudUserId: userId || existing?.cloudUserId || "",
    cloudSynced: true,
    cloudOrigin: existing ? Boolean(existing.cloudOrigin) : true,
    pdfHash: serverBook.pdfHash || existing?.pdfHash || "",
    hasServerPdf: Boolean(serverBook.hasServerPdf || existing?.hasServerPdf),
    pdfUrl: serverBook.pdfUrl || existing?.pdfUrl || "",
    title: serverBook.title || existing?.title || String(serverBook.pdfName || "Document").replace(/\.pdf$/i, ""),
    pdfName: serverBook.pdfName || existing?.pdfName || "document.pdf",
    pdfSize: Number(existing?.pdfSize || 0),
    pdfBlob: existing?.pdfBlob || null,
    coverDataUrl: serverBook.coverDataUrl || existing?.coverDataUrl || "",
    coverStyle: serverBook.coverStyle || existing?.coverStyle || "",
    pageCount: Number(serverBook.pageCount || existing?.pageCount || 0),
    lastPage: Math.max(Number(serverBook.lastPage || 1), Number(existing?.lastPage || 1)),
    lastScrollRatio: Number(existing?.lastScrollRatio || 0),
    lastMediaTime: Number(existing?.lastMediaTime || 0),
    createdAt: existing?.createdAt || serverBook.createdAt || now,
    lastOpenedAt: serverBook.updatedAt || existing?.lastOpenedAt || now,
  };
  return putRecordQuotaSafe(record);
}
