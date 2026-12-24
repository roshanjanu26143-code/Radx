"""Possible physical altercation: how people close together move, and what the picture model sees there.

This is an estimate. On recorded clips it misses fights and it also takes some harmless contact for one (see README), so it
is marked as a trial and a person always checks. It knows nothing about who the people are.
"""
from collections import deque

import cv2
import numpy as np

from .detect import PERSON, Box

WINDOW = 3.0        # seconds that are judged together
LOOK_EVERY = 0.5    # how often the picture model looks at the people closest together
WIDTH = 320


def closest(boxes: list[Box]):
    """The two people closest together: (distance in body heights, area around both). One person alone counts as far apart."""
    people = [b for b in boxes if b.kind == PERSON and b.score > 0.35]
    if not people:
        return None
    best = None
    for i, a in enumerate(people):
        for b in people[i + 1:]:
            far = float(np.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1])) / max((a.h + b.h) / 2, 1)
            if best is None or far < best[0]:
                best = far, (min(a.x1, b.x1), min(a.y1, b.y1), max(a.x2, b.x2), max(a.y2, b.y2))
    if best is None:
        p = max(people, key=lambda b: b.h)
        best = 3.0, (p.x1, p.y1, p.x2, p.y2)
    return min(best[0], 3.0), best[1]


class FightWindow:
    def __init__(self):
        self.moves: deque = deque()     # (time, five numbers about movement)
        self.looks: deque = deque()     # (time, how much it looks like a fight, distance)
        self.together = 0.0             # last time at least two people were in the picture
        self.area = None
        self._gray, self._at = None, 0.0

    def move(self, frame, boxes: list[Box], at: float) -> None:
        """Every picture. Movement in body heights a second, with the common movement of the group taken out."""
        small = cv2.resize(frame, (WIDTH, round(frame.shape[0] * WIDTH / frame.shape[1])), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY) if small.ndim == 3 else small
        before, dt = self._gray, at - self._at
        self._gray, self._at = gray, at
        people = [b for b in boxes if b.kind == PERSON and b.score > 0.35]
        if len(people) >= 2:
            self.together = at
        if people and before is not None and before.shape == gray.shape and 0.02 < dt < 1.0:
            k = WIDTH / frame.shape[1]
            x1, y1 = int(max(0, min(b.x1 for b in people) * k)), int(max(0, min(b.y1 for b in people) * k))
            x2, y2 = int(max(b.x2 for b in people) * k) + 1, int(max(b.y2 for b in people) * k) + 1
            flow = cv2.calcOpticalFlowFarneback(before, gray, None, 0.5, 3, 15, 2, 5, 1.1, 0)[y1:y2, x1:x2]
            if flow.size:
                flow = flow / max(float(np.median([b.h for b in people])) * k, 1) / dt
                own = flow - np.median(flow, (0, 1))
                whole, rest = np.hypot(flow[..., 0], flow[..., 1]), np.hypot(own[..., 0], own[..., 1])
                self.moves.append((at, (*np.percentile(whole, (85, 98)), *np.percentile(rest, (85, 98)), float(rest.std()))))
        for q in (self.moves, self.looks):
            while q and q[0][0] < at - WINDOW:
                q.popleft()

    def wants_look(self, at: float) -> bool:
        return not self.looks or at - self.looks[-1][0] >= LOOK_EVERY - 0.02

    def look(self, at: float, likeness: float, distance: float, area) -> None:
        self.looks.append((at, likeness, distance))
        self.area = area

    def numbers(self, at: float):
        """What the judgement is based on, or None while there is too little to go by."""
        if len(self.looks) < 3 or len(self.moves) < 3 or at - self.together > WINDOW:
            return None
        like, far = np.array([x[1] for x in self.looks]), np.array([x[2] for x in self.looks])
        moves = np.array([m[1] for m in self.moves])
        return np.concatenate(([like.mean(), like.max(), far.mean(), far.min()], np.log(np.concatenate((np.median(moves, 0), moves.max(0))) + 0.01)))
