const DB_NAME = "MutaalaLibrary";
const DB_VERSION = 2;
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
    };
    request.onsuccess = () => resolve(request.result);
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
    if (!isQuotaError(error)) throw error;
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
  if (nextPatch.pdfBlob && nextPatch.pdfBlob.size > MAX_STORED_BLOB_BYTES * 4) {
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
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
