"""Makes radx_safety/scene_heads.npz: the sentences the picture model compares with, as numbers.

Needs torch, open_clip_torch and the weights file named in radx_safety/scene.py.
    python tools/make_scene_heads.py <weights.pt> <fight.json>
fight.json holds the weights of the altercation estimate: {"mean": [...], "scale": [...], "weight": [...], "bias": 0.0}
"""
import json
import sys
from pathlib import Path

import numpy as np
import open_clip
import torch

sys.path.insert(0, str(Path(__file__).parent.parent))
from radx_safety.scene import read_weights   # noqa: E402

SENTENCES = {
    "smoke": ["smoke in the air", "a room filled with smoke", "smoke coming out of a building", "thick grey smoke", "cctv footage of smoke spreading"],
    "fire": ["fire", "a fire burning in a room", "a building on fire", "flames", "cctv footage of a fire with flames"],
    "ordinary": ["a normal room", "an empty corridor", "a classroom with students", "people walking", "a street with people and cars", "a building", "clouds in the sky", "sunset",
                 "fog over a landscape", "bright lamps at night", "a sunny outdoor place", "food", "an object on a table", "a person", "cctv footage of a normal day", "an office",
                 "trees and grass", "a car with headlights on"],
    "fight": ["two people fighting", "a person punching another person", "a violent street fight", "people wrestling and hitting each other", "a person kicking someone", "cctv footage of a physical assault"],
    "calm": ["two people walking", "two people standing and talking", "people hugging", "two people shaking hands", "people giving a high five", "friends greeting each other", "cctv footage of people walking by"],
}


def main(weights: str, fight: str) -> None:
    model = open_clip.create_model("ViT-B-32-quickgelu", pretrained=None)
    state = {k: torch.from_numpy(v.copy()) for k, v in read_weights(Path(weights), "").items()}
    state["logit_scale"] = state["logit_scale"].reshape(())
    model.load_state_dict(state, strict=False)
    model.eval()
    tokens = open_clip.get_tokenizer("ViT-B-32-quickgelu")
    out = {}
    with torch.no_grad():
        for name, lines in SENTENCES.items():
            e = model.encode_text(tokens(lines))
            out[name] = (e / e.norm(dim=-1, keepdim=True)).numpy().astype(np.float32)
    out |= {"fight_" + k: np.array(v, np.float32) for k, v in json.loads(Path(fight).read_text()).items()}
    target = Path(__file__).parent.parent / "radx_safety" / "scene_heads.npz"
    np.savez_compressed(target, **out)
    print(target, target.stat().st_size)


if __name__ == "__main__":
    main(*sys.argv[1:])
