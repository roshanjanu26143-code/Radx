"""radx-safety pair <code>   connect this computer to a school (code from Campus Safety > Camera Management)
radx-safety run           start
radx-safety check         show what this computer can do"""
import argparse
import logging
import os
import signal
import sys
import time

from . import __version__
from .cloud import Cloud, CloudError
from .state import State

CLOUD = "https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/safety-gateway"


def main() -> int:
    p = argparse.ArgumentParser(prog="radx-safety", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--state", default=os.environ.get("RADX_STATE", "/var/lib/radx-safety"))
    p.add_argument("--cloud", default=os.environ.get("RADX_CLOUD", CLOUD))
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("pair").add_argument("code")
    sub.add_parser("run")
    sub.add_parser("check")
    a = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    state = State(a.state)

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
            fps = 10 / (time.time() - t)
            print(f"Detector: {detector.name}, {fps:.0f} pictures a second, about {max(1, int(fps / 4))} cameras at 4 pictures a second")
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
