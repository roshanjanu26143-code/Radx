"""The picture-understanding model (OpenCLIP ViT-B/32, MIT licence, trained on LAION-400M).

It turns a picture into 512 numbers that can be compared with sentences such as "smoke coming out of a building".
It is not trained to recognise people, and nothing it returns is kept or sent.

The weights are downloaded once from the OpenCLIP release and checked against a fixed fingerprint. They are read here with
a reader that refuses everything except plain arrays, because this file format could otherwise carry a program.
scene.onnx holds only the calculation (made by tools/make_scene_graph.py), scene_heads.npz the sentences as numbers.
"""
import hashlib
import json
import os
import pickle
import shutil
import urllib.request
from collections import OrderedDict
from pathlib import Path

import cv2
import numpy as np

from .detect import session

WEIGHTS_URL = "https://github.com/mlfoundations/open_clip/releases/download/v0.2-weights/vit_b_32-quickgelu-laion400m_e32-46683a32.pt"
WEIGHTS_SHA256 = "46683a32721d5c68911153698992361285d20ca690bb4f317c11e45c03d798fa"
HERE = Path(__file__).parent
SIZE = 224
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], np.float32)
SMOKE, FIRE = "smoke_indicator", "fire_indicator"


class _Kind:
    def __init__(self, dtype):
        self.dtype = np.dtype(dtype)


_STORAGE = {"FloatStorage": _Kind("<f4"), "HalfStorage": _Kind("<f2"), "LongStorage": _Kind("<i8"), "DoubleStorage": _Kind("<f8")}


class _Array:
    def __init__(self, storage, offset, shape, stride, *_):
        self.storage, self.offset, self.shape, self.stride = storage, offset, tuple(shape), tuple(stride)


class _Reader(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ("collections", "OrderedDict"):
            return OrderedDict
        if (module, name) == ("torch._utils", "_rebuild_tensor_v2"):
            return _Array
        if (module, name) == ("torch._utils", "_rebuild_parameter"):
            return lambda array, *_: array
        if module == "torch" and name in _STORAGE:
            return _STORAGE[name]
        raise pickle.UnpicklingError("The model file holds something other than arrays")

    def persistent_load(self, pid):
        return pid[1], pid[2], pid[4]        # element type, key, number of elements


def read_weights(path: Path, prefix: str = "visual.") -> dict[str, np.ndarray]:
    """Reads the arrays whose name starts with prefix from a PyTorch file in the older, one-piece format."""
    with path.open("rb") as f:
        for _ in range(3):
            _Reader(f).load()                # magic number, version, system facts
        tree, keys = _Reader(f).load(), _Reader(f).load()
        tree = tree.get("state_dict", tree)
        arrays = {k.removeprefix("module."): v for k, v in tree.items() if isinstance(v, _Array)}
        sizes = {a.storage[1]: a.storage for a in arrays.values()}
        places, at = {}, f.tell()
        for key in keys:
            f.seek(at)
            count = int.from_bytes(f.read(8), "little")
            places[key] = at + 8
            kind = sizes[key][0] if key in sizes else _STORAGE["FloatStorage"]
            at += 8 + count * kind.dtype.itemsize
        out = {}
        for name, a in arrays.items():
            if not name.startswith(prefix):
                continue
            kind, key, _ = a.storage
            plain = tuple(int(np.prod(a.shape[i + 1:])) for i in range(len(a.shape)))
            if a.stride != plain:
                raise ValueError("Unexpected order inside the model file")
            f.seek(places[key] + a.offset * kind.dtype.itemsize)
            out[name] = np.frombuffer(f.read(int(np.prod(a.shape)) * kind.dtype.itemsize), kind.dtype).reshape(a.shape).astype("<f4")
        return out


def places(shapes: dict[str, tuple]) -> dict[str, tuple[int, int]]:
    """Where each array sits in scene_weights.bin: name -> (offset, bytes)."""
    out, at = {}, 0
    for name in sorted(shapes):
        size = int(np.prod(shapes[name])) * 4
        out[name] = (at, size)
        at += (size + 4095) // 4096 * 4096
    return out


def fetch_scene(folder: Path) -> Path:
    """Downloads and prepares the model once (600 MB download, 350 MB kept). Returns the ready model."""
    folder = folder / "scene"
    folder.mkdir(parents=True, exist_ok=True)
    model, weights, ready = folder / "scene.onnx", folder / "scene_weights.bin", folder / "ready.json"
    shutil.copyfile(HERE / "scene.onnx", model)
    if ready.exists() and weights.exists():
        note = json.loads(ready.read_text())
        if note.get("source") == WEIGHTS_SHA256 and note.get("sha256") == _fingerprint(weights):
            return model
    ready.unlink(missing_ok=True)
    source = folder / "download.pt"
    given = os.environ.get("RADX_SCENE_WEIGHTS")     # for a computer without internet access to github.com
    try:
        if given:
            shutil.copyfile(given, source)
        else:
            with urllib.request.urlopen(WEIGHTS_URL, timeout=120) as res, source.open("wb") as f:
                shutil.copyfileobj(res, f, 1 << 20)
        if _fingerprint(source) != WEIGHTS_SHA256:
            raise RuntimeError("The downloaded scene model is not the expected file")
        arrays = read_weights(source)
        spots = places({k: v.shape for k, v in arrays.items()})
        with weights.open("wb") as f:
            for name, (at, _) in spots.items():
                f.seek(at)
                f.write(arrays[name].tobytes())
        ready.write_text(json.dumps({"source": WEIGHTS_SHA256, "sha256": _fingerprint(weights)}))
    finally:
        source.unlink(missing_ok=True)
    return model


def _fingerprint(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()


def square(frame, box):
    """The part of the picture around box as a square, grey where it reaches past the edge."""
    x1, y1, x2, y2 = box
    side = max(max(x2 - x1, y2 - y1) * 1.25, 8)
    k, cx, cy = SIZE / side, (x1 + x2) / 2, (y1 + y2) / 2
    m = np.float32([[k, 0, SIZE / 2 - cx * k], [0, k, SIZE / 2 - cy * k]])
    return cv2.warpAffine(frame, m, (SIZE, SIZE), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_CONSTANT, borderValue=(114, 114, 114))


class Scene:
    """Smoke, fire and the altercation estimate, all from the same model."""
    finds = frozenset({SMOKE, FIRE})

    def __init__(self, model: Path):
        self.net = session(str(model))
        self.heads = dict(np.load(HERE / "scene_heads.npz"))

    def numbers(self, pictures: list) -> np.ndarray:
        x = np.stack([cv2.cvtColor(p, cv2.COLOR_BGR2RGB) for p in pictures]).astype(np.float32) / 255
        return self.net.run(None, {"pictures": ((x - MEAN) / STD).transpose(0, 3, 1, 2)})[0]

    def smoke_fire(self, frame) -> dict[str, float]:
        """Both are judged together, because smoke and flames often come together: the likelier one gets the whole score."""
        v = self.numbers([cv2.resize(frame, (SIZE, SIZE), interpolation=cv2.INTER_AREA)])[0]
        z = np.concatenate([100 * self.heads[k] @ v for k in ("smoke", "fire", "ordinary")])
        e = np.exp(z - z.max())
        n = len(self.heads["smoke"])
        smoke, fire = e[:n].sum() / e.sum(), e[n:n + len(self.heads["fire"])].sum() / e.sum()
        total = float(smoke + fire)
        return {SMOKE: total, FIRE: 0.0} if smoke > fire else {SMOKE: 0.0, FIRE: total}

    def fight_likeness(self, frame, area) -> float:
        v = self.numbers([square(frame, area)])[0]
        return float(np.logaddexp.reduce(100 * self.heads["fight"] @ v) - np.logaddexp.reduce(100 * self.heads["calm"] @ v))

    def altercation(self, numbers) -> float:
        h = self.heads
        return float(1 / (1 + np.exp(-((numbers - h["fight_mean"]) / h["fight_scale"] @ h["fight_weight"] + h["fight_bias"]))))
