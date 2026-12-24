import base64
import json
import os
import pickle
import socketserver
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import numpy as np
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from radx_safety import connect, rules, scene
from radx_safety.app import Gateway, test_connection as try_connection
from radx_safety.cloud import Cloud, CloudError
from radx_safety.detect import BAG, PERSON, Box, Detector
from radx_safety.state import State

FRAME = np.zeros((720, 1280, 3), np.uint8)
NOON = 1_766_385_000.0   # Monday 22 December 2025, 12:00 in India


def seal(state, details):
    """The same steps the Admin's browser does (src/features/campus-safety/seal.ts)."""
    key, iv = AESGCM.generate_key(256), os.urandom(12)
    pub = serialization.load_der_public_key(base64.b64decode(state.public_key))
    b64 = lambda b: base64.b64encode(b).decode()
    return {"key": b64(pub.encrypt(key, padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None))), "iv": b64(iv), "data": b64(AESGCM(key).encrypt(iv, json.dumps(details).encode(), None))}


def rule(key, **over):
    return {"category_key": key, "min_confidence": 0.5, "persist_seconds": 2, "cooldown_seconds": 300, "threshold": None, "active_from": None, "active_until": None, "active_days": list(range(7)), **over}


def engine(*rs, zones=()):
    e = rules.CameraRules()
    e.configure(list(rs), list(zones), "Asia/Kolkata")
    return e


def person(x, y=300, w=80, h=200, score=0.9):
    return Box(PERSON, score, x, y, x + w, y + h)


def play(e, scene, seconds, start=NOON, fps=4, frame=FRAME):
    out = []
    for i in range(int(seconds * fps)):
        t = i / fps
        out += e.process(frame(t) if callable(frame) else frame, scene(t), start + t)
    return out


# ---- rules
ZONE = {"kind": "restricted", "polygon": [[0.5, 0], [1, 0], [1, 1], [0.5, 1]]}


def test_restricted_area_needs_persistence_and_place():
    assert play(engine(rule("restricted_entry"), zones=[ZONE]), lambda t: [person(100)], 6) == []
    assert play(engine(rule("restricted_entry"), zones=[ZONE]), lambda t: [person(900)] if t < 1 else [], 6) == []
    ev = play(engine(rule("restricted_entry"), zones=[ZONE]), lambda t: [person(900)], 6)
    assert [e["category"] for e in ev] == ["restricted_entry"] and ev[0]["persisted_seconds"] >= 2


def test_low_confidence_raises_nothing():
    assert play(engine(rule("restricted_entry"), zones=[ZONE]), lambda t: [person(900, score=0.4)], 6) == []


def test_ignored_area():
    ignore = {"kind": "ignore", "polygon": ZONE["polygon"]}
    assert play(engine(rule("restricted_entry"), zones=[ZONE, ignore]), lambda t: [person(900)], 6) == []


def test_hours_cross_midnight():
    night = rule("after_hours_movement", active_from="20:00:00", active_until="05:30:00")
    assert play(engine(night), lambda t: [person(100)], 5) == []
    assert len(play(engine(night), lambda t: [person(100)], 5, start=NOON + 9 * 3600)) == 1
    monday_only = {**night, "active_days": [1]}
    assert rules.in_hours(monday_only, NOON + 14 * 3600, "Asia/Kolkata")            # Tuesday 02:00 belongs to Monday night
    assert not rules.in_hours(monday_only, NOON - 10 * 3600, "Asia/Kolkata")        # Monday 02:00 belongs to Sunday night


def test_crowd_threshold():
    r = rule("crowd_gathering", threshold=5)
    assert play(engine(r), lambda t: [person(i * 150) for i in range(4)], 5) == []
    assert len(play(engine(r), lambda t: [person(i * 150) for i in range(5)], 5)) == 1


def test_unattended_bag_only_without_owner():
    bag = Box(BAG, 0.8, 600, 450, 660, 500)
    r = rule("unattended_object", persist_seconds=5)
    assert play(engine(r), lambda t: [bag, person(620)], 12) == []
    assert play(engine(r), lambda t: [bag] if t < 3 else [bag, person(620)], 12) == []
    assert len(play(engine(r), lambda t: [bag, person(620)] if t < 3 else [bag], 12)) == 1


def test_fall_and_help():
    e = engine(rule("fall_detected", persist_seconds=1), rule("assistance_needed", persist_seconds=5))
    ev = play(e, lambda t: [person(500)] if t < 3 else [Box(PERSON, 0.8, 440, 430, 640, 500)], 12)
    assert {x["category"] for x in ev} == {"fall_detected", "assistance_needed"}
    assert play(engine(rule("fall_detected")), lambda t: [person(500)], 10) == []


class LooksLike:
    """Stands in for the picture model: says how much the area looks like a fight."""
    finds = frozenset({"smoke_indicator", "fire_indicator"})

    def __init__(self, likeness):
        self.likeness, self.asked = likeness, 0
        heads = np.load(scene.HERE / "scene_heads.npz")
        self.heads = {k: heads[k] for k in heads.files}

    def fight_likeness(self, frame, area):
        self.asked += 1
        return self.likeness

    altercation = scene.Scene.altercation


def struggle(t):
    texture = np.random.default_rng(1).integers(0, 255, (60, 60, 3), np.uint8).repeat(5, 0).repeat(5, 1)
    f = FRAME.copy()
    dx, half = int(35 * np.sin(t * 2 * np.pi * 1.2)), 150
    f[250:550, 430 + dx:430 + dx + half] = texture[:, :half]        # two halves moving against each other
    f[250:550, 580 - dx:580 - dx + half] = texture[:, half:]
    return f


def fights(likeness, scene_at, seconds=6, frame=struggle, **over):
    e = engine(rule("physical_altercation", persist_seconds=1, min_confidence=0.7, **over))
    e.scene = LooksLike(likeness)
    return play(e, scene_at, seconds, frame=frame), e.scene.asked


def test_altercation_needs_the_look_and_two_people():
    pair = lambda t: [person(500), person(570)]
    found, asked = fights(5.0, pair)
    assert len(found) == 1 and asked <= 13                                   # looks twice a second, not at every picture
    assert fights(-3.0, pair, frame=FRAME)[0] == []                          # standing close together
    assert fights(5.0, lambda t: [person(500)])[0] == []                     # one person alone
    e = engine(rule("physical_altercation", persist_seconds=1))
    assert play(e, pair, 6, frame=struggle) == []                            # without the picture model nothing is claimed


def test_group_needs_enough_people_near():
    r = dict(persist_seconds=1, min_confidence=0.7, threshold=4)
    for places, n in (((420, 500, 570, 650), 1), ((500, 570, 1100, 1190), 0)):
        e = engine(rule("group_confrontation", **r))
        e.scene = LooksLike(5.0)
        assert len(play(e, lambda t: [person(x) for x in places], 6, frame=struggle)) == n


def test_weights_file_with_a_program_inside_is_refused(tmp_path):
    f = tmp_path / "x.pt"
    f.write_bytes(pickle.dumps(os.system))
    with pytest.raises(pickle.UnpicklingError):
        scene.read_weights(f)


def test_wrong_download_is_refused_and_removed(tmp_path, monkeypatch):
    other = tmp_path / "other.pt"
    other.write_bytes(b"something else")
    monkeypatch.setenv("RADX_SCENE_WEIGHTS", str(other))
    with pytest.raises(RuntimeError):
        scene.fetch_scene(tmp_path)
    assert sorted(p.name for p in (tmp_path / "scene").iterdir()) == ["scene.onnx"]


@pytest.mark.skipif(not os.environ.get("RADX_SCENE_WEIGHTS"), reason="needs the 600 MB weights file")
def test_real_picture_model(tmp_path):
    s = scene.Scene(scene.fetch_scene(tmp_path))
    assert (tmp_path / "scene" / "scene_weights.bin").stat().st_size > 300_000_000 and not (tmp_path / "scene" / "download.pt").exists()
    v = s.numbers([FRAME[:224, :224], FRAME[:224, :224]])
    assert v.shape == (2, 512) and np.allclose(np.linalg.norm(v, axis=1), 1, atol=1e-4)
    scores = s.smoke_fire(FRAME)
    assert set(scores) == set(s.finds) and max(scores.values()) < 0.8         # a grey picture is not a fire


def test_long_condition_is_one_event_then_reminders():
    ev = play(engine(rule("restricted_entry"), zones=[ZONE]), lambda t: [person(900)], 130)
    assert len(ev) == 3 and [e["first"] for e in ev] == [True, False, False] and len({e["uid"] for e in ev}) == 3


def test_scene_model_score_uses_the_rule():
    e = engine(rule("smoke_indicator", min_confidence=0.6))
    assert [x["category"] for i in range(16) for x in e.process(FRAME, [], NOON + i / 4, {"smoke_indicator": 0.8})] == ["smoke_indicator"]
    e = engine(rule("smoke_indicator", min_confidence=0.6))
    assert [x for i in range(16) for x in e.process(FRAME, [], NOON + i / 4, {"smoke_indicator": 0.4})] == []


# ---- state
def test_sealed_details_open_only_here(tmp_path):
    a, b = State(tmp_path / "a"), State(tmp_path / "b")
    s = seal(a, {"host": "10.0.0.4", "password": "p@ss"})
    assert a.unseal(s)["password"] == "p@ss"
    with pytest.raises(Exception):
        b.unseal(s)
    if os.name != "nt":  # Windows has no such mode: there the installer closes the folder, and the install check looks at its rights
        assert (tmp_path / "a" / "gateway.key").stat().st_mode & 0o077 == 0


def test_waiting_list_survives_restart_and_is_encrypted(tmp_path):
    s = State(tmp_path)
    s.put("evidence", {"incident_id": "i"}, b"secret picture" * 10)
    assert all(b"secret picture" not in f.read_bytes() for f in tmp_path.rglob("*") if f.is_file())
    item = State(tmp_path).due()[0]
    assert s.read_file(item["file"]) == b"secret picture" * 10
    s.done(item)
    assert s.waiting() == 0 and not list((tmp_path / "waiting").iterdir())


# ---- connectors
@pytest.mark.parametrize("d", [{"host": "10.0.0.1/../x"}, {"host": "a b"}, {"host": ""}, {"host": "h", "port": 99999}, {"host": "h", "path": "/x\r\nEvil: 1"}])
def test_bad_details_refused(d):
    with pytest.raises(connect.ConnectError) as e:
        connect.resolve("rtsp", d, None)
    assert e.value.code == "bad_details"


def test_addresses():
    a = connect.resolve("rtsp", {"host": "10.0.0.4", "path": "live", "username": "ad:min", "password": "p@/ss"}, None)
    assert connect.url_of(a) == "rtsp://ad%3Amin:p%40%2Fss@10.0.0.4:554/live"
    assert connect.resolve("nvr", {"host": "10.0.0.4", "path": "/ch/{channel}/sub"}, 7)["path"] == "/ch/7/sub"
    with pytest.raises(connect.ConnectError):
        connect.resolve("nvr", {"host": "10.0.0.4", "path": "/ch/{channel}"}, None)
    with pytest.raises(connect.ConnectError):
        connect.resolve("magic", {"host": "10.0.0.4"}, None)


class FakeOnvif(BaseHTTPRequestHandler):
    def log_message(self, *a): ...

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        wrap = lambda x: f'<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:t="http://www.onvif.org/ver10/schema"><s:Body>{x}</s:Body></s:Envelope>'
        status = 200
        if "GetSystemDateAndTime" in body:
            out = "<R><t:UTCDateTime><t:Time><t:Hour>1</t:Hour><t:Minute>2</t:Minute><t:Second>3</t:Second></t:Time><t:Date><t:Year>2020</t:Year><t:Month>1</t:Month><t:Day>1</t:Day></t:Date></t:UTCDateTime></R>"
        elif "<Username>admin</Username>" not in body or "2020-01-01T01:0" not in body:
            status, out = 400, "<s:Fault><s:Code>NotAuthorized</s:Code></s:Fault>"
        elif "GetDeviceInformation" in body:
            out = "<R><t:Manufacturer>TestMaker</t:Manufacturer><t:Model>T1</t:Model></R>"
        elif "GetCapabilities" in body:
            out = "<R><t:Media><t:XAddr>http://192.0.2.9/onvif/media2</t:XAddr></t:Media></R>"
        elif "GetProfiles" in body:
            prof = lambda tok, src, w: f'<t:Profiles token="{tok}"><t:VideoSourceConfiguration><t:SourceToken>{src}</t:SourceToken></t:VideoSourceConfiguration><t:VideoEncoderConfiguration><t:Encoding>H264</t:Encoding><t:Resolution><t:Width>{w}</t:Width><t:Height>9</t:Height></t:Resolution></t:VideoEncoderConfiguration></t:Profiles>'
            out = prof("main1", "s1", 2560) + prof("sub1", "s1", 704) + prof("main2", "s2", 1920)
        else:
            token = body.split("<ProfileToken>")[1].split("<")[0]
            out = f"<R><t:Uri>rtsp://192.0.2.9:8554/{token}?a=1&amp;b=2</t:Uri></R>"
        data = wrap(out).encode()
        self.send_response(status), self.send_header("Content-Length", str(len(data))), self.end_headers(), self.wfile.write(data)


@pytest.fixture
def onvif_server():
    s = HTTPServer(("127.0.0.1", 0), FakeOnvif)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield s.server_port
    s.shutdown()


def test_onvif_discovery(onvif_server):
    d = {"host": "127.0.0.1", "port": onvif_server, "username": "admin", "password": "x"}
    a = connect.resolve("onvif", d, None)
    assert (a["host"], a["port"], a["path"]) == ("127.0.0.1", 8554, "/sub1?a=1&b=2")     # small stream, and never another host
    assert connect.resolve("onvif", d, 2)["path"].startswith("/main2")
    for bad, code in (({**d, "username": "who"}, "auth_failed"), ({**d, "port": 1}, "unreachable")):
        with pytest.raises(connect.ConnectError) as e:
            connect.resolve("onvif", bad, None)
        assert e.value.code == code
    with pytest.raises(connect.ConnectError):
        connect.resolve("onvif", d, 3)


@pytest.mark.parametrize("answer,code", [("401 Unauthorized", "auth_failed"), ("404 Not Found", "no_stream"), ("500 Oops", "not_supported")])
def test_probe_says_why(answer, code):
    class H(socketserver.BaseRequestHandler):
        def handle(self):
            while self.request.recv(4096):
                self.request.sendall(f'RTSP/1.0 {answer}\r\nWWW-Authenticate: Digest realm="r", nonce="n"\r\n\r\n'.encode())
    with socketserver.ThreadingTCPServer(("127.0.0.1", 0), H) as s:
        threading.Thread(target=s.serve_forever, daemon=True).start()
        with pytest.raises(connect.ConnectError) as e:
            connect.probe({"scheme": "rtsp", "host": "127.0.0.1", "port": s.server_address[1], "path": "/x", "user": "u", "password": "p"})
        s.shutdown()
    assert e.value.code == code


def test_connection_test_returns_no_details(tmp_path):
    s = State(tmp_path)
    r = try_connection(s, {"kind": "rtsp", "channel": None, "sealed": seal(s, {"host": "127.0.0.1", "port": 1, "username": "u", "password": "topsecret"})})
    assert r == {"ok": False, "code": "unreachable"}


# ---- gateway without internet
class FlakyCloud:
    def __init__(self):
        self.online, self.calls, self.uploads = False, [], []

    def call(self, action, **body):
        if not self.online:
            raise CloudError("no_internet", True)
        self.calls.append((action, body))
        return {"event": {"outcome": "incident", "incident_id": "inc", "want_evidence": True}, "evidence": {"id": "e", "upload_url": "u"}, "evidence_done": {}}[action]

    def upload(self, url, data, mime):
        self.uploads.append((mime, data))


def test_events_wait_for_the_internet(tmp_path):
    cloud = FlakyCloud()
    g = Gateway(State(tmp_path), cloud, Detector())
    g.state.put("event", {"uid": "one"}, b"picture")
    assert g.flush() == 0 and g.state.waiting() == 1
    cloud.online = True
    g.state._db.execute("update outbox set next = 0")
    g.flush(), g.flush()
    assert [c[0] for c in cloud.calls] == ["event", "evidence", "evidence_done"] and cloud.uploads == [("image/jpeg", b"picture")] and g.state.waiting() == 0


class Feed:
    """A camera that always has a new picture."""
    status, code, buffer = "online", None, ()

    def __init__(self, moving):
        self.moving, self.t0 = moving, time.time()

    @property
    def number(self):
        return int((time.time() - self.t0) * 15)

    @property
    def frame(self):
        f = FRAME.copy()
        if self.moving:
            x = self.number * 40 % 1000
            f[200:500, x:x + 150] = 200
        return f

    frame_at = property(lambda self: time.time())


def test_busy_cameras_share_the_time_and_quiet_ones_wait(tmp_path):
    looked = {"a": 0, "b": 0, "quiet": 0}
    g = Gateway(State(tmp_path), None, Detector())
    g.detector.finds = frozenset({PERSON})
    for cid in looked:
        g.setups[cid], g.cameras[cid] = {"ai": True, "code": cid}, Feed(cid != "quiet")
        g.rules[cid] = rules.CameraRules()
        g.rules[cid].process = lambda *a, cid=cid: looked.__setitem__(cid, looked[cid] + 1) or []
    threads = [threading.Thread(target=g._look, daemon=True) for _ in range(2)]
    for t in threads:
        t.start()
    time.sleep(3)
    g.stop.set()
    for t in threads:
        t.join(2)
    assert 8 <= looked["a"] <= 13 and 8 <= looked["b"] <= 13      # about 4 a second each
    assert 2 <= looked["quiet"] <= 4                               # about once a second
    assert g.lag < 0.5 and not g.busy


def test_no_detector_claims_nothing(tmp_path):
    assert Gateway(State(tmp_path), FlakyCloud(), Detector()).capabilities == []


def test_cloud_address_must_be_https():
    with pytest.raises(ValueError):
        Cloud("http://example.com/x")
