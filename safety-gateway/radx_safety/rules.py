"""From boxes to safety events: follow people for a moment, then apply the school's rules for this camera.

Standard rules (restricted area, hours, crowd, unattended bag) follow from where people are.
Experimental rules (altercation, confrontation, fall, sudden movement) are estimates from body shape and motion strength.
They will be wrong at times. That is why Acadamix only ever says "possible" and a person must check.
"""
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo

import cv2
import numpy as np

from .detect import BAG, PERSON, Box

STANDARD = {"restricted_entry", "after_hours_movement", "crowd_gathering", "unusual_occupancy"}
EXPERIMENTAL = {"crowd_movement", "physical_altercation", "group_confrontation", "fall_detected", "assistance_needed"}
WITH_BAGS = {"unattended_object"}
GAP = 1.5          # seconds a condition may drop out (somebody walks past the camera) without starting again
REPEAT = 60        # while something goes on, tell Acadamix again this often
MOTION_WIDTH = 320


def in_hours(rule: dict, at: float, tz: str) -> bool:
    now = datetime.fromtimestamp(at, ZoneInfo(tz))
    day, days = (now.weekday() + 1) % 7, rule.get("active_days") or list(range(7))   # 0 = Sunday, as in Acadamix
    if not rule.get("active_from"):
        return day in days
    t, a, b = now.strftime("%H:%M:%S"), rule["active_from"][:8], rule["active_until"][:8]
    if a <= b:
        return a <= t < b and day in days
    return (t >= a and day in days) or (t < b and (day - 1) % 7 in days)


def inside(point, polygon) -> bool:
    return cv2.pointPolygonTest(np.array(polygon, np.float32), (float(point[0]), float(point[1])), False) >= 0


def overlap(a: Box, b: Box) -> float:
    w, h = min(a.x2, b.x2) - max(a.x1, b.x1), min(a.y2, b.y2) - max(a.y1, b.y1)
    if w <= 0 or h <= 0:
        return 0.0
    return w * h / (a.w * a.h + b.w * b.h - w * h)


@dataclass
class Track:
    id: int
    box: Box
    first: float
    last: float
    seen: int = 1
    path: list = field(default_factory=list)     # (time, x, y, height, width)
    stood: float = 0.0                           # last time this person was clearly upright
    spot: tuple = (0.0, 0.0)                     # where a bag was first put down
    spot_at: float = 0.0

    def speed(self, seconds: float = 0.8) -> float:
        """Body heights per second."""
        recent = [p for p in self.path if p[0] >= self.last - seconds]
        if len(recent) < 2 or recent[-1][0] - recent[0][0] < 0.2:
            return 0.0
        a, b = recent[0], recent[-1]
        return float(np.hypot(b[1] - a[1], b[2] - a[2])) / max(b[3], b[4], 1) / (b[0] - a[0])


class Tracker:
    def __init__(self):
        self.tracks: dict[int, Track] = {}
        self._next = 1

    def update(self, boxes: list[Box], at: float) -> list[Track]:
        pairs = []
        for t in self.tracks.values():
            for i, b in enumerate(boxes):
                if b.kind != t.box.kind:
                    continue
                near = np.hypot(b.center[0] - t.box.center[0], b.center[1] - t.box.center[1]) / max(t.box.h, t.box.w, 1)
                score = overlap(t.box, b) + max(0.0, 0.5 - near)
                if score > 0.15:
                    pairs.append((score, t.id, i))
        used_t, used_b = set(), set()
        for _, tid, i in sorted(pairs, reverse=True):
            if tid in used_t or i in used_b:
                continue
            used_t.add(tid), used_b.add(i)
            t = self.tracks[tid]
            t.box, t.last, t.seen = boxes[i], at, t.seen + 1
        for i, b in enumerate(boxes):
            if i not in used_b:
                self.tracks[self._next] = Track(self._next, b, at, at, spot=b.center, spot_at=at)
                used_t.add(self._next)
                self._next += 1
        for t in list(self.tracks.values()):
            if t.id in used_t:
                t.path = [p for p in t.path if p[0] > at - 5] + [(at, *t.box.center, t.box.h, t.box.w)]
                if t.box.h > 1.4 * t.box.w:
                    t.stood = at
            elif at - t.last > (20 if t.box.kind == BAG else 2):
                del self.tracks[t.id]
        return [self.tracks[i] for i in used_t if i in self.tracks]


@dataclass
class Condition:
    since: float
    last: float
    score: float
    box: tuple | None = None
    sent: float = 0.0


class CameraRules:
    def __init__(self, tz: str = "Asia/Kolkata"):
        self.tz, self.rules, self.zones = tz, {}, []
        self.tracker = Tracker()
        self.open: dict[tuple, Condition] = {}
        self._gray, self._gray_at = None, 0.0

    def configure(self, rules: list[dict], zones: list[dict], tz: str) -> None:
        self.tz, self.rules, self.zones = tz, {r["category_key"]: r for r in rules}, zones
        self.open = {k: c for k, c in self.open.items() if k[0] in self.rules}

    # ---- motion strength inside a box, in body heights per second
    def _motion(self, frame, at: float):
        gray = cv2.cvtColor(cv2.resize(frame, (MOTION_WIDTH, round(frame.shape[0] * MOTION_WIDTH / frame.shape[1]))), cv2.COLOR_BGR2GRAY)
        before, dt = self._gray, at - self._gray_at
        self._gray, self._gray_at = gray, at
        if before is None or before.shape != gray.shape or not 0.02 < dt < 1.0:
            return None
        flow = cv2.calcOpticalFlowFarneback(before, gray, None, 0.5, 3, 21, 2, 5, 1.1, 0)
        return np.hypot(flow[..., 0], flow[..., 1]) / dt, MOTION_WIDTH / frame.shape[1]

    @staticmethod
    def _strength(motion, box, height: float) -> float:
        if motion is None:
            return 0.0
        speed, k = motion
        x1, y1, x2, y2 = (int(max(0, v * k)) for v in box)
        part = speed[y1:y2 + 1, x1:x2 + 1]
        return float(np.percentile(part, 85)) / max(height * k, 1) if part.size else 0.0

    def process(self, frame, boxes: list[Box], at: float | None = None, scenes: dict[str, float] | None = None) -> list[dict]:
        """Returns events that lasted long enough. Each: category, confidence, persisted_seconds, detected_at, uid, box."""
        at = time.time() if at is None else at
        h, w = frame.shape[:2]
        ignore = [z["polygon"] for z in self.zones if z["kind"] == "ignore"]
        boxes = [b for b in boxes if not any(inside((b.foot[0] / w, b.foot[1] / h), p) for p in ignore)]
        tracks = self.tracker.update(boxes, at)
        people = [t for t in tracks if t.box.kind == PERSON and t.seen >= 3]   # seen in three pictures: not a flicker
        found: dict[tuple, tuple[float, tuple | None]] = {}
        on = lambda key: key in self.rules and in_hours(self.rules[key], at, self.tz)
        box = lambda t: (t.box.x1, t.box.y1, t.box.x2, t.box.y2)
        around = lambda ts: (min(t.box.x1 for t in ts), min(t.box.y1 for t in ts), max(t.box.x2 for t in ts), max(t.box.y2 for t in ts))

        if on("restricted_entry"):
            for z in (z["polygon"] for z in self.zones if z["kind"] == "restricted"):
                hits = [t for t in people if inside((t.box.foot[0] / w, t.box.foot[1] / h), z)]
                if hits:
                    best = max(hits, key=lambda t: t.box.score)
                    found[("restricted_entry", str(z))] = (best.box.score, box(best))
        if on("after_hours_movement") and people:
            best = max(people, key=lambda t: t.box.score)
            found[("after_hours_movement", "")] = (best.box.score, box(best))
        for key in ("crowd_gathering", "unusual_occupancy"):
            if on(key) and len(people) >= (self.rules[key].get("threshold") or 25):
                found[(key, "")] = (float(np.mean([t.box.score for t in people])), around(people))
        if on("unattended_object"):
            for t in tracks:
                if t.box.kind != BAG:
                    continue
                size = max(t.box.w, t.box.h)
                moved = np.hypot(t.box.center[0] - t.spot[0], t.box.center[1] - t.spot[1]) > size * 0.6
                owner = any(np.hypot(p.box.foot[0] - t.box.center[0], p.box.foot[1] - t.box.center[1]) < p.box.h * 1.2 for p in people)
                if moved:
                    t.spot, t.spot_at = t.box.center, at
                if not moved and not owner:
                    found[("unattended_object", str(t.id))] = (t.box.score, box(t))

        if EXPERIMENTAL & self.rules.keys():
            motion = self._motion(frame, at) if len(people) >= 2 and any(map(on, ("physical_altercation", "group_confrontation"))) else None
            close = []
            for i, a in enumerate(people):
                for b in people[i + 1:]:
                    size = (a.box.h + b.box.h) / 2
                    if min(a.box.h, b.box.h) / max(a.box.h, b.box.h) > 0.6 and abs(a.box.center[0] - b.box.center[0]) < size * 0.55 and abs(a.box.foot[1] - b.box.foot[1]) < size * 0.3:
                        close.append((a, b))
            strong = [(self._strength(motion, around(p), (p[0].box.h + p[1].box.h) / 2), p) for p in close]
            if strong and on("physical_altercation"):
                s, pair = max(strong, key=lambda v: v[0])
                # two people walking side by side stay near 1 body height a second; struggling goes well above it
                score = min(0.95, (s - 0.9) / 1.6 * 0.5 + 0.5)
                if s > 0.9:
                    found[("physical_altercation", "")] = (score * min(1.0, 0.4 + pair[0].box.score), around(pair))
            if strong and on("group_confrontation"):
                group = {t.id: t for s, p in strong if s > 0.7 for t in p}
                if len(group) >= (self.rules["group_confrontation"].get("threshold") or 4):
                    found[("group_confrontation", "")] = (min(0.95, 0.5 + 0.5 * max(s for s, _ in strong) / 2.5), around(list(group.values())))
            if on("crowd_movement"):
                fast = [t for t in people if t.speed() > 1.2]
                if len(fast) >= (self.rules["crowd_movement"].get("threshold") or 6) and len(fast) >= len(people) * 0.6:
                    found[("crowd_movement", "")] = (0.5 + 0.4 * len(fast) / len(people), around(fast))
            for t in people:
                if t.box.w > 1.25 * t.box.h and t.box.y2 < h - 2:
                    fell = t.stood and at - t.stood < 30     # seen upright shortly before
                    if fell and on("fall_detected"):
                        found[("fall_detected", str(t.id))] = (min(0.95, 0.35 + 0.6 * t.box.score), box(t))
                    if on("assistance_needed") and t.speed(3) < 0.2:
                        found[("assistance_needed", str(t.id))] = (min(0.95, (0.3 if fell else 0.2) + 0.6 * t.box.score), box(t))
        for key, score in (scenes or {}).items():
            if on(key) and score >= self.rules[key]["min_confidence"]:
                found[(key, "")] = (score, None)

        events = []
        for key, (score, where) in found.items():
            rule = self.rules[key[0]]
            if score < rule["min_confidence"]:
                continue
            c = self.open.get(key)
            if c is None:
                c = self.open[key] = Condition(at, at, score, where)
            c.last, c.score, c.box = at, max(c.score * 0.98, score), where
            lasted = at - c.since
            if lasted >= rule["persist_seconds"] and (not c.sent or at - c.sent >= REPEAT):
                first, c.sent = not c.sent, at
                events.append({"category": key[0], "confidence": round(float(min(c.score, 1)), 3), "persisted_seconds": round(lasted, 1), "detected_at": c.since if first else at, "uid": uuid.uuid4().hex, "box": where, "first": first})
        self.open = {k: c for k, c in self.open.items() if at - c.last <= GAP}
        return events
