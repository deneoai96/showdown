import { AwsClient } from "aws4fetch";

const MiB = 1024 * 1024;
const ARTIST_ID = /^[a-z0-9-]{1,64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const BUCKETS = Object.freeze({ mix: "showdown-mixes", profile: "showdown-artist-media" });
export const UPLOAD_SECONDS = 30 * 60;
export const READ_SECONDS = 15 * 60;
export const MEDIA_RULES = Object.freeze({
  mix: Object.freeze({ max: 512 * MiB, types: Object.freeze({
    "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/flac": "flac",
    "audio/mp4": "m4a", "audio/aac": "aac",
  }) }),
  avatar: Object.freeze({ max: 12 * MiB, types: Object.freeze({
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  }) }),
  cover: Object.freeze({ max: 20 * MiB, types: Object.freeze({
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  }) }),
  gallery: Object.freeze({ max: 25 * MiB, types: Object.freeze({
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    "video/mp4": "mp4", "video/webm": "webm",
  }) }),
});
const GALLERY_VIDEO_MAX = 256 * MiB;
export class MediaError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
function ensure(ok, code, status) { if (!ok) throw new MediaError(code, status); }
function matchesId(x) { return typeof x === "string" && UUID.test(x); }
function matchesArtist(x) { return typeof x === "string" && ARTIST_ID.test(x); }
function ruleFor(kind, type, bytes) {
  const rule = Object.hasOwn(MEDIA_RULES, kind) ? MEDIA_RULES[kind] : null;
  ensure(rule && typeof type === "string" && Object.hasOwn(rule.types, type), "unsupported_media", 415);
  const max = kind === "gallery" && type.startsWith("video/") ? GALLERY_VIDEO_MAX : rule.max;
  ensure(Number.isSafeInteger(bytes) && bytes >= 12 && bytes <= max, "invalid_media_size", 413);
  return rule.types[type];
}
function bucketFor(kind) { return kind === "mix" ? BUCKETS.mix : BUCKETS.profile; }
function stagingKey(id, ext) { return "staging/" + id + "." + ext; }
function finalKey(id, sealId, ext) { return "sealed/" + id + "/" + sealId + "." + ext; }
function config(env, bucket) {
  const prefix = bucket === BUCKETS.mix ? "SHOWDOWN_R2_MIX" : "SHOWDOWN_R2_PROFILE";
  ensure(/^[a-f0-9]{32}$/.test(env.SHOWDOWN_R2_ACCOUNT_ID || "") &&
    typeof env[prefix + "_ACCESS_KEY_ID"] === "string" && env[prefix + "_ACCESS_KEY_ID"].length > 0 &&
    typeof env[prefix + "_SECRET_ACCESS_KEY"] === "string" && env[prefix + "_SECRET_ACCESS_KEY"].length > 0,
    "storage_unavailable", 503);
  return {
    root: "https://" + env.SHOWDOWN_R2_ACCOUNT_ID + ".r2.cloudflarestorage.com/" + bucket + "/",
    client: new AwsClient({ accessKeyId: env[prefix + "_ACCESS_KEY_ID"],
      secretAccessKey: env[prefix + "_SECRET_ACCESS_KEY"], service: "s3", region: "auto", retries: 0 }),
  };
}
function recordParts(record) {
  ensure(record && matchesId(record.id) && matchesArtist(record.artistId), "invalid_media_record");
  const ext = ruleFor(record.kind, record.contentType, record.bytes);
  return { ext, bucket: bucketFor(record.kind), source: stagingKey(record.id, ext) };
}
// A reservation must be persisted by the authenticated/rate-limited API before any URL is issued.
export function createReservation({ artistId, kind, contentType, bytes }, now = Date.now()) {
  ensure(matchesArtist(artistId), "invalid_artist");
  ruleFor(kind, contentType, bytes);
  ensure(Number.isSafeInteger(now), "invalid_time");
  return Object.freeze({ id: crypto.randomUUID(), artistId, kind, contentType, bytes,
    expiresAt: now + UPLOAD_SECONDS * 1000 });
}
export async function signUpload(env, record, now = Date.now()) {
  const { bucket, source } = recordParts(record);
  const remaining = Math.floor((record.expiresAt - now) / 1000);
  ensure(Number.isSafeInteger(remaining) && remaining > 0 && remaining <= UPLOAD_SECONDS, "upload_expired", 409);
  const { root, client } = config(env, bucket);
  // Content-Length is sent automatically by browsers when uploading a File/Blob, never set by JS.
  // Sign both headers; reject an SDK change that omits either restriction.
  const signed = await client.sign(root + source + "?X-Amz-Expires=" + remaining, {
    method: "PUT", headers: { "Content-Type": record.contentType, "Content-Length": String(record.bytes) },
    aws: { signQuery: true, allHeaders: true },
  });
  const url = new URL(signed.url);
  const headers = new Set(url.searchParams.get("X-Amz-SignedHeaders")?.split(";"));
  ensure(headers.has("content-length") && headers.has("content-type"), "storage_unavailable", 503);
  return { uploadId: record.id, url: signed.url, method: "PUT",
    headers: { "Content-Type": record.contentType }, bytes: record.bytes, expiresAt: record.expiresAt };
}
const ascii = (b, start, len) => String.fromCharCode(...b.subarray(start, start + len));
export function plausibleMedia(type, b) {
  if (!(b instanceof Uint8Array) || b.length < 12) return false;
  switch (type) {
    case "image/jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png": return [137,80,78,71,13,10,26,10].every((x,i) => b[i] === x);
    case "image/webp": return ascii(b,0,4) === "RIFF" && ascii(b,8,4) === "WEBP";
    case "audio/wav": case "audio/x-wav": return ascii(b,0,4) === "RIFF" && ascii(b,8,4) === "WAVE";
    case "audio/flac": return ascii(b,0,4) === "fLaC";
    case "audio/mpeg": return ascii(b,0,3) === "ID3" ||
      (b[0] === 255 && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0);
    case "audio/aac": return b[0] === 255 && (b[1] & 0xf6) === 0xf0;
    case "audio/mp4": case "video/mp4": return ascii(b,4,4) === "ftyp";
    case "video/webm": return [0x1a,0x45,0xdf,0xa3].every((x,i) => b[i] === x);
    default: return false;
  }
}
function checkedHead(headers, record) {
  const etag = headers.get("etag");
  ensure(headers.get("content-length") === String(record.bytes) &&
    headers.get("content-type") === record.contentType &&
    /^"[a-fA-F0-9-]{1,128}"$/.test(etag || ""), "upload_mismatch", 422);
  return etag;
}
async function checkStatus(res, notFound = "upload_missing") {
  if (res.ok) return;
  throw new MediaError(res.status === 404 ? notFound : res.status === 412 ? "upload_changed" : "storage_unavailable",
    res.status === 404 ? 409 : res.status === 412 ? 409 : 503);
}
// Never serve staging keys. Each sealing attempt gets a unique immutable destination key.
// A durable database compare-and-set chooses the winning receipt; orphan receipts are reconciled.
export async function verifyAndSeal(env, record, fetcher = fetch) {
  const { ext, bucket, source } = recordParts(record);
  const { root, client } = config(env, bucket);
  const request = async (path, opts) => fetcher(await client.sign(root + path, {
    ...opts, redirect: "error", signal: AbortSignal.timeout(60_000),
  }));
  const head = await request(source, { method: "HEAD" });
  await checkStatus(head);
  const etag = checkedHead(head.headers, record);
  const probe = await request(source, { method: "GET", headers: {
    Range: "bytes=0-63", "If-Match": etag,
  } });
  await checkStatus(probe);
  const range = "bytes 0-" + Math.min(record.bytes - 1, 63) + "/" + record.bytes;
  if (probe.status !== 206 || probe.headers.get("content-range") !== range ||
      probe.headers.get("etag") !== etag) {
    await probe.body?.cancel();
    throw new MediaError("upload_changed", 409);
  }
  const prefix = new Uint8Array(await probe.arrayBuffer());
  ensure(prefix.length === Math.min(record.bytes, 64) && plausibleMedia(record.contentType, prefix),
    "invalid_media_content", 422);
  const sealId = crypto.randomUUID();
  const destination = finalKey(record.id, sealId, ext);
  const copy = await request(destination, { method: "PUT", headers: {
    "x-amz-copy-source": "/" + bucket + "/" + source,
    "x-amz-copy-source-if-match": etag,
  } });
  await checkStatus(copy);
  // S3 can return an error document inside a nominally-successful copy response.
  const xml = await copy.text();
  ensure(/<(?:\w+:)?CopyObjectResult\b/.test(xml) && !/<(?:\w+:)?Error\b/.test(xml),
    "storage_unavailable", 503);
  const sealed = await request(destination, { method: "HEAD" });
  await checkStatus(sealed, "sealed_missing");
  const sealedEtag = checkedHead(sealed.headers, record);
  return { mediaId: record.id, sealId, etag: sealedEtag, bytes: record.bytes, contentType: record.contentType };
}
// Caller MUST load a committed receipt from the private ledger and authorize every read.
export async function signRead(env, record, receipt) {
  const { ext, bucket } = recordParts(record);
  ensure(receipt && receipt.mediaId === record.id && matchesId(receipt.sealId) &&
    receipt.bytes === record.bytes && receipt.contentType === record.contentType, "media_not_ready", 409);
  const { root, client } = config(env, bucket);
  const signed = await client.sign(root + finalKey(record.id, receipt.sealId, ext) +
    "?X-Amz-Expires=" + READ_SECONDS, { method: "GET", aws: { signQuery: true } });
  return { url: signed.url, expiresIn: READ_SECONDS };
}
