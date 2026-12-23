"""The running gateway: keeps cameras connected, checks pictures, reports to Acadamix, survives lost internet."""
import base64
import hashlib
import json
import logging
import queue
import threading
import time
from datetime import datetime, timezone

import cv2

from . import __version__, rules, video
from .cloud import Cloud, CloudError
from .connect import ConnectError, _sources, onvif_info, resolve
from .detect import BAG, PERSON, Detector, SceneModel
from .state import State

log = logging.getLogger("radx-safety")
HEARTBEAT = 5
AI_FPS = 4          # per camera; fewer when the computer is slow
SCENE_EVERY = 1.0


class Gateway:
    def __init__(self, state: State, cloud: Cloud, detector: Detector, heartbeat: float = HEARTBEAT, scene=None):
        self.state, self.cloud, self.detector, self.heartbeat, self.scene = state, cloud, detector, heartbeat, scene
        self.config: dict = {"hash": None, "cameras": [], "evidence": {}, "timezone": "Asia/Kolkata"}
        self.cameras: dict[str, video.Camera] = {}
        self.setups: dict[str, dict] = {}
        self.rules: dict[str, rules.CameraRules] = {}
        self.watching: set[str] = set()
        self.checked: dict[str, float] = {}       # last time AI looked at this camera
        self.processed: dict[str, float] = {}     # seconds of video checked since the last report
        self.scenes = self._load_scenes()
        self.stop = threading.Event()
        self._changed = threading.Lock()
        self._work: queue.Queue = queue.Queue(maxsize=50)

    def _load_scenes(self) -> dict[str, SceneModel]:
        out, folder = {}, self.state.dir / "models"
        for path in sorted(folder.glob("*.json")) if folder.exists() else []:
            try:
                m = SceneModel(folder, json.loads(path.read_text()))
                out[m.category] = m
            except Exception as e:
                log.error("model %s not loaded: %s", path.name, type(e).__name__)
        return out

    @property
    def capabilities(self) -> list[str]:
        """Only what this gateway can really do right now."""
        out = set(self.scenes)
        if self.scene:
            out |= self.scene.finds
        if PERSON in self.detector.finds:
            out |= rules.STANDARD | rules.EXPERIMENTAL
            if self.scene:
                out |= rules.WITH_SCENE
        if BAG in self.detector.finds:
            out |= rules.WITH_BAGS
        return sorted(out)

    # ---- set-up from Acadamix
    def apply(self, config: dict) -> None:
        with self._changed:
            wanted = {c["id"]: c for c in config["cameras"]}
            for cid in list(self.cameras):
                old, new = self.setups[cid], wanted.get(cid)
                if new is None or (old["connection"], old["channel"]) != (new["connection"], new["channel"]):
                    self.cameras.pop(cid).stop()
                    self.rules.pop(cid, None)
            for cid, c in wanted.items():
                self.setups[cid] = c
                self.rules.setdefault(cid, rules.CameraRules(scene=self.scene)).configure(c["rules"], c["zones"], config["timezone"])
                if cid not in self.cameras:
                    cam = self.cameras[cid] = video.Camera(cid, lambda c=c: resolve(c["connection"]["kind"], self.state.unseal(c["connection"]["sealed"]), c["channel"]))
                    cam.start()
            self.config = config
        log.info("set-up received: %d cameras, %s", len(wanted), config.get("reason") or "active")

    def report(self) -> dict:
        now, cams = time.time(), []
        for cid, cam in list(self.cameras.items()):
            running = self.setups[cid]["ai"] and bool(self.capabilities) and now - self.checked.get(cid, 0) < 15
            seconds = self.processed.get(cid, 0.0)
            self.processed[cid] = seconds - int(seconds)
            cams.append({"id": cid, "status": cam.status, "code": cam.code, "ai": "running" if running else "stopped", "recording": "unknown", "processed_seconds": int(seconds)})
        return {"version": __version__, "capabilities": self.capabilities, "engine": {"detector": self.detector.name, "models": sorted(self.scenes) + (["openclip-vit-b-32"] if self.scene else []), "waiting": self.state.waiting()}, "cameras": cams}

    def beat(self) -> None:
        report = self.report()
        try:
            answer = self.cloud.call("heartbeat", report=report)
        except CloudError:
            for c in report["cameras"]:
                self.processed[c["id"]] = self.processed.get(c["id"], 0) + c["processed_seconds"]
            raise
        self.watching = set(answer["watching"])
        for command in answer["commands"]:
            threading.Thread(target=self._command, args=(command,), daemon=True).start()
        if answer["hash"] != self.config["hash"]:
            self.apply(self.cloud.call("config"))

    def _command(self, command: dict) -> None:
        result = test_connection(self.state, command["payload"]) if command["kind"] == "test_connection" else {"ok": False, "code": "not_supported"}
        try:
            self.cloud.call("command_done", id=command["id"], result=result)
        except CloudError as e:
            log.warning("test result not sent: %s", e.code)

    def _heart(self) -> None:
        while not self.stop.is_set():
            try:
                self.beat()
            except CloudError as e:
                log.warning("Acadamix not reached: %s", e.code)
                if e.code in ("gateway_unauthorised", "school_suspended"):
                    self.apply({**self.config, "hash": None, "cameras": [], "reason": e.code})   # removed in Acadamix: stop looking
            except Exception as e:
                log.error("heartbeat failed: %s", type(e).__name__)
            self.stop.wait(self.heartbeat)

    # ---- pictures
    def _look(self) -> None:
        scene_at: dict[str, float] = {}
        scene_last: dict[str, dict] = {}
        number: dict[str, int] = {}
        while not self.stop.is_set():
            started, busy = time.time(), False
            for cid, cam in list(self.cameras.items()):
                setup, frame, at = self.setups[cid], cam.frame, cam.frame_at
                if not setup["ai"] or not self.capabilities or frame is None or cam.number == number.get(cid):
                    continue
                number[cid], busy = cam.number, True
                try:
                    boxes = self.detector.find(frame)
                    if time.time() - scene_at.get(cid, 0) >= SCENE_EVERY:
                        scene_at[cid] = time.time()
                        wanted = self.rules[cid].rules
                        scene_last[cid] = self.scene.smoke_fire(frame) if self.scene and self.scene.finds & wanted.keys() else {}
                        scene_last[cid] |= {k: m.score(frame) for k, m in self.scenes.items() if k in wanted}    # a school's own model goes first
                    events = self.rules[cid].process(frame, boxes, at, scene_last.get(cid))
                except Exception as e:
                    log.error("picture check failed: %s", type(e).__name__)
                    continue
                now, last = time.time(), self.checked.get(cid, 0)
                self.processed[cid] = self.processed.get(cid, 0) + min(now - last, 2) if last else 0
                self.checked[cid] = now
                for e in events:
                    self._found(cid, cam, frame, e)
            self.stop.wait(max(0.0 if busy else 0.05, 1 / AI_FPS - (time.time() - started)))

    def _found(self, cid: str, cam: video.Camera, frame, e: dict) -> None:
        where, still = e.pop("box"), None
        if e.pop("first"):
            still = frame.copy()
            if where:
                cv2.rectangle(still, (int(where[0]), int(where[1])), (int(where[2]), int(where[3])), (0, 140, 255), max(2, still.shape[1] // 320))
            still = video.jpeg(still, 1280, 75)
        at = e["detected_at"]
        body = {**e, "camera_id": cid, "detected_at": datetime.fromtimestamp(at, timezone.utc).isoformat(), "detector": self.detector.name}
        log.info("possible %s on %s", e["category"], self.setups[cid]["code"])
        try:
            self._work.put_nowait((cid, cam, body, still, time.time()))
        except queue.Full:
            self.state.put("event", body)

    def _send_new(self) -> None:
        while not self.stop.is_set():
            try:
                cid, cam, body, still, at = self._work.get(timeout=1)
            except queue.Empty:
                continue
            try:
                self._after(self.cloud.call("event", event=body), cid, cam, still, at)
            except CloudError as e:
                if e.retry:
                    self.state.put("event", body, still)   # sent when the internet is back
                else:
                    log.warning("event refused: %s", e.code)
            except Exception as e:
                log.error("event not sent: %s", type(e).__name__)

    def _after(self, answer: dict, cid: str, cam: video.Camera, still: bytes | None, at: float) -> None:
        """Evidence is made only when Acadamix opened an incident and the school keeps evidence."""
        if answer.get("outcome") != "incident" or not answer.get("want_evidence"):
            return
        if still:
            self._evidence(answer["incident_id"], "image/jpeg", still)
        seconds = min(int(answer.get("evidence_seconds") or 10), 30)

        def later():
            self.stop.wait(max(0.0, at + seconds / 2 - time.time()))
            data = video.clip([p for t, p in list(cam.buffer) if at - seconds / 2 <= t <= at + seconds / 2])
            if data:
                self._evidence(answer["incident_id"], "video/mp4", data)
        threading.Thread(target=later, daemon=True).start()

    def _evidence(self, incident: str, mime: str, data: bytes) -> None:
        self.state.put("evidence", {"incident_id": incident, "mime": mime}, data)

    def flush(self) -> int:
        """Sends what waits on disk. Returns how many items left the list."""
        n = 0
        for item in self.state.due():
            try:
                if item["kind"] == "event":
                    answer = self.cloud.call("event", event=item["body"])
                    if item["file"] and answer.get("want_evidence"):
                        self._evidence(answer["incident_id"], "image/jpeg", self.state.read_file(item["file"]))
                else:
                    data = self.state.read_file(item["file"])
                    slot = self.cloud.call("evidence", **item["body"], bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                    if "refused" in slot:
                        log.warning("evidence not kept: %s", slot["refused"])
                    else:
                        self.cloud.upload(slot["upload_url"], data, item["body"]["mime"])
                        self.cloud.call("evidence_done", id=slot["id"])
                self.state.done(item)
                n += 1
            except CloudError as e:
                if not e.retry:
                    log.warning("%s dropped: %s", item["kind"], e.code)
                    self.state.done(item)
                    continue
                self.state.later(item)
                if e.code == "no_internet":
                    break
            except Exception as e:
                log.error("waiting item dropped: %s", type(e).__name__)
                self.state.done(item)
        return n

    def _flusher(self) -> None:
        while not self.stop.is_set():
            self.flush()
            self.stop.wait(1.5)

    def _live(self) -> None:
        """About one picture a second, only while an authorised person is watching."""
        sent: dict[str, float] = {}
        while not self.stop.is_set():
            for cid in list(self.watching):
                cam = self.cameras.get(cid)
                if cam and cam.frame is not None and cam.frame_at != sent.get(cid):
                    sent[cid] = cam.frame_at
                    try:
                        if not self.cloud.call("frame", camera_id=cid, jpeg=base64.b64encode(video.jpeg(cam.frame, 960, 60)).decode())["watched"]:
                            self.watching.discard(cid)
                    except CloudError:
                        pass
            self.stop.wait(0.8)

    def run(self) -> None:
        jobs = [threading.Thread(target=f, daemon=True, name=f.__name__) for f in (self._heart, self._look, self._send_new, self._flusher, self._live)]
        for j in jobs:
            j.start()
        self.stop.wait()
        for cam in self.cameras.values():
            cam.stop()


def test_connection(state: State, payload: dict) -> dict:
    """For the set-up wizard. Only facts and short codes go back, never an address or a raw error."""
    out: dict = {}
    try:
        details = state.unseal(payload["sealed"])
        if payload["kind"] == "onvif":
            info = onvif_info(details)
            out |= {"maker": info["maker"], "model": info["model"], "channels": list(range(1, len(_sources(info["profiles"])) + 1))}
        cap, _, facts = video.open_stream(resolve(payload["kind"], details, payload.get("channel")))
        cap.release()
        return {"ok": True, **facts, **out}
    except ConnectError as e:
        return {"ok": False, "code": e.code, **out}
    except Exception:
        return {"ok": False, "code": "bad_details", **out}
