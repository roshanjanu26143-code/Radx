"""Talks to Acadamix. One HTTPS address, one key, outgoing connections only: no port is opened in the school."""
import json
import urllib.error
import urllib.request


class CloudError(Exception):
    """retry = worth sending again later."""

    def __init__(self, code: str, retry: bool):
        super().__init__(code)
        self.code, self.retry = code, retry


class Cloud:
    def __init__(self, url: str, token: str | None = None, timeout: float = 15):
        if not url.startswith("https://") and not url.startswith(("http://127.0.0.1", "http://localhost")):
            raise ValueError("The Acadamix address must start with https://")
        self.url, self.token, self.timeout = url, token, timeout

    def call(self, action: str, **body):
        headers = {"Content-Type": "application/json", "User-Agent": "radx-safety-gateway"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(self.url, json.dumps({"action": action, **body}).encode(), headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                return json.load(res)
        except urllib.error.HTTPError as e:
            try:
                code = json.load(e).get("error", "")
            except Exception:
                code = ""
            raise CloudError(code or f"http_{e.code}", e.code >= 500 or e.code == 429) from None
        except (OSError, ValueError):
            raise CloudError("no_internet", True) from None

    def upload(self, url: str, data: bytes, mime: str) -> None:
        req = urllib.request.Request(url, data, {"Content-Type": mime, "x-upsert": "false"}, method="PUT")
        try:
            with urllib.request.urlopen(req, timeout=60):
                return
        except urllib.error.HTTPError as e:
            raise CloudError(f"upload_{e.code}", e.code >= 500 or e.code == 429) from None
        except OSError:
            raise CloudError("no_internet", True) from None
