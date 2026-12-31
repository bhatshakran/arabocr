import { apiFetch, isPublicWeb, publicCloudActive, sha256File } from "./platform.js";
import { deleteBook, getBook, listBooks, updateBookProgress, upsertCloudBookRecord } from "./library.js";

const AUTH_STORAGE_KEY = "mutalaah.cloud.auth.v1";
const LAST_USER_KEY = "mutalaah.cloud.lastUserId";

let currentCloudUserId = "";
let syncInFlight = null;
const progressTimers = new Map();

function decodeJwtSub(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return String(payload?.sub || "");
  } catch {
    return "";
  }
}

export function getSignedInUserIdSync() {
  if (currentCloudUserId) return currentCloudUserId;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw);
    const uid = String(parsed?.user?.id || decodeJwtSub(parsed?.access_token) || "");
    return uid;
  } catch {
    return "";
  }
}

export function getCloudUserId() {
  return getSignedInUserIdSync();
}

function getLastCloudUserId() {
  try {
    return localStorage.getItem(LAST_USER_KEY) || "";
  } catch {
    return "";
  }
}

function setLastCloudUserId(uid) {
  if (!uid) return;
  try {
    localStorage.setItem(LAST_USER_KEY, uid);
  } catch {}
}

export function isBookVisibleForCurrentAccount(book) {
  if (!isPublicWeb() || !book || book.prepared) return true;
  if (publicCloudActive()) {
    const activeUid = getSignedInUserIdSync();
    const lastUid = getLastCloudUserId();
    if (book.cloudUserId && activeUid && book.cloudUserId !== activeUid) return false;
    if (lastUid && activeUid && lastUid !== activeUid && !book.cloudUserId) return false;
    return true;
  }
  // Signed out on public web: never display books belonging to a cloud account
  if (book.cloudOrigin || book.cloudSynced || book.cloudUserId) return false;
  return true;
}

export async function clearCloudOnlyBooksOnSignOut() {
  for (const timer of progressTimers.values()) clearTimeout(timer);
  progressTimers.clear();
  currentCloudUserId = "";
  try {
    const all = await listBooks();
    for (const book of all) {
      if (!book.prepared && (book.cloudOrigin || book.cloudSynced || book.cloudUserId)) {
        await deleteBook(book.id).catch(() => {});
      }
    }
  } catch (err) {
    console.warn("Could not clean cloud books on sign-out:", err);
  }
}

export async function uploadBookToCloud(record, pdfFile) {
  if (!publicCloudActive() || !record || record.prepared) return null;
  const uid = getSignedInUserIdSync();
  if (record.cloudUserId && uid && record.cloudUserId !== uid) return null;
  const blob = pdfFile || record.pdfBlob;
  if (!blob) return null;
  try {
    const fileObj = blob instanceof File
      ? blob
      : new File([blob], record.pdfName || "document.pdf", { type: "application/pdf" });
    const pdfHash = record.pdfHash || await sha256File(fileObj);
    const form = new FormData();
    form.append("pdf", fileObj, record.pdfName || fileObj.name || "document.pdf");
    form.append("book_id", record.cloudBookId || record.id);
    form.append("pdf_hash", pdfHash);
    form.append("title", record.title || fileObj.name.replace(/\.pdf$/i, ""));
    form.append("pdf_name", record.pdfName || fileObj.name);
    form.append("last_page", String(Math.max(1, Number(record.lastPage || 1))));
    if (record.coverDataUrl) form.append("cover_data_url", record.coverDataUrl);
    if (record.coverStyle) form.append("cover_style", record.coverStyle);

    const res = await apiFetch("/api/v1/library/books", { method: "POST", body: form });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const sb = data?.book;
    if (sb?.id) {
      await updateBookProgress(record.id, {
        cloudBookId: sb.id,
        pdfHash: sb.pdfHash || pdfHash,
        hasServerPdf: Boolean(sb.hasServerPdf),
        pdfUrl: sb.pdfUrl || "",
        cloudSynced: true,
        cloudUserId: uid || record.cloudUserId || "",
      });
      if (uid) setLastCloudUserId(uid);
    }
    return sb || null;
  } catch (err) {
    console.warn("Cloud book upload skipped:", err);
    return null;
  }
}

export function scheduleCloudBookPatch(bookId, patch = {}) {
  if (!publicCloudActive() || !bookId) return;
  const uid = getSignedInUserIdSync();
  clearTimeout(progressTimers.get(bookId));
  progressTimers.set(bookId, setTimeout(async () => {
    progressTimers.delete(bookId);
    if (!publicCloudActive()) return;
    const activeUid = getSignedInUserIdSync();
    if (uid && activeUid && uid !== activeUid) return;
    try {
      const rec = await getBook(bookId);
      if (!rec || rec.prepared) return;
      if (rec.cloudUserId && activeUid && rec.cloudUserId !== activeUid) return;
      const cloudId = rec.cloudBookId || (rec.cloudSynced ? rec.id : "");
      if (!cloudId) return;
      const body = {};
      if (patch.lastPage && Number(patch.lastPage) >= 1) body.last_page = Math.round(Number(patch.lastPage));
      if (patch.title) body.title = String(patch.title);
      if (patch.coverDataUrl !== undefined) body.cover_data_url = String(patch.coverDataUrl || "");
      if (patch.coverStyle !== undefined) body.cover_style = String(patch.coverStyle || "");
      if (!Object.keys(body).length) return;
      await apiFetch(`/api/v1/library/books/${encodeURIComponent(cloudId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.warn("Cloud progress sync skipped:", err);
    }
  }, 1500));
}

export async function deleteCloudBook(book) {
  if (!publicCloudActive() || !book || book.prepared) return;
  const activeUid = getSignedInUserIdSync();
  if (book.cloudUserId && activeUid && book.cloudUserId !== activeUid) return;
  const cloudId = book.cloudBookId || (book.cloudSynced ? book.id : "");
  if (!cloudId) return;
  try {
    await apiFetch(`/api/v1/library/books/${encodeURIComponent(cloudId)}`, { method: "DELETE" });
  } catch (err) {
    console.warn("Cloud book delete skipped:", err);
  }
}

export async function downloadCloudPdfForBook(record) {
  if (!publicCloudActive() || !record?.pdfHash) return null;
  const res = await apiFetch(`/api/v1/library/books/${encodeURIComponent(record.pdfHash)}/pdf`);
  if (!res.ok) throw new Error("Could not download this book from your cloud library.");
  const blob = await res.blob();
  const file = new File([blob], record.pdfName || `${record.title || "document"}.pdf`, { type: "application/pdf" });
  await updateBookProgress(record.id, { pdfBlob: file, pdfSize: file.size, hasServerPdf: true });
  return file;
}

export async function syncCloudLibrary({ onChanged } = {}) {
  if (!publicCloudActive()) return null;
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    try {
      const res = await apiFetch("/api/v1/library/bootstrap", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.ok) return null;

      const userId = String(data.user?.id || getSignedInUserIdSync() || "");
      const prevUserId = getLastCloudUserId();
      const switchedAccount = Boolean(prevUserId && userId && prevUserId !== userId);
      currentCloudUserId = userId;

      const serverBooks = Array.isArray(data.books) ? data.books : [];
      const serverIds = new Set(serverBooks.map((sb) => sb.id));
      const localBooks = await listBooks();

      // 0. Purge any books belonging to a different account (or any previous-session books after an account switch)
      for (const lb of localBooks) {
        if (lb.prepared) continue;
        const belongsToOther = Boolean(lb.cloudUserId && userId && lb.cloudUserId !== userId);
        const orphanSynced = Boolean((lb.cloudOrigin || lb.cloudSynced) && !lb.cloudUserId && !serverIds.has(lb.cloudBookId || lb.id));
        if (belongsToOther || switchedAccount || orphanSynced) {
          await deleteBook(lb.id).catch(() => {});
        }
      }
      if (userId) setLastCloudUserId(userId);

      const freshLocal = await listBooks();
      const matchedLocalIds = new Set();

      // 1. Pull server books -> merge into IndexedDB
      for (const sb of serverBooks) {
        const match = freshLocal.find((lb) =>
          !lb.prepared && (!lb.cloudUserId || lb.cloudUserId === userId) && (
            lb.cloudBookId === sb.id
            || lb.id === sb.id
            || (sb.pdfHash && lb.pdfHash === sb.pdfHash)
            || (sb.pdfName && lb.pdfName === sb.pdfName && !lb.cloudBookId)
          )
        );
        if (match) {
          matchedLocalIds.add(match.id);
          const serverTime = Date.parse(sb.updatedAt || "") || 0;
          const localTime = Date.parse(match.lastOpenedAt || "") || 0;
          const patch = {
            cloudBookId: sb.id,
            cloudUserId: userId,
            cloudSynced: true,
            pdfHash: sb.pdfHash || match.pdfHash || "",
            hasServerPdf: Boolean(sb.hasServerPdf || match.hasServerPdf),
            pdfUrl: sb.pdfUrl || match.pdfUrl || "",
          };
          if (serverTime >= localTime) {
            if (sb.lastPage) patch.lastPage = Number(sb.lastPage);
            if (sb.title) patch.title = sb.title;
            if (sb.coverStyle) patch.coverStyle = sb.coverStyle;
            if (sb.coverDataUrl) patch.coverDataUrl = sb.coverDataUrl;
          }
          await updateBookProgress(match.id, patch);
        } else {
          await upsertCloudBookRecord(sb, userId);
        }
      }

      // 2. Remove books that were previously synced for THIS user and deleted on another device
      for (const lb of freshLocal) {
        if (!lb.prepared && lb.cloudSynced && lb.cloudUserId === userId && lb.cloudBookId && !serverIds.has(lb.cloudBookId)) {
          await deleteBook(lb.id).catch(() => {});
        }
      }

      // 3. Push only genuinely local unsynced PDFs owned by this user (never after an account switch)
      if (!switchedAccount) {
        for (const lb of freshLocal) {
          if (lb.prepared || matchedLocalIds.has(lb.id) || lb.cloudSynced || !lb.hasPdfBlob) continue;
          if (lb.cloudUserId && lb.cloudUserId !== userId) continue;
          const full = await getBook(lb.id);
          if (full?.pdfBlob) {
            await uploadBookToCloud(full, full.pdfBlob);
          }
        }
      }

      await onChanged?.();
      return data;
    } catch (err) {
      console.warn("Cloud library sync warning:", err);
      return null;
    } finally {
      syncInFlight = null;
    }
  })();
  return syncInFlight;
}
