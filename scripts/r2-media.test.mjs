import test from "node:test";
import assert from "node:assert/strict";
import { createReservation, signUpload, verifyAndSeal, signRead, plausibleMedia, MEDIA_RULES } from "../functions/_shared/r2-media.js";
import { createMediaApi } from "../functions/_shared/media-api.js";

const artistId = "10000000-0000-4000-8000-000000000001";
const actorId = "10000000-0000-4000-8000-000000000002";
const env = {
  SHOWDOWN_R2_ACCOUNT_ID: "a".repeat(32),
  SHOWDOWN_R2_MIX_ACCESS_KEY_ID: "fake-mix-key",
  SHOWDOWN_R2_MIX_SECRET_ACCESS_KEY: "fake-mix-secret",
  SHOWDOWN_R2_PROFILE_ACCESS_KEY_ID: "fake-profile-key",
  SHOWDOWN_R2_PROFILE_SECRET_ACCESS_KEY: "fake-profile-secret",
};
const bytes = 128;
const record = (kind="mix", contentType="audio/mpeg") => createReservation({artistId, kind, contentType, bytes});
const probeBytes = new Uint8Array(64); probeBytes.set([73,68,51]);
const etag = '"abc123"';
const headers = {"content-length": String(bytes), "content-type":"audio/mpeg", etag};
test("grant scopes verb, exact generated path, private bucket, MIME, content length and lifetime", async () => {
  const r = record();
  const result = await signUpload(env,r);
  const url = new URL(result.url);
  assert.equal(url.hostname, "a".repeat(32)+".r2.cloudflarestorage.com");
  assert.equal(url.pathname, "/showdown-mixes/staging/"+r.id+".mp3");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"),"content-length;content-type;host");
  assert.match(url.searchParams.get("X-Amz-Credential"), /^fake-mix-key\//);
  assert.equal(result.method,"PUT");
  assert.equal(result.headers["Content-Type"],"audio/mpeg");
  assert.ok(+url.searchParams.get("X-Amz-Expires") <= 1800);
  assert.ok(!result.url.includes("fake-mix-secret"));
  const profile = new URL((await signUpload(env, record("avatar","image/png"))).url);
  assert.match(profile.pathname, /^\/showdown-artist-media\/staging\//);
  assert.match(profile.searchParams.get("X-Amz-Credential"), /^fake-profile-key\//);
});
test("reject unknown types, active formats, traversal, excessive and spoofed sizes, expired or unconfigured grants", async () => {
  for (const input of [
    {kind:"avatar",contentType:"image/svg+xml",bytes},
    {kind:"mix",contentType:"text/html",bytes},
    {kind:"constructor",contentType:"audio/mpeg",bytes},
    {kind:"mix",contentType:"constructor",bytes},
    {kind:"mix",contentType:"audio/mpeg",bytes:MEDIA_RULES.mix.max+1},
    {kind:"mix",contentType:"audio/mpeg",bytes:"128"},
    {kind:"mix",contentType:"audio/mpeg",bytes:12.5},
    {kind:"gallery",contentType:"video/mp4",bytes:300*1024*1024},
  ]) assert.throws(() => createReservation({artistId,...input}));
  assert.throws(() => createReservation({artistId:"../../",kind:"mix",contentType:"audio/mpeg",bytes}));
  await assert.rejects(signUpload({},record()), /storage_unavailable/);
  await assert.rejects(signUpload(env,{...record(),expiresAt:Date.now()-2000}), /upload_expired/);
});
function storageFetch({badSize=false,badPrefix=false,changed=false,copyError=false} = {}) {
  let seen=[];
  const fake = async req => {
    const url = new URL(req.url);
    seen.push([req.method,url.pathname,req.headers]);
    if (req.method === "HEAD") return new Response(null,{headers:badSize?{...headers,"content-length":"129"}:headers});
    if (req.method === "GET") return new Response(badPrefix?new Uint8Array(64):probeBytes,{
      status:206,headers:{"content-range":"bytes 0-63/128",etag:changed?'"different"':etag}});
    if (req.method === "PUT") return new Response(copyError?"<Error/>":"<CopyObjectResult><ETag>abc</ETag></CopyObjectResult>");
    throw Error("Unexpected request");
  };
  return {fake,seen};
}
test("sealing verifies object metadata and actual prefix, conditional copy to unique immutable paths", async () => {
  const {fake,seen}=storageFetch();
  const r=record();
  const sealed=await verifyAndSeal(env,r,fake);
  assert.equal(sealed.mediaId,r.id);
  assert.equal(sealed.bytes,bytes);
  assert.equal(seen.length,4);
  assert.equal(seen[1][2].get("if-match"),etag);
  assert.equal(seen[2][2].get("x-amz-copy-source-if-match"),etag);
  assert.match(seen[2][1],/^\/showdown-mixes\/sealed\//);
  const second=await verifyAndSeal(env,r,fake);
  assert.notEqual(second.sealId,sealed.sealId);
  const read = new URL((await signRead(env,r,sealed)).url);
  assert.equal(read.pathname,"/showdown-mixes/sealed/"+r.id+"/"+sealed.sealId+".mp3");
  assert.equal(read.searchParams.get("X-Amz-Expires"),"900");
  await assert.rejects(signRead(env,r,{...sealed,mediaId:artistId}),/media_not_ready/);
});
test("mismatch, spoofed content, replaced source and copy errors never finalize",async () => {
  for (const [cause,expected] of [[{badSize:true},/upload_mismatch/],[{badPrefix:true},/invalid_media_content/],
    [{changed:true},/upload_changed/],[{copyError:true},/storage_unavailable/]]) {
    const {fake,seen}=storageFetch(cause);
    await assert.rejects(verifyAndSeal(env,record(),fake),expected);
    assert.ok(seen.length<4);
  }
  assert.equal(plausibleMedia("image/png",new Uint8Array(64)),false);
  assert.equal(plausibleMedia("text/html",probeBytes),false);
});
test("API requires explicit identity, authorization and durable ledger; guest or wrong artist cannot get grants",async () => {
  assert.throws(()=>createMediaApi({}),/requires/);
  let reserved = false, signed = false;
  const api = createMediaApi({
    authenticate: async req=>req.headers.get("authorization")==="Bearer valid"?{id:actorId}:null,
    authorize: async ({artistId:id})=>id===artistId,
    ledger:{reserve:async()=>{reserved=true;return true},find:async()=>null,commit:async()=>null},
    storage:{signUpload:async()=>{signed=true;return {uploadId:"fake"}}},
  });
  const request = (auth,artist=artistId,origin="https://showdownaus.com")=>new Request("https://showdownaus.com/api/media/uploads",{
    method:"POST",headers:{"content-type":"application/json",origin,...(auth?{authorization:auth}:{})},
    body:JSON.stringify({artistId:artist,kind:"mix",contentType:"audio/mpeg",bytes}),
  });
  assert.equal((await api({request:request(null),env})).status,401);
  assert.equal((await api({request:request("Bearer valid",actorId),env})).status,403);
  assert.equal((await api({request:request("Bearer valid",artistId,"https://evil.example"),env})).status,403);
  assert.equal(reserved,false); assert.equal(signed,false);
  assert.equal((await api({request:request("Bearer valid"),env})).status,201);
  assert.equal(reserved,true); assert.equal(signed,true);
});
test("completion and read require target authorization and durable committed receipt",async () => {
  const r=record();let entry={record:r,status:"pending",uploaderId:actorId}, n=0, admin=false;
  const receipt={mediaId:r.id,sealId:crypto.randomUUID(),bytes,contentType:r.contentType};
  const api=createMediaApi({
    authenticate:async()=>({id:actorId}),
    authorize:async()=>admin,
    ledger:{reserve:async()=>true,find:async()=>entry,commit:async()=>{entry={...entry,status:"ready",receipt};return receipt}},
    storage:{verifyAndSeal:async()=>{n++;return receipt},signRead:async()=>({url:"test"})},
  });
  const request=action=>new Request("https://showdownaus.com/api/media/"+r.id+"/"+action,{method:"POST",headers:{authorization:"Bearer valid"}});
  assert.equal((await api({request:request("complete"),env})).status,404);
  assert.equal(n,0);
  admin=true;
  assert.equal((await api({request:request("read"),env})).status,409);
  assert.equal((await api({request:request("complete"),env})).status,200);
  assert.equal((await api({request:request("complete"),env})).status,200);
  assert.equal(n,1);
  assert.equal((await api({request:request("read"),env})).status,200);
  admin=false;
  assert.equal((await api({request:request("read"),env})).status,404);
});
test("reserve quota denial never issues a signed upload",async () => {
  let signed=false;
  const api=createMediaApi({
    authenticate:async()=>({id:actorId}),authorize:async()=>true,
    ledger:{reserve:async()=>false,find:async()=>null,commit:async()=>null},
    storage:{signUpload:async()=>{signed=true;return {}}},
  });
  const request=new Request("https://showdownaus.com/api/media/uploads",{method:"POST",headers:{
    authorization:"Bearer valid","content-type":"application/json"},body:JSON.stringify({
    artistId,kind:"mix",contentType:"audio/mpeg",bytes})});
  assert.equal((await api({request,env})).status,429);
  assert.equal(signed,false);
});
test("invalid or oversized request cannot reserve objects",async () => {
  let reserved=false;
  const api=createMediaApi({
    authenticate:async()=>({id:actorId}),authorize:async()=>true,
    ledger:{reserve:async()=>{reserved=true;return true},find:async()=>null,commit:async()=>null},
  });
  const request=new Request("https://showdownaus.com/api/media/uploads",{method:"POST",headers:{
    authorization:"Bearer valid","content-type":"application/json"},body:"x".repeat(4097)});
  assert.equal((await api({request,env})).status,400);
  assert.equal(reserved,false);
});
test("browser refuses invalid destination, mismatched length and expired grant before XHR",async () => {
  const {uploadFileToR2}=await import("../public/media-upload.js");
  const f=new Blob([new Uint8Array(bytes)],{type:"audio/mpeg"});
  const g=await signUpload(env,record());
  await assert.rejects(uploadFileToR2(f,{...g,url:"https://evil.example/file"}),/Invalid upload destination/);
  await assert.rejects(uploadFileToR2(f,{...g,bytes:bytes+1}),/Invalid or expired/);
  await assert.rejects(uploadFileToR2(f,{...g,expiresAt:Date.now()-1}),/Invalid or expired/);
  await assert.rejects(uploadFileToR2(f,g,{signal:AbortSignal.abort()}),{name:"AbortError"});
});
test("browser uploads a file directly and exposes progress without setting forbidden headers",async () => {
  const {uploadFileToR2}=await import("../public/media-upload.js");
  const f=new Blob([new Uint8Array(bytes)],{type:"audio/mpeg"});
  const g=await signUpload(env,record());
  let sent;
  class XHR {
    upload={}; headers={};
    open(method,url){assert.equal(method,"PUT");assert.equal(url,g.url);}
    setRequestHeader(k,v){this.headers[k]=v;}
    send(file) {
      sent=file;
      assert.deepEqual(this.headers,{"Content-Type":"audio/mpeg"});
      assert.equal(this.withCredentials,false);
      this.upload.onprogress({loaded:64});this.status=200;this.onload();
    }
  }
  globalThis.XMLHttpRequest=XHR;
  try {
    const progress=[];await uploadFileToR2(f,g,{onProgress:x=>progress.push(x)});
    assert.equal(sent,f);assert.deepEqual(progress,[{loaded:64,total:128}]);
  } finally {delete globalThis.XMLHttpRequest;}
});
