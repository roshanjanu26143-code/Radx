# RADX safety gateway

The program that connects a school's cameras to Acadamix. It runs on a computer **inside the school**, reads the
cameras over the local network, runs the AI detection there and sends only alerts, short evidence clips and
on-request live pictures to Acadamix. It opens no port: every connection goes out over HTTPS.

## What you need

- A computer that stays on: 64-bit Linux, or any system with Docker. Four CPU cores handle a few cameras; run
  `radx-safety check` on it to see how many. More cameras need a stronger CPU or an NVIDIA card with `onnxruntime-gpu`.
- Wired network to the cameras or the recorder, and internet access to Acadamix.
- Cameras or a recorder with ONVIF Profile S or RTSP, H.264 or H.265 video, and a **viewing-only** account on them.

## Install with Docker

```bash
docker build -t radx-safety safety-gateway
docker run --rm -v radx-safety:/var/lib/radx-safety radx-safety pair ABCDE-ABCDE-ABCDE-ABCDE
docker run -d --name radx-safety --restart unless-stopped --network host -v radx-safety:/var/lib/radx-safety radx-safety
```

## Install without Docker

Needs Python 3.10 or newer and `ffmpeg`.

```bash
sudo apt install ffmpeg python3-venv
python3 -m venv /opt/radx-safety && /opt/radx-safety/bin/pip install ./safety-gateway
/opt/radx-safety/bin/radx-safety pair ABCDE-ABCDE-ABCDE-ABCDE
/opt/radx-safety/bin/radx-safety run
```

The pairing code comes from Acadamix, **Campus Safety > Camera Management > Add gateway**. It works once, for 30 minutes.
Then add the cameras in Acadamix with the wizard. Nothing is typed on this computer.

## Settings

| Variable | Meaning |
|---|---|
| `RADX_STATE` | Folder for the key and the sign-in of this gateway. Default `/var/lib/radx-safety`. Back it up like a password. |
| `RADX_CLOUD` | Address of the Acadamix gateway service. Only for test systems. |
| `RADX_MODEL` | Path of the person detection model. Without it the gateway downloads YOLOX-tiny (Apache-2.0) and checks its SHA-256. |
| `RADX_AI_THREADS` | CPU threads for the AI. |

## Security

- Camera addresses and passwords are locked in the Admin's browser with this gateway's public key. The private key never
  leaves this folder, so neither Acadamix nor RADX can read them. A lost folder means pairing again and entering them again.
- Logs never contain addresses, user names, passwords or video paths.
- Removing the gateway in Acadamix signs it out at once.
- No face recognition, no identification of people. Video is not stored here; the last seconds are kept in memory for a clip.

## Adding a detector

Subclass `Detector` in `radx_safety/detect.py`: give `name`, the classes it `finds`, and `find(picture)`. `rules.py` turns
boxes into events and needs no change for a better person model. Categories for smoke, fire and damage stay
unavailable until a detector says that it finds them, and Acadamix shows this to the school.

## Tests

`pip install pytest && pytest safety-gateway/tests` and, against a local Acadamix with a real stream,
`supabase/tests/campus-safety/e2e/` (see `docs/campus-safety.md`).
