"""How a camera is reached: RTSP address, ONVIF discovery, or a recorder (NVR) with channels.

Each connector turns the unsealed connection details into one RTSP address. A new maker or protocol = one more function
in CONNECTORS. Details are never logged; every failure is reported as a short code only.
"""
import base64
import hashlib
import os
import re
import socket
import ssl
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlsplit
from xml.sax.saxutils import escape


class ConnectError(Exception):
    """code: unreachable | auth_failed | no_stream | not_supported | bad_details"""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _host(d: dict) -> str:
    host = str(d.get("host", "")).strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,253}|\[?[0-9A-Fa-f:]{2,45}\]?", host):
        raise ConnectError("bad_details")
    return f"[{host}]" if ":" in host and not host.startswith("[") else host


def _port(d: dict, default: int) -> int:
    try:
        port = int(d.get("port") or default)
    except (TypeError, ValueError):
        raise ConnectError("bad_details") from None
    if not 1 <= port <= 65535:
        raise ConnectError("bad_details")
    return port


def _address(d: dict, path: str, port: int) -> dict:
    if not path.startswith("/"):
        path = "/" + path
    if re.search(r"[\s\x00-\x1f]", path):
        raise ConnectError("bad_details")
    return {"scheme": "rtsps" if d.get("tls") else "rtsp", "host": _host(d), "port": port, "path": path, "user": d.get("username") or "", "password": d.get("password") or ""}


def url_of(a: dict) -> str:
    login = f"{quote(a['user'], safe='')}:{quote(a['password'], safe='')}@" if a["user"] else ""
    return f"{a['scheme']}://{login}{a['host']}:{a['port']}{a['path']}"


def rtsp(d: dict, channel: int | None) -> dict:
    return _address(d, str(d.get("path") or "/"), _port(d, 554))


def nvr(d: dict, channel: int | None) -> dict:
    path = str(d.get("path") or "")
    if "{channel}" not in path or not channel:
        raise ConnectError("bad_details")
    return _address(d, path.replace("{channel}", str(int(channel))), _port(d, 554))


# ---- ONVIF: ask the camera itself for its video address (device + media service, WS-UsernameToken digest)
SOAP = "http://www.w3.org/2003/05/soap-envelope"


def _soap(url: str, body: str, user: str, password: str, offset: timedelta, timeout: float) -> ET.Element:
    head = ""
    if user:
        nonce = os.urandom(16)
        created = (datetime.now(timezone.utc) + offset).strftime("%Y-%m-%dT%H:%M:%SZ")
        digest = base64.b64encode(hashlib.sha1(nonce + created.encode() + password.encode()).digest()).decode()   # fixed by the ONVIF standard
        ns = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-"
        head = (f'<Security xmlns="{ns}wssecurity-secext-1.0.xsd"><UsernameToken><Username>{escape(user)}</Username>'
                f'<Password Type="{ns}username-token-profile-1.0#PasswordDigest">{digest}</Password>'
                f'<Nonce EncodingType="{ns}soap-message-security-1.0#Base64Binary">{base64.b64encode(nonce).decode()}</Nonce>'
                f'<Created xmlns="{ns}wssecurity-utility-1.0.xsd">{created}</Created></UsernameToken></Security>')
    data = f'<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="{SOAP}"><s:Header>{head}</s:Header><s:Body>{body}</s:Body></s:Envelope>'
    req = urllib.request.Request(url, data.encode(), {"Content-Type": "application/soap+xml; charset=utf-8"})
    context = None
    if url.startswith("https"):   # cameras on the school network use self-made certificates
        context = ssl.create_default_context()
        context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
    # never through an internet proxy: cameras are on the local network
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), *([urllib.request.HTTPSHandler(context=context)] if context else []))
    try:
        with opener.open(req, timeout=timeout) as res:
            text = res.read(2_000_000)
    except urllib.error.HTTPError as e:
        text = e.read(200_000)
        if e.code in (401, 403) or b"NotAuthorized" in text or b"FailedAuthentication" in text:
            raise ConnectError("auth_failed") from None
        raise ConnectError("not_supported") from None
    except OSError:
        raise ConnectError("unreachable") from None
    if b"<!DOCTYPE" in text or b"<!ENTITY" in text:
        raise ConnectError("not_supported")
    try:
        return ET.fromstring(text)
    except ET.ParseError:
        raise ConnectError("not_supported") from None


def _find(root: ET.Element, name: str) -> ET.Element | None:
    return next((e for e in root.iter() if e.tag.rsplit("}", 1)[-1] == name), None)


def _text(root: ET.Element | None, name: str) -> str:
    e = _find(root, name) if root is not None else None
    return (e.text or "").strip() if e is not None else ""


def onvif_info(d: dict, timeout: float = 6) -> dict:
    host, port = _host(d), _port(d, 80)
    scheme = "https" if d.get("tls") else "http"
    base = f"{scheme}://{host}:{port}"
    device = base + "/onvif/device_service"
    user, password = d.get("username") or "", d.get("password") or ""
    tds, trt = "http://www.onvif.org/ver10/device/wsdl", "http://www.onvif.org/ver10/media/wsdl"
    offset = timedelta()
    try:   # sign-in fails when the camera clock is wrong, so its own clock is used
        utc = _find(_soap(device, f'<GetSystemDateAndTime xmlns="{tds}"/>', "", "", offset, timeout), "UTCDateTime")
        v = {k: int(_text(utc, k)) for k in ("Year", "Month", "Day", "Hour", "Minute", "Second")}
        offset = datetime(v["Year"], v["Month"], v["Day"], v["Hour"], v["Minute"], v["Second"], tzinfo=timezone.utc) - datetime.now(timezone.utc)
    except ConnectError as e:
        if e.code == "unreachable":
            raise
    except ValueError:
        pass
    ask = lambda url, body: _soap(url, body, user, password, offset, timeout)
    info = ask(device, f'<GetDeviceInformation xmlns="{tds}"/>')
    caps = ask(device, f'<GetCapabilities xmlns="{tds}"><Category>Media</Category></GetCapabilities>')
    # the camera may announce an address of another network; only its path is used
    media = base + (urlsplit(_text(_find(caps, "Media"), "XAddr")).path or "/onvif/Media")
    profiles = []
    for p in ask(media, f'<GetProfiles xmlns="{trt}"/>').iter():
        if p.tag.rsplit("}", 1)[-1] == "Profiles" and p.get("token"):
            enc, src = _find(p, "VideoEncoderConfiguration"), _find(p, "VideoSourceConfiguration")
            if enc is None:
                continue
            profiles.append({"token": p.get("token"), "source": _text(src, "SourceToken"), "width": int(_text(_find(enc, "Resolution"), "Width") or 0), "codec": _text(enc, "Encoding")})
    if not profiles:
        raise ConnectError("no_stream")
    return {"maker": _text(info, "Manufacturer"), "model": _text(info, "Model"), "profiles": profiles, "ask": ask, "media": media, "trt": trt}


def _sources(profiles: list[dict]) -> list[str]:
    return list(dict.fromkeys(p["source"] for p in profiles))


def onvif(d: dict, channel: int | None) -> dict:
    info = onvif_info(d)
    sources = _sources(info["profiles"])
    index = (channel or 1) - 1
    if index >= len(sources):
        raise ConnectError("no_stream")
    mine = [p for p in info["profiles"] if p["source"] == sources[index]]
    # detection works on a small picture, so the smallest stream of at least 640 pixels is enough
    pick = min((p for p in mine if p["width"] >= 640), key=lambda p: p["width"], default=max(mine, key=lambda p: p["width"]))
    body = (f'<GetStreamUri xmlns="{info["trt"]}"><StreamSetup><Stream xmlns="http://www.onvif.org/ver10/schema">RTP-Unicast</Stream>'
            f'<Transport xmlns="http://www.onvif.org/ver10/schema"><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>{escape(pick["token"])}</ProfileToken></GetStreamUri>')
    uri = urlsplit(_text(info["ask"](info["media"], body), "Uri"))
    if uri.scheme not in ("rtsp", "rtsps") or not uri.path:
        raise ConnectError("no_stream")
    return {"scheme": uri.scheme, "host": _host(d), "port": uri.port or 554, "path": uri.path + (f"?{uri.query}" if uri.query else ""), "user": d.get("username") or "", "password": d.get("password") or ""}


CONNECTORS = {"rtsp": rtsp, "nvr": nvr, "onvif": onvif}


def resolve(kind: str, details: dict, channel: int | None) -> dict:
    if kind not in CONNECTORS:
        raise ConnectError("not_supported")
    return CONNECTORS[kind](details, channel)


# ---- a small RTSP question first, because the video library cannot say why a camera refused
def probe(a: dict, timeout: float = 6) -> None:
    host = a["host"].strip("[]")
    try:
        sock = socket.create_connection((host, a["port"]), timeout)
    except OSError:
        raise ConnectError("unreachable") from None
    try:
        if a["scheme"] == "rtsps":
            ctx = ssl.create_default_context()
            ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
            sock = ctx.wrap_socket(sock)
        clean = f"{a['scheme']}://{a['host']}:{a['port']}{a['path']}"

        def ask(n: int, auth: str = "") -> tuple[int, str]:
            sock.sendall(f"DESCRIBE {clean} RTSP/1.0\r\nCSeq: {n}\r\nAccept: application/sdp\r\nUser-Agent: radx-safety\r\n{auth}\r\n".encode())
            data = b""
            while b"\r\n\r\n" not in data and len(data) < 65536:
                chunk = sock.recv(4096)
                if not chunk:
                    break
                data += chunk
            text = data.decode("latin-1")
            m = re.match(r"RTSP/1\.\d (\d{3})", text)
            return (int(m[1]) if m else 0), text

        status, text = ask(1)
        if status == 401 and a["user"]:
            digest = re.search(r"WWW-Authenticate:\s*Digest (.+)", text, re.I)
            if digest:
                f = dict(re.findall(r'(\w+)="?([^",\r]+)"?', digest[1]))
                h = lambda s: hashlib.md5(s.encode()).hexdigest()   # RTSP digest sign-in is defined with MD5
                answer = h(f"{h(a['user'] + ':' + f.get('realm', '') + ':' + a['password'])}:{f.get('nonce', '')}:{h('DESCRIBE:' + clean)}")
                auth = f'Authorization: Digest username="{a["user"]}", realm="{f.get("realm", "")}", nonce="{f.get("nonce", "")}", uri="{clean}", response="{answer}"\r\n'
            else:
                auth = "Authorization: Basic " + base64.b64encode(f"{a['user']}:{a['password']}".encode()).decode() + "\r\n"
            status, _ = ask(2, auth)
        if status in (401, 403):
            raise ConnectError("auth_failed")
        if status in (400, 404, 454, 455, 457):
            raise ConnectError("no_stream")
        if status != 200:
            raise ConnectError("not_supported")
    except OSError:
        raise ConnectError("unreachable") from None
    finally:
        sock.close()
