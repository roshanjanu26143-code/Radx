"""radx-safety pair <code>   connect this computer to a school (code from Campus Safety > Camera Management)
radx-safety run           start
radx-safety check         show what this computer can do"""
import argparse
import logging
import os
import signal
import sys
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path

from . import __version__
from .cloud import Cloud, CloudError
from .state import State

CLOUD = "https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/safety-gateway"


def home() -> str:
    """Where the key and the sign-in are kept, unless RADX_STATE says otherwise."""
    if os.name == "nt":
        return str(Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "RADX Safety")
    return "/var/lib/radx-safety"


def main() -> int:
    p = argparse.ArgumentParser(prog="radx-safety", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--state", default=os.environ.get("RADX_STATE") or home())
    p.add_argument("--cloud", default=os.environ.get("RADX_CLOUD", CLOUD))
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("pair").add_argument("code")
    sub.add_parser("run")
    sub.add_parser("check")
    a = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    state = State(a.state)
    if a.command == "run" and os.name == "nt":       # no window and no journal there: the newest messages are kept in the state folder
        file = RotatingFileHandler(state.dir / "gateway.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
        file.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logging.getLogger().addHandler(file)

    if a.command == "pair":
        try:
            r = Cloud(a.cloud).call("pair", code=a.code.strip().upper(), public_key=state.public_key, version=__version__)
        except CloudError as e:
            print({"pairing_code_invalid": "This code is wrong or older than 30 minutes. Create a new one in Acadamix.", "no_internet": "Acadamix cannot be reached. Check the internet connection."}.get(e.code, f"Pairing failed ({e.code})."))
            return 1
        state.save_account({"token": r["token"], "gateway_id": r["gateway_id"], "cloud": a.cloud})
        print(f"Paired as \"{r['name']}\" for school {r['school_id']}.")
        return 0

    from .app import Gateway
    from .detect import Detector, YoloxDetector, fetch_model
    try:
        path = os.environ.get("RADX_MODEL") or fetch_model(state.dir)
        detector = YoloxDetector(path)
    except Exception as e:   # cameras, live view and health still work without AI, and Acadamix shows AI as unavailable
        logging.error("AI is not available: %s", type(e).__name__)
        detector = Detector()
    scene = None
    if detector.finds and os.environ.get("RADX_SCENE", "on") != "off":
        try:
            from .scene import Scene, fetch_scene
            scene = Scene(fetch_scene(state.dir))
        except Exception as e:   # everything else goes on, and Acadamix shows smoke, fire and altercation as not available
            logging.error("smoke, fire and altercation checks are not available: %s", type(e).__name__)

    account = state.account
    if a.command == "check":
        g = Gateway(state, Cloud(a.cloud), detector, scene=scene)
        if detector.finds:
            import numpy as np
            picture = np.zeros((720, 1280, 3), np.uint8)
            detector.find(picture)
            t = time.time()
            for _ in range(10):
                detector.find(picture)
            person, look = (time.time() - t) / 10, 0.0
            if scene:
                t = time.time()
                for _ in range(3):
                    scene.smoke_fire(picture)
                look = (time.time() - t) / 3
            # one busy camera: 4 person checks, a look for smoke and fire every 2 seconds, and reading the video. A fifth stays free.
            cameras = int((os.cpu_count() or 1) * 0.8 / (4 * person + look / 2 + 0.1))
            print(f"Detector: {detector.name}, {person * 1000:.0f} ms a picture on one of {os.cpu_count()} cores")
            print(f"This computer can handle about {cameras} camera{'' if cameras == 1 else 's'} with people in view all the time" if cameras else "This computer is too slow for the AI, even with one camera")
        print("Detections this computer can run:", ", ".join(g.capabilities) or "none")
        print("Paired:", "yes" if account else "no")
        return 0
    if not account:
        print("This gateway is not paired yet. Run: radx-safety pair <code>")
        return 1
    g = Gateway(state, Cloud(account["cloud"], account["token"]), detector, scene=scene)
    for s in (signal.SIGTERM, signal.SIGINT):
        signal.signal(s, lambda *_: g.stop.set())
    logging.info("safety gateway %s started, detector: %s", __version__, detector.name)
    g.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
