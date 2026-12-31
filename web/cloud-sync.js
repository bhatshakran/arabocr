import { apiFetch, publicCloudActive, sha256File } from "./platform.js";
import { deleteBook, getBook, listBooks, updateBookProgress, upsertCloudBookRecord } from "./library.js";

let currentCloudUserId = "";
let syncInFlight = null;
const progressTimers = new Map();

export function getCloudUserId() {
  return currentCloudUserId;
}

export async function clearCloudOnlyBooksOnSignOut() {
  const prevUser = currentCloudUserId;
  currentCloudUserId = "";
  if (!prevUser) return;
  try {
    const all = await listBooks();
    for (const book of all) {
      if (book.cloudOrigin && !book.prepared && book.cloudUserId === prevUser) {
        await deleteBook(book.id).catch(() => {});
      }
    }
  } catch (err) {
    console.warn("Could not clean cloud-only books on sign-out:", err);
  }
}

export async function uploadBookToCloud(record, pdfFile) {
  if (!publicCloudActive() || !record || record.prepared) return null;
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
        cloudUserId: currentCloudUserId || record.cloudUserId || "",
      });
    }
    return sb || null;
  } catch (err) {
    console.warn("Cloud book upload skipped:", err);
    return null;
  }
}

export function scheduleCloudBookPatch(bookId, patch = {}) {
  if (!publicCloudActive() || !bookId) return;
  clearTimeout(progressTimers.get(bookId));
  progressTimers.set(bookId, setTimeout(async () => {
    progressTimers.delete(bookId);
    try {
      const rec = await getBook(bookId);
      if (!rec || rec.prepared) return;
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

      const userId = String(data.user?.id || "");
      currentCloudUserId = userId;
      const serverBooks = Array.isArray(data.books) ? data.books : [];
      const localBooks = await listBooks();

      // Remove cloud-origin books left over from a different account on this browser
      for (const lb of localBooks) {
        if (lb.cloudOrigin && lb.cloudUserId && userId && lb.cloudUserId !== userId) {
          await deleteBook(lb.id).catch(() => {});
        }
      }

      const freshLocal = await listBooks();
      const matchedLocalIds = new Set();
      const serverIds = new Set(serverBooks.map((sb) => sb.id));

      // 1. Pull server books -> merge into IndexedDB
      for (const sb of serverBooks) {
        const match = freshLocal.find((lb) =>
          !lb.prepared && (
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

      // 3. Push any local non-prepared PDFs not yet on the server
      for (const lb of freshLocal) {
        if (lb.prepared || matchedLocalIds.has(lb.id) || lb.cloudSynced || !lb.hasPdfBlob) continue;
        const full = await getBook(lb.id);
        if (full?.pdfBlob) {
          await uploadBookToCloud(full, full.pdfBlob);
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
