"""Finding people and bags in one picture. No faces, no identity, no memory of who somebody is.

`Detector` is the part to replace for other hardware: anything with .find(frame) -> [Box] works.
"""
import hashlib
import os
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

PERSON = "person"
BAG = "bag"
COCO = {0: PERSON, 24: BAG, 26: BAG, 28: BAG}   # backpack, handbag, suitcase
MODEL_URL = "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx"   # Apache-2.0
MODEL_SHA256 = "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7"


@dataclass
class Box:
    kind: str
    score: float
    x1: float
    y1: float
    x2: float
    y2: float

    @property
    def w(self):
        return self.x2 - self.x1

    @property
    def h(self):
        return self.y2 - self.y1

    @property
    def center(self):
        return (self.x1 + self.x2) / 2, (self.y1 + self.y2) / 2

    @property
    def foot(self):
        return (self.x1 + self.x2) / 2, self.y2


class Detector:
    name = "none"
    finds: frozenset = frozenset()

    def find(self, frame) -> list[Box]:
        return []


def session(path: str):
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("RADX_AI_THREADS", "1"))      # one each: several cameras are checked side by side instead
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    wanted = ["CUDAExecutionProvider", "OpenVINOExecutionProvider", "CPUExecutionProvider"]   # uses a graphics card when the matching onnxruntime package is installed
    return ort.InferenceSession(path, options, providers=[p for p in wanted if p in ort.get_available_providers()])


def fetch_model(folder: Path) -> Path:
    """The standard model is downloaded once and checked against a fixed fingerprint."""
    path = folder / "yolox_tiny.onnx"
    if not path.exists():
        with urllib.request.urlopen(MODEL_URL, timeout=120) as res:
            data = res.read()
        if hashlib.sha256(data).hexdigest() != MODEL_SHA256:
            raise RuntimeError("The downloaded model is not the expected file")
        path.write_bytes(data)
    elif hashlib.sha256(path.read_bytes()).hexdigest() != MODEL_SHA256:
        raise RuntimeError("The model file was changed")
    return path


class YoloxDetector(Detector):
    finds = frozenset({PERSON, BAG})

    def __init__(self, path: str | Path, floor: float = 0.3):
        self.net = session(str(path))
        i = self.net.get_inputs()[0]
        self.input, self.size, self.floor = i.name, i.shape[2], floor
        self.name = f"{Path(path).stem} on {self.net.get_providers()[0].replace('ExecutionProvider', '')}"
        grids, strides = [], []
        for s in (8, 16, 32):
            n = self.size // s
            y, x = np.mgrid[0:n, 0:n]
            grids.append(np.stack((x, y), 2).reshape(-1, 2))
            strides.append(np.full((n * n, 1), s))
        self.grid, self.stride = np.concatenate(grids), np.concatenate(strides)

    def find(self, frame) -> list[Box]:
        h, w = frame.shape[:2]
        ratio = min(self.size / h, self.size / w)
        canvas = np.full((self.size, self.size, 3), 114, np.uint8)
        small = cv2.resize(frame, (int(w * ratio), int(h * ratio)))
        canvas[:small.shape[0], :small.shape[1]] = small
        out = self.net.run(None, {self.input: canvas.transpose(2, 0, 1)[None].astype(np.float32)})[0][0]
        boxes: list[Box] = []
        for kind in (PERSON, BAG):
            ids = [i for i, k in COCO.items() if k == kind]
            score = out[:, 4] * out[:, [5 + i for i in ids]].max(1)
            keep = np.flatnonzero(score > self.floor)
            if not len(keep):
                continue
            xy = (out[keep, :2] + self.grid[keep]) * self.stride[keep] / ratio
            wh = np.exp(out[keep, 2:4]) * self.stride[keep] / ratio
            rects = np.concatenate((xy - wh / 2, wh), 1)
            for i in np.array(cv2.dnn.NMSBoxes(rects.tolist(), score[keep].tolist(), self.floor, 0.5)).flatten():
                x, y, bw, bh = rects[i]
                boxes.append(Box(kind, float(score[keep][i]), max(0.0, float(x)), max(0.0, float(y)), min(float(w), float(x + bw)), min(float(h), float(y + bh))))
        return boxes


class SceneModel:
    """Whole-picture model for smoke, fire or damage. None is shipped: put a trained file and a small description in <state>/models.

    <name>.json: {"category": "smoke_indicator", "file": "smoke.onnx", "size": 224, "positive_index": 1, "softmax": true,
                  "mean": [0.485,0.456,0.406], "std": [0.229,0.224,0.225]}
    """
    ALLOWED = {"smoke_indicator", "fire_indicator", "property_damage"}

    def __init__(self, folder: Path, spec: dict):
        if spec.get("category") not in self.ALLOWED:
            raise ValueError("This category does not use a scene model")
        self.category, self.spec = spec["category"], spec
        self.net = session(str(folder / Path(spec["file"]).name))
        self.input = self.net.get_inputs()[0].name

    def score(self, frame) -> float:
        n = int(self.spec.get("size", 224))
        x = cv2.cvtColor(cv2.resize(frame, (n, n)), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
        x = (x - np.array(self.spec.get("mean", [0, 0, 0]), np.float32)) / np.array(self.spec.get("std", [1, 1, 1]), np.float32)
        y = np.asarray(self.net.run(None, {self.input: x.transpose(2, 0, 1)[None]})[0], np.float64).flatten()
        if self.spec.get("softmax", True):
            y = np.exp(y - y.max())
            y /= y.sum()
        return float(np.clip(y[int(self.spec.get("positive_index", 1))], 0, 1))
