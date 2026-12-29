import { createReservation, signUpload, verifyAndSeal, signRead, MediaError } from "./r2-media.js";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_JSON = 4096;
const FINISH_GRACE_MS = 24 * 60 * 60 * 1000;
const origins = new Set(["https://showdownaus.com", "https://showdownaus.pages.dev"]);
const json = (status, data) => Response.json(data, {
  status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
});
function assert(value, code, status) { if (!value) throw new MediaError(code, status); }
async function body(request) {
  assert(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json",
    "invalid_content_type", 415);
  assert(request.body && Number(request.headers.get("content-length")) <= MAX_JSON, "invalid_request", 400);
  const reader = request.body.getReader();
  const result = new Uint8Array(MAX_JSON);
  let offset = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (offset + value.length > MAX_JSON) { await reader.cancel(); throw new MediaError("invalid_request", 400); }
    result.set(value, offset); offset += value.length;
  }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal:true }).decode(result.subarray(0,offset))); }
  catch { throw new MediaError("invalid_request", 400); }
}
function actorId(actor) { return typeof actor?.id === "string" && UUID.test(actor.id); }

// This factory deliberately is NOT a deployed Pages route. Mount it only once the
// canonical Backstage identity, role checks and transactional ledger exist.
// Both adapters are mandatory; do not substitute a client-provided role or artist ID.
export function createMediaApi({ authenticate, authorize, ledger, storage = { signUpload, verifyAndSeal, signRead } }) {
  if (typeof authenticate !== "function" || typeof authorize !== "function" ||
      !["reserve", "find", "commit"].every(k => typeof ledger?.[k] === "function")) {
    throw new Error("Media API requires identity, authorization and durable ledger adapters");
  }
  return async function onRequest({ request, env }) {
    try {
      const url = new URL(request.url);
      const origin = request.headers.get("origin");
      assert(!origin || (origins.has(origin) && origin === url.origin), "forbidden", 403);
      // Do not use cookie-only auth in this API. Native and web callers share a verified bearer flow.
      assert(/^Bearer [^\s]+$/.test(request.headers.get("authorization") || ""), "unauthenticated", 401);
      const actor = await authenticate(request, env);
      assert(actorId(actor), "unauthenticated", 401);
      if (request.method === "POST" && url.pathname === "/api/media/uploads") {
        const info = await body(request);
        assert(info && ["mix","avatar","cover","gallery"].includes(info.kind) &&
          typeof info.artistId === "string" && UUID.test(info.artistId), "invalid_request", 400);
        // Authorize the specific artist, media kind, event/entry eligibility and window on the server.
        assert(await authorize({actor, action:"upload", artistId:info.artistId, kind:info.kind}) === true,
          "forbidden", 403);
        const reservation = createReservation(info);
        // Reserve atomically with actor/artist/event quotas. No grant until reservation commits.
        const saved = await ledger.reserve({record:reservation, actorId:actor.id});
        assert(saved === true, "upload_limit", 429);
        return json(201, await storage.signUpload(env, reservation));
      }
      const match = url.pathname.match(/^\/api\/media\/([a-f0-9-]+)\/(complete|read)$/);
      assert(match && UUID.test(match[1]), "not_found", 404);
      assert(request.method === "POST", "method_not_allowed", 405);
      const entry = await ledger.find(match[1]);
      assert(entry?.record?.id === match[1], "not_found", 404);
      const {record, receipt, uploaderId, status} = entry;
      const action = match[2];
      assert(await authorize({actor, action, artistId:record.artistId, kind:record.kind, entry}) === true,
        "not_found", 404);
      if (action === "read") {
        assert(["ready","approved","published"].includes(status) && receipt, "media_not_ready", 409);
        return json(200, await storage.signRead(env, record, receipt));
      }
      if (receipt && ["ready","approved","published"].includes(status)) {
        return json(200, { mediaId: record.id, status });
      }
      assert(status === "pending" && Date.now() <= record.expiresAt + FINISH_GRACE_MS, "upload_expired", 409);
      // Two callers may seal concurrently: each copy has its own immutable key.
      // The ledger must atomically commit only the first receipt, returning the winner on retry.
      const candidate = await storage.verifyAndSeal(env, record);
      const winner = await ledger.commit({ mediaId:record.id, receipt:candidate, actorId:actor.id, uploaderId });
      assert(winner?.mediaId === record.id, "commit_conflict", 409);
      return json(200, { mediaId:record.id, status:"ready" });
    } catch (error) {
      if (error instanceof MediaError) return json(error.status || 400, {error:error.code});
      // Do not log error URLs or S3 credentials because signed query strings confer access.
      return json(503, {error:"media_unavailable"});
    }
  };
}
