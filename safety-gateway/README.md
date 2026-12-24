# RADX safety gateway

The program that connects a school's cameras to Acadamix. It runs on a computer **inside the school**, reads the
cameras over the local network, runs the AI detection there and sends only alerts, short evidence clips and
on-request live pictures to Acadamix. It opens no port: every connection goes out over HTTPS.

## What you need

- A computer that stays on: 64-bit Windows 10 or newer, Ubuntu or Debian, or any system with Docker. The installer says how many
  cameras it can handle. On a 4-core test machine, with people in view all the time, 8 cameras (720p, 15 pictures a second) were checked
  3.8 times a second each and 12 cameras 3.3 times; the target is 4. More need a stronger CPU or an NVIDIA card with `onnxruntime-gpu`.
- Wired network to the cameras or the recorder, and internet access to Acadamix.
- Cameras or a recorder with ONVIF Profile S or RTSP, H.264 or H.265 video, and a **viewing-only** account on them.

## Install on Windows 10, 11 or Server (64-bit)

Open PowerShell **as administrator** and run:

```powershell
powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/roshanjanu26143-code/Radx/main/safety-gateway/install/windows.ps1 | iex"
```

## Install on Ubuntu or Debian (64-bit)

```bash
curl -fsSL https://raw.githubusercontent.com/roshanjanu26143-code/Radx/main/safety-gateway/install/linux.sh | sudo bash
```

Both ask for the pairing code, test the computer, and set up a service that starts with the computer and has few rights.
Run the same command again to update; the pairing stays. To remove it, set `RADX_REMOVE=1` first
(`$env:RADX_REMOVE=1` in the same PowerShell window, `sudo env RADX_REMOVE=1 bash` on Linux).
Messages: `C:\ProgramData\RADX Safety\gateway.log`, or `journalctl -u radx-safety`.

## Install with Docker

```bash
docker build -t radx-safety safety-gateway
docker run --rm -v radx-safety:/var/lib/radx-safety radx-safety pair ABCDE-ABCDE-ABCDE-ABCDE
docker run -d --name radx-safety --restart unless-stopped --network host -v radx-safety:/var/lib/radx-safety radx-safety
```

The pairing code comes from Acadamix, **Campus Safety > Camera Management > Add gateway**. It works once, for 30 minutes.
Then add the cameras in Acadamix with the wizard. Nothing is typed on this computer.

## Settings

| Variable | Meaning |
|---|---|
| `RADX_STATE` | Folder for the key and the sign-in of this gateway. Default `/var/lib/radx-safety`, on Windows `C:\ProgramData\RADX Safety`. Back it up like a password. |
| `RADX_CLOUD` | Address of the Acadamix gateway service. Only for test systems. |
| `RADX_MODEL` | Path of the person detection model. Without it the gateway downloads YOLOX-tiny (Apache-2.0) and checks its SHA-256. |
| `RADX_SCENE` | `off` leaves out the picture model (smoke, fire, altercation) on a small computer. |
| `RADX_SCENE_WEIGHTS` | Path of the picture model's weights file, for a computer that cannot reach github.com. |
| `RADX_WORKERS` | How many cameras are checked at the same moment. Default: the number of cores, at most 8. |
| `RADX_AI_THREADS` | CPU threads for one check. Default 1. |

## Security

- Camera addresses and passwords are locked in the Admin's browser with this gateway's public key. The private key never
  leaves this folder, so neither Acadamix nor RADX can read them. A lost folder means pairing again and entering them again.
- Logs never contain addresses, user names, passwords or video paths.
- Removing the gateway in Acadamix signs it out at once.
- No face recognition, no identification of people. Video is not stored here; the last seconds are kept in memory for a clip.

## Adding a detector

Subclass `Detector` in `radx_safety/detect.py`: give `name`, the classes it `finds`, and `find(picture)`. `rules.py` turns
boxes into events and needs no change for a better person model. Property damage stays
unavailable until a school installs a trained model for it (`SceneModel`), and Acadamix shows this to the school. A school's own
smoke or fire model in `<state>/models` goes before the built-in one.

## The picture model

At the first start the gateway downloads the OpenCLIP ViT-B/32 weights (MIT licence, 600 MB, 350 MB kept), checks their SHA-256 and
reads them with a reader that accepts only numbers. The model compares a picture with sentences such as "smoke coming out of
a building". It runs on this computer; no picture leaves it for this. `tools/` holds the two scripts that made `scene.onnx` and `scene_heads.npz`.

## What was measured

On recorded material, not on a school's cameras. Clips are short and partly acted, so real use can be better or worse.

| Detection | Material | Found | False alerts |
|---|---|---|---|
| Fire | 100 fire and 100 ordinary photos (DeepQuestAI Fire-Smoke test set) | 97 of 100, as fire or smoke | 1 of 100 ordinary photos; 0 to 1 in 300 street camera frames |
| Smoke | 100 smoke photos, same set | 87 of 100, as smoke or fire | as above |
| Fall | 79 falls, 81 everyday clips (GMDCSA24), 270 calm clips with people standing and walking | 59 % | 15 % of the everyday clips, mostly lying down on purpose; 0 of 270 calm clips |
| Altercation (trial, off by default) | every 4th/2nd room clip of the AIRTLab set, never used for training: 58 acted fights, 60 hugs, claps and play | 41 of 58 | 18 of 60 |
| Altercation | 300 street camera clips of 2 seconds, five-fold check | 20 % (the clips are hardly longer than the second it must last) | 1 % |

The photos of smoke and fire mostly show it large. Pasted into camera frames at half the picture height, 7 in 10 fires were found; smaller ones
are missed more often. This is an extra pair of eyes, never a fire alarm. The altercation weights were trained on the street clips
(fight-detection-surv-dataset, MIT licence). The fall settings were chosen on the clips in the table, so expect somewhat less.
The movement rule in version 1.0 found none of 380 fights and 1 in 10 falls.

## Tests

`pip install pytest && pytest safety-gateway/tests` and, against a local Acadamix with a real stream,
`supabase/tests/campus-safety/e2e/` (see `docs/campus-safety.md`).
