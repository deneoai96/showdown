// Use from authenticated competitor and Backstage views, after reserving via the API.
// No Cloudflare credentials or private list information ever enter the bundle.
export function uploadFileToR2(file, grant, { signal, onProgress = () => {} } = {}) {
  if (!(file instanceof Blob) || !grant?.url || grant.method !== "PUT" ||
      !grant.headers?.["Content-Type"] || grant.bytes !== file.size || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now()) {
    return Promise.reject(new Error("Invalid or expired upload grant"));
  }
  const url = new URL(grant.url);
  if (url.protocol !== "https:" || !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(url.hostname) ||
      url.username || url.password || url.port || !url.searchParams.has("X-Amz-Signature") ||
      !/^\/showdown-(mixes|artist-media)\/staging\/[a-f0-9-]{36}\.[a-z0-9]+$/.test(url.pathname) ||
      !url.pathname.split("/").pop()?.startsWith(grant.uploadId + ".")) {
    return Promise.reject(new Error("Invalid upload destination"));
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const dispose = () => signal?.removeEventListener("abort", abort);
    xhr.open("PUT", url.href);
    xhr.withCredentials = false;
    xhr.timeout = Math.max(1000, grant.expiresAt - Date.now());
    xhr.setRequestHeader("Content-Type", grant.headers["Content-Type"]);
    xhr.upload.onprogress = (event) => onProgress({ loaded: event.loaded, total: file.size });
    xhr.onload = () => { dispose(); if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("Upload rejected (" + xhr.status + ")")); };
    xhr.onerror = () => { dispose(); reject(new Error("Upload connection failed")); };
    xhr.ontimeout = () => { dispose(); reject(new Error("Upload timed out")); };
    xhr.onabort = () => { dispose(); reject(new DOMException("Aborted", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    try { xhr.send(file); } catch (err) { dispose(); reject(err); }
  });
}
