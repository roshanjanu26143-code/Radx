"""End-to-end check against the local stack (up.sh): real gateway program, real RTSP stream, real person detection.
   python flow.py <model.onnx>      needs the gateway's Python packages
   With RADX_SCENE_WEIGHTS (weights file, see radx_safety/scene.py) and FIRE_PICTURE (any photo of a fire) it also checks fire detection."""
import base64, json, os, signal, subprocess, sys, time, urllib.request, urllib.error, tempfile
from pathlib import Path
here = Path(__file__).resolve().parent
sys.path[:0] = [str(here.parents[3] / "safety-gateway"), str(here.parents[3] / "safety-gateway" / "tests")]
from test_gateway import seal
from radx_safety.state import State
W, URL = Path(os.environ.get("WORK", "/tmp/safety-e2e")), "http://127.0.0.1:54321"
ANON = (W / "anon").read_text()

def http(method, path, body=None, token=ANON, raw=False):
    r = urllib.request.Request(URL + path if path.startswith("/") else path, json.dumps(body).encode() if body is not None else None, {"apikey": ANON, "Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(r, timeout=20) as s: data = s.read(); return data if raw else (json.loads(data) if data else None)
    except urllib.error.HTTPError as e: raise RuntimeError(f"{e.code} {e.read().decode()[:300]}") from None
def login(email): return http("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": "test-password"})["access_token"]
def rpc(tok, fn, **a): return http("POST", f"/rest/v1/rpc/{fn}", {"p_school_id": "SA", **a}, tok)
def until(what, f, seconds):
    end, v = time.time() + seconds, None
    while time.time() < end:
        v = f()
        if v: print("ok", what, f"({seconds - (end - time.time()):.1f}s)"); return v
        time.sleep(0.4)
    raise SystemExit(f"FAIL {what}")
def ok(v, what): print("ok", what) if v else sys.exit(f"FAIL {what}")
def refused(f, what):
    try: f()
    except RuntimeError as e: print("ok", what, "->", str(e)[:70]); return
    sys.exit(f"FAIL {what}")

admin, office, other = login("admin@a.test"), login("office@a.test"), login("admin@b.test")
FIRE = os.environ.get("FIRE_PICTURE") if os.environ.get("RADX_SCENE_WEIGHTS") else None
state = Path(tempfile.mkdtemp()); env = {**os.environ, "RADX_SCENE": "on" if FIRE else "off", "RADX_MODEL": sys.argv[1], "RADX_CLOUD": URL + "/functions/v1/safety-gateway"}
gw = lambda *a, **k: subprocess.Popen([sys.executable, "-m", "radx_safety", "--state", str(state), *a], cwd=here.parents[3] / "safety-gateway", env=env, stdout=open(W / "gateway.log", "a"), stderr=subprocess.STDOUT)
rpc(admin, "safety_accept_notice", p_confirmations=["signs", "notice", "private_spaces", "human_review", "legal_review"])
pair = rpc(admin, "safety_pair_gateway", p_name="Office computer")
ok(gw("pair", "AAAAA-AAAAA-AAAAA-AAAAA").wait() == 1, "a wrong pairing code is refused")
ok(gw("pair", pair["code"]).wait() == 0, "gateway paired with the code from the screen")
run = gw("run"); st = State(state)
g = until("gateway online with its real abilities", lambda: next((g for g in rpc(admin, "safety_cameras")["gateways"] if "restricted_entry" in g["capabilities"]), None), 60)
ok(("smoke_indicator" in g["capabilities"]) == bool(FIRE), "smoke detection is claimed only with the picture model")
cam = {"host": "127.0.0.1", "port": 8554, "path": "/campus", "username": "viewer", "password": "cam-p@ss"}
def test(d):
    c = rpc(admin, "safety_test_connection", p_gateway_id=g["id"], p_kind="rtsp", p_channel=None, p_sealed=seal(st, d))
    return until("connection test answered", lambda: (lambda r: r["status"] == "done" and r["result"])(rpc(admin, "safety_command_result", p_command_id=c)), 25)
ok(test({**cam, "password": "wrong"}) == {"ok": False, "code": "auth_failed"}, "wrong password explained")
ok(test({**cam, "path": "/nothing"})["code"] == "no_stream", "wrong path explained")
ok(test({**cam, "port": 1})["code"] == "unreachable", "unreachable camera explained")
r = test(cam); ok(r["ok"] and r["width"] == 768, f"working camera: {r}")
conn = rpc(admin, "safety_save_connection", p_connection={"gateway_id": g["id"], "kind": "rtsp", "label": "Walkway", "sealed": seal(st, cam)})["id"]
c = rpc(admin, "safety_save_camera", p_camera={"code": "CAM-012", "name": "Main walkway", "connection_id": conn, "ai_enabled": True})["id"]
rpc(admin, "safety_save_zone", p_camera_id=c, p_zone={"name": "Whole view", "kind": "restricted", "polygon": [[0, 0], [1, 0], [1, 1], [0, 1]]})
one = lambda: next(x for x in rpc(admin, "safety_cameras")["cameras"] if x["id"] == c)
until("camera online and AI running", lambda: one()["status"] == "online" and one()["ai_status"] == "running", 30)
a = until("real person in the restricted area raises the warning", lambda: next(iter(rpc(office, "safety_active_alerts")), None), 30)
ok(a["title"] == "Person in a restricted area" and a["camera_code"] == "CAM-012" and not a["is_simulated"], "warning names the camera")
d = lambda: rpc(admin, "safety_incident", p_incident_id=a["id"])
until("still picture and clip stored", lambda: {e["mime"] for e in d()["evidence"] if e["status"] == "stored"} == {"image/jpeg", "video/mp4"}, 40)
for e in d()["evidence"]:
    link = http("POST", "/functions/v1/safety-media", {"action": "evidence", "school_id": "SA", "evidence_id": e["id"]}, admin)["url"]
    data = http("GET", link.replace("http://127.0.0.1:54321/object", URL + "/storage/v1/object"), raw=True); (W / ("evidence." + e["mime"][-3:])).write_bytes(data)
    ok(data[:2] == b"\xff\xd8" or data[4:8] == b"ftyp", f"evidence opens: {e['mime']} {len(data)} bytes")
    refused(lambda: http("POST", "/functions/v1/safety-media", {"action": "evidence", "school_id": "SA", "evidence_id": e["id"]}, office), "staff cannot open it")
    refused(lambda: http("POST", "/functions/v1/safety-media", {"action": "evidence", "school_id": "SB", "evidence_id": e["id"]}, other), "another school cannot open it")
refused(lambda: http("POST", "/functions/v1/safety-gateway", {"action": "config"}, admin), "a signed-in user is not a gateway")
rpc(admin, "safety_view_start", p_camera_ids=[c])
f = until("live picture arrives", lambda: rpc(admin, "safety_view_frames", p_camera_ids=[c]).get(c), 12); (W / "live.jpg").write_bytes(base64.b64decode(f["jpeg"]))
until("and keeps changing", lambda: rpc(admin, "safety_view_frames", p_camera_ids=[c], p_after={c: f["at"]}).get(c), 5)
rpc(admin, "safety_view_stop", p_camera_ids=[c])
sec = subprocess.run(["psql", "-d", "safety_e2e", "-Atc", "select decrypted_secret from vault.decrypted_secrets where name='safety_worker_secret'"], capture_output=True, text=True).stdout.strip()
def worker(s): 
    q = urllib.request.Request(URL + "/functions/v1/safety-worker", b"{}", {"x-safety-worker-secret": s, "Content-Type": "application/json"}); return json.load(urllib.request.urlopen(q))
try: worker("bad"); sys.exit("FAIL worker open")
except urllib.error.HTTPError as e: ok(e.code == 403, "delivery worker refuses strangers")
print("ok delivery worker", worker(sec))
email = [x for n in d()["deliveries"] for x in n["channels"] if x["channel"] == "email"]
if FIRE:
    cast = subprocess.Popen(["ffmpeg", "-nostdin", "-loglevel", "quiet", "-re", "-loop", "1", "-i", FIRE, "-an", "-vf", "scale=640:-2", "-r", "8", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-g", "8", "-f", "rtsp", "-rtsp_transport", "tcp", "rtsp://127.0.0.1:8554/fire"])
    try:
        conn2 = rpc(admin, "safety_save_connection", p_connection={"gateway_id": g["id"], "kind": "rtsp", "label": "Lab", "sealed": seal(st, {**cam, "path": "/fire"})})["id"]
        rpc(admin, "safety_save_camera", p_camera={"code": "CAM-013", "name": "Laboratory", "connection_id": conn2, "ai_enabled": True})
        a2 = until("a fire in front of the camera raises the warning", lambda: next((x for x in rpc(office, "safety_active_alerts") if x["camera_code"] == "CAM-013"), None), 40)
        ok(a2["title"] == "Possible fire" and a2["priority"] == "critical", "warning says possible fire, critical")
        ok(not any(x["title"] in ("Possible fire", "Possible smoke") and x["camera_code"] == "CAM-012" for x in rpc(office, "safety_active_alerts")), "and the camera without fire says nothing of it")
    finally:
        cast.kill()
if "--keep" in sys.argv: print("gateway left running", run.pid); sys.exit()
run.send_signal(signal.SIGTERM); run.wait(15); log = (W / "gateway.log").read_text()
ok("cam-p" not in log and "rtsp://" not in log and "viewer" not in log, "no address or password in the gateway log")
ok("Traceback" not in log and "ERROR" not in log, "gateway log is clean")
print("END-TO-END PASSED")
