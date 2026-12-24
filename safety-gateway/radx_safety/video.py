"""Reads one camera and always holds the newest picture, plus a few seconds of small pictures for evidence."""
import collections
import os
import shutil
import subprocess
import threading
import time

# must be set before cv2 loads: TCP is steadier than UDP, and the library must never print an address with a password
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|timeout;8000000|protocol_whitelist;rtsp,rtsps,rtp,udp,tcp,tls,srtp,crypto|analyzeduration;1000000|threads;1")
os.environ["OPENCV_FFMPEG_LOGLEVEL"] = "-8"
os.environ["OPENCV_LOG_LEVEL"] = "OFF"
import cv2  # noqa: E402

from .connect import ConnectError, probe, url_of  # noqa: E402

BUFFER_FPS = 5
BUFFER_SECONDS = 32


def shrink(frame, width: int):
    h, w = frame.shape[:2]
    return frame if w <= width else cv2.resize(frame, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)


def jpeg(frame, width: int, quality: int = 65) -> bytes:
    return cv2.imencode(".jpg", shrink(frame, width), [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()


def open_stream(address: dict):
    """First picture and basic facts, or ConnectError."""
    probe(address)
    cap = cv2.VideoCapture(url_of(address), cv2.CAP_FFMPEG)
    ok, frame = cap.read() if cap.isOpened() else (False, None)
    if not ok:
        cap.release()
        raise ConnectError("no_stream")
    fourcc = int(cap.get(cv2.CAP_PROP_FOURCC))
    codec = "".join(chr((fourcc >> 8 * i) & 255) for i in range(4)).strip()
    fps = cap.get(cv2.CAP_PROP_FPS)
    return cap, frame, {"width": frame.shape[1], "height": frame.shape[0], "fps": round(fps, 1) if 0 < fps < 121 else None, "codec": codec if codec.isalnum() else None}


class Camera(threading.Thread):
    def __init__(self, camera_id: str, find_address):
        super().__init__(daemon=True, name=f"camera-{camera_id[:8]}")
        self.id, self._find = camera_id, find_address
        self.status, self.code = "connecting", None
        self.frame, self.frame_at, self.number = None, 0.0, 0
        self.buffer = collections.deque(maxlen=BUFFER_FPS * BUFFER_SECONDS)   # (time, small jpeg)
        self._halt = threading.Event()

    def stop(self) -> None:
        self._halt.set()

    def run(self) -> None:
        wait = 2.0
        while not self._halt.is_set():
            try:
                cap, frame, _ = open_stream(self._find())
            except ConnectError as e:
                self.status, self.code = "error" if e.code in ("auth_failed", "bad_details", "not_supported") else "offline", e.code
            except Exception:
                self.status, self.code = "error", "bad_details"
            else:
                wait, failures = 2.0, 0
                self.status, self.code = "online", None
                while not self._halt.is_set():
                    self._keep(frame)
                    ok, frame = cap.read()
                    if not ok:
                        failures += 1
                        break
                cap.release()
                if not self._halt.is_set():
                    self.status, self.code = "offline", "stream_lost"
            self.frame = None
            self._halt.wait(wait)
            wait = min(wait * 2, 60)

    def _keep(self, frame) -> None:
        now = time.time()
        self.frame, self.frame_at, self.number = frame, now, self.number + 1
        if not self.buffer or now - self.buffer[-1][0] >= 1 / BUFFER_FPS:
            self.buffer.append((now, jpeg(frame, 640, 60)))


def ffmpeg() -> str | None:
    """The one on this computer, else the copy that comes with the imageio-ffmpeg package (Windows, Mac)."""
    found = shutil.which("ffmpeg")
    if not found:
        try:
            import imageio_ffmpeg
            found = imageio_ffmpeg.get_ffmpeg_exe()
        except (ImportError, RuntimeError):
            return None
    return found


def clip(pictures: list[bytes], fps: int = BUFFER_FPS) -> bytes | None:
    """Short H.264 clip without sound. None when ffmpeg is not installed; the still picture is kept then."""
    program = ffmpeg()
    if len(pictures) < 3 or not program:
        return None
    try:
        out = subprocess.run([program, "-loglevel", "quiet", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(fps), "-i", "-", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
                              "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-"],
                             input=b"".join(pictures), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.stdout if out.returncode == 0 and len(out.stdout) > 1000 else None
