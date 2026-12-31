const RUNTIME = (() => {
  if (typeof window === "undefined") return "server";
  if (window.__TAURI_INTERNALS__) return "tauri";
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const platform = cap.getPlatform?.();
    return platform === "ios" ? "capacitor-ios" : "capacitor-android";
  }
  return "web";
})();

// The website build is deliberately static. Keep the local/native runtime unchanged.
const PUBLIC_WEB = RUNTIME === "web" && import.meta.env?.VITE_MUTALAAH_PUBLIC_WEB === "1";
export function isPublicWeb() { return PUBLIC_WEB; }
const CLOUD_API = String(import.meta.env?.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const AUTH_URL = String(import.meta.env?.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
const AUTH_KEY = String(import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || "");
const CLOUD_WEB = PUBLIC_WEB && /^https:\/\/[^/]+$/.test(CLOUD_API) && /^https:\/\/[^/]+\.supabase\.co$/.test(AUTH_URL) && AUTH_KEY.startsWith("sb_publishable_");
let cloudSignedIn = false;
let cloudAuthModule;
export function cloudWebEnabled() { return CLOUD_WEB; }
export function publicCloudActive() { return CLOUD_WEB && cloudSignedIn; }
export async function initCloudUi(onChange) {
  if (!CLOUD_WEB) return;
  cloudAuthModule = await import("./cloud-auth.js");
  await cloudAuthModule.initializeCloudAuth({url:AUTH_URL,key:AUTH_KEY}, signedIn => {
    cloudSignedIn = signedIn;
    onChange(signedIn);
  });
}
let backendBasePromise = null;

export function getRuntimeKind() {
  return RUNTIME;
}

export function isMobileNative() {
  return RUNTIME === "capacitor-android" || RUNTIME === "capacitor-ios";
}

export function isAndroidNative() {
  return RUNTIME === "capacitor-android";
}

export function isIosNative() {
  return RUNTIME === "capacitor-ios";
}

export function shouldUseLocalPdfServer() {
  return !PUBLIC_WEB && (RUNTIME === "web" || RUNTIME === "tauri");
}

function trimTrailingSlash(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

async function resolveBackendBase() {
  if (PUBLIC_WEB) return CLOUD_WEB ? CLOUD_API : "";
  if (backendBasePromise) return backendBasePromise;

  backendBasePromise = (async () => {
    let saved = "";
    try { saved = localStorage.getItem("mutalaah.backendUrl") || localStorage.getItem("mutaala.backendUrl") || ""; } catch {}
    const explicit = trimTrailingSlash(
      globalThis.__MUTALAAH_BACKEND_URL__
      || globalThis.__MUTAALA_BACKEND_URL__
      || saved
      || import.meta.env?.VITE_API_BASE_URL
      || "",
    );
    if (explicit) return explicit;

    if (RUNTIME === "tauri") {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const url = trimTrailingSlash(await invoke("backend_url"));
        if (url) return url;
      } catch (error) {
        console.warn("Could not resolve the Tauri backend URL.", error);
      }
      return "http://127.0.0.1:17853";
    }

    if (isMobileNative()) {
      // Mobile builds must set VITE_API_BASE_URL to the deployed FastAPI API.
      // Empty means the app stays fully local but cloud OCR and server-side AI are unavailable.
      return "";
    }

    return "";
  })();

  return backendBasePromise;
}

const ALLOWED_CLOUD_API = /^\/api\/(?:health|config|ocr\/(?:providers\/status|page-image|reread-image|my-cache)|(?:openai|openrouter|ai|gemini)\/[a-z0-9_-]+|v1\/library\/[^?#]+|admin\/logs(?:\/[a-z0-9_-]+)?)(?:\?.*)?$/i;

export async function apiUrl(path) {
  const value = String(path || "");
  if (PUBLIC_WEB && /^\/api(?:\/|$)/.test(value)) {
    if (!CLOUD_WEB) throw new Error("This web release uses prepared books and local PDF reading. Shared cloud services are not enabled.");
    if (!ALLOWED_CLOUD_API.test(value)) throw new Error("This local service is not available on the web.");
    return CLOUD_API + value;
  }
  if (/^https?:\/\//i.test(value)) return value;
  const base = await resolveBackendBase();
  if (!base && isMobileNative() && value.startsWith("/api/")) throw new Error("Cloud service is not configured. Local reading remains available.");
  if (!base) return value;
  return `${base}${value.startsWith("/") ? value : `/${value}`}`;
}

export async function apiFetch(path, init) {
  const url = await apiUrl(path);
  if (CLOUD_WEB && String(path).startsWith("/api/") && path !== "/api/health") {
    const token = cloudSignedIn ? await cloudAuthModule?.getAccessToken() : "";
    if (!token) throw new Error("Sign in to use Mutalaah AI. Local reading is still available.");
    const headers = new Headers(init?.headers || {});
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, {...init, headers, cache:"no-store", credentials:"omit", redirect:"error"});
  }
  // Never attach the account token to external APIs or to local/native endpoints.
  if (PUBLIC_WEB && /(?:api\.openai\.com|generativelanguage\.googleapis\.com)/i.test(url)) throw new Error("Use the secured Mutalaah AI service.");
  return fetch(url, init);
}

export async function backendConfigured() {
  return PUBLIC_WEB ? publicCloudActive() : (Boolean(await resolveBackendBase()) || RUNTIME === "web");
}

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function browserDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function saveBlobCrossPlatform(filename, type, content) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });

  if (RUNTIME === "tauri") {
    try {
      const [{ save }, { writeFile }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
      ]);
      const path = await save({ defaultPath: filename });
      if (!path) return { saved: false, cancelled: true };
      await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
      return { saved: true, path };
    } catch (error) {
      console.warn("Tauri save failed; using browser download fallback.", error);
    }
  }

  if (isMobileNative()) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import("@capacitor/filesystem"),
        import("@capacitor/share"),
      ]);
      const safeName = filename.replace(/[\\/:*?"<>|]+/g, "-");
      const result = await Filesystem.writeFile({
        path: `Mutalaah/${safeName}`,
        data: await blobToBase64(blob),
        directory: Directory.Documents,
        recursive: true,
      });
      await Share.share({ title: safeName, url: result.uri, dialogTitle: "Save or share" });
      return { saved: true, path: result.uri };
    } catch (error) {
      console.warn("Native save failed; using WebView download fallback.", error);
    }
  }

  browserDownload(filename, blob);
  return { saved: true, path: null };
}

export async function sha256File(file) {
  if (!file) return "";
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

let overlayPluginPromise = null;

async function getOverlayPlugin() {
  if (!isAndroidNative()) return null;
  if (!overlayPluginPromise) {
    overlayPluginPromise = import("@capacitor/core").then(({ registerPlugin }) =>
      registerPlugin("MutalaahOverlay"),
    );
  }
  return overlayPluginPromise;
}

export async function getOverlayCapability() {
  if (isIosNative()) {
    return {
      supported: false,
      mode: "pip-only",
      reason: "iOS supports Picture in Picture for video, not an unrestricted app overlay.",
    };
  }
  const plugin = await getOverlayPlugin();
  if (!plugin) return { supported: false, mode: "none" };
  return plugin.getCapability();
}

export async function requestOverlayPermission() {
  const plugin = await getOverlayPlugin();
  if (!plugin) throw new Error("Android overlay is unavailable on this platform.");
  return plugin.requestPermission();
}

export async function pickOverlayMedia() {
  const plugin = await getOverlayPlugin();
  if (!plugin) throw new Error("Android overlay is unavailable on this platform.");
  return plugin.pickMedia();
}

export async function startAndroidOverlay({ mediaUri, mediaName = "Lesson", cues = [], startMs = 0 }) {
  const plugin = await getOverlayPlugin();
  if (!plugin) throw new Error("Android overlay is unavailable on this platform.");
  return plugin.start({ mediaUri, mediaName, cues, startMs });
}

export async function updateAndroidOverlay(options) {
  const plugin = await getOverlayPlugin();
  if (!plugin) return;
  return plugin.update(options);
}

export async function stopAndroidOverlay() {
  const plugin = await getOverlayPlugin();
  if (!plugin) return;
  return plugin.stop();
}


export function publicProviderLabel(value) {
  const label = String(value || "");
  if (/google[_ -]?(?:vision|document|cloud)|google cloud|document ai|google_document_ai/i.test(label)) return "Mutalaah AI · document recognition";
  if (/openai|chatgpt|gpt-4|gpt-5|gemini|gemma|generativelanguage|google/i.test(label)) return "Mutalaah AI";
  return label;
}

export function publicServiceMessage(value, fallback = "The AI service is unavailable. Check your connection or service settings.") {
  const message = String(value || "");
  if (!message) return fallback;
  if (/openai|chatgpt|gpt-4|api\.openai\.com|gemini|gemma|google|generativelanguage|GOOGLE_APPLICATION_CREDENTIALS|CAPTIONREADER_GOOGLE|api[_ -]?key[=:]|https?:\/\//i.test(message)) return fallback;
  return message;
}

export function aiRequestError(status) {
  if (status === 401 || status === 403) return "Sign in to use Mutalaah AI, or check your account access.";
  if (status === 429) return "Mutalaah AI is busy or the usage limit has been reached. Try again later.";
  return `Mutalaah AI is temporarily unavailable (${status}). Check your connection or service configuration.`;
}
