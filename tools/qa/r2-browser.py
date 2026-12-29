"""Local synthetic browser smoke. No credentials, real R2 connection or participant data."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
import json, time, uuid, os

root = Path(__file__).resolve().parents[2] / "public"
class Server(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(root),**kwargs)
    def log_message(self,*args): pass
server=ThreadingHTTPServer(("127.0.0.1",0),Server)
Thread(target=server.serve_forever,daemon=True).start()
origin=f"http://127.0.0.1:{server.server_port}"
token="ab"*32
artists=[{"id":"fixture-alpha","name":"Fixture Alpha"},{"id":"fixture-beta","name":"Fixture Beta"}]
assets=[]
requests=[]
r2host="https://"+"a"*32+".r2.cloudflarestorage.com"
window={"opensAt":int(time.time()*1000)-1000,"closesAt":int(time.time()*1000)+600000}
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH","/usr/bin/chromium"),args=["--no-sandbox","--no-proxy-server"])
        for role,width in [("owner",1280),("artist",390)]:
            assets.clear(); errors=[]
            page=browser.new_page(viewport={"width":width,"height":900},timezone_id="Australia/Brisbane")
            page.on("pageerror",lambda e:errors.append(str(e)))
            def route_handler(route):
                req=route.request
                if req.url.startswith(origin+"/api/media/"):
                    op=req.url.split("/api/media/")[1];data=req.post_data_json
                    if role=="artist": assert req.headers.get("authorization")=="Bearer "+token
                    else: assert "authorization" not in req.headers
                    requests.append((role,op))
                    result={}
                    if op=="context":result={"role":role,"artists":artists if role=="owner" else artists[:1]}
                    elif op=="list":result={"artistId":data["artistId"],"artistName":"Fixture Alpha","mixOpen":True,"window":window,"assets":assets}
                    elif op=="uploads":
                        assert data["consent"] is True
                        media_id=str(uuid.uuid4()); now=int(time.time()*1000)
                        assets.insert(0,{"id":media_id,"kind":data["kind"],"contentType":data["contentType"],"bytes":data["bytes"],"status":"pending","createdAt":now,"expiresAt":now+600000,"uploader":"Artist" if role=="artist" else "Dene"})
                        result={"uploadId":media_id,"url":r2host+"/showdown-artist-media/staging/"+media_id+".jpg?X-Amz-Signature=fixture","method":"PUT","headers":{"Content-Type":data["contentType"]},"bytes":data["bytes"],"expiresAt":now+600000}
                    elif op.endswith("/complete"):
                        assets[0]["status"]="ready";result={"mediaId":assets[0]["id"],"status":"ready"}
                    elif op.endswith("/review"):assets[0]["status"]=data["status"];result={"ok":True}
                    elif op.endswith("/read"):
                        result={"url":r2host+"/showdown-artist-media/sealed/"+assets[0]["id"]+"/"+str(uuid.uuid4())+".jpg?X-Amz-Signature=fixture","expiresIn":900}
                    else:result={"ok":True}
                    route.fulfill(status=201 if op=="uploads" else 200,content_type="application/json",body=json.dumps(result))
                elif req.url.startswith(r2host):
                    assert "authorization" not in req.headers and "cookie" not in req.headers
                    headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, PUT, OPTIONS","Access-Control-Allow-Headers":"content-type"}
                    if req.method=="OPTIONS":route.fulfill(status=204,headers=headers)
                    elif req.method=="PUT":
                        assert req.post_data_buffer.startswith(b"\xff\xd8\xff")
                        route.fulfill(status=200,headers=headers,body="")
                    else:route.fulfill(status=200,headers=headers,content_type="image/jpeg",body=b"\xff\xd8\xff\xd9")
                elif req.url.startswith(origin+"/"):route.continue_()
                else:route.abort()
            page.route("**/*",route_handler)
            page.goto(origin+"/admin/media/"+("#review="+token if role=="artist" else "?artist=fixture-alpha"))
            page.locator("#workspace").wait_for(state="visible")
            assert token not in page.url
            assert page.locator("#artist").locator("option").count()==(2 if role=="owner" else 1)
            assert page.locator("#owner-window").is_visible()==(role=="owner")
            assert page.locator("#upload").is_disabled()
            page.locator("#file").set_input_files({"name":"fixture.jpg","mimeType":"image/jpeg","buffer":b"\xff\xd8\xff"+b"\x00"*64+b"\xff\xd9"})
            page.locator("#rights").check()
            assert page.locator("#upload").is_enabled()
            page.locator("#upload").click()
            page.get_by_text("Upload received for private review.").wait_for()
            page.get_by_text("ready",exact=True).wait_for()
            if role=="owner":
                page.get_by_role("button",name="Approve privately").click()
                page.get_by_text("approved",exact=True).wait_for()
            else:assert page.get_by_role("button",name="Approve privately").count()==0
            page.get_by_role("button",name="Preview",exact=True).click()
            page.locator("#preview").wait_for(state="visible")
            assert page.locator("#player img").count()==1
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"),"horizontal overflow"
            assert not errors,errors
            print("PASS",role,"direct upload, private preview, permissions and responsive layout")
            page.close()
        browser.close()
finally:server.shutdown()
