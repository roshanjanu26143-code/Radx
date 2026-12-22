"""What the gateway keeps on its own disk: its key, its sign-in and what could not be sent yet.

Everything lives in one folder that only this program's user can read. Pictures and clips waiting to be sent are
encrypted, so a stolen disk image of the waiting folder is useless without the key file.
"""
import base64
import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAX_WAITING_FILES = 500
MAX_WAITING_AGE = 6 * 86400


def _write_private(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


class State:
    def __init__(self, folder: str | Path):
        self.dir = Path(folder)
        self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        (self.dir / "waiting").mkdir(exist_ok=True, mode=0o700)
        self._key = self._load_key()
        disk = self.dir / "disk.key"
        if not disk.exists():
            _write_private(disk, AESGCM.generate_key(256))
        self._disk = AESGCM(disk.read_bytes())
        self._lock = threading.Lock()
        self._db = sqlite3.connect(self.dir / "queue.db", check_same_thread=False)
        self._db.execute("create table if not exists outbox(id text primary key, kind text, body text, file text, created real, next real, tries int default 0)")
        self._db.commit()

    # ---- key pair: camera sign-ins are sealed for this key in the Admin's browser and can only be opened here
    def _load_key(self):
        path = self.dir / "gateway.key"
        if path.exists():
            return serialization.load_pem_private_key(path.read_bytes(), None)
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        _write_private(path, key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        return key

    @property
    def public_key(self) -> str:
        return base64.b64encode(self._key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()

    def unseal(self, sealed: dict) -> dict:
        oaep = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)
        aes = self._key.decrypt(base64.b64decode(sealed["key"]), oaep)
        return json.loads(AESGCM(aes).decrypt(base64.b64decode(sealed["iv"]), base64.b64decode(sealed["data"]), None))

    # ---- sign-in
    @property
    def account(self) -> dict | None:
        path = self.dir / "account.json"
        return json.loads(path.read_text()) if path.exists() else None

    def save_account(self, account: dict) -> None:
        _write_private(self.dir / "account.json", json.dumps(account).encode())

    # ---- waiting list, survives restarts and internet outages
    def put(self, kind: str, body: dict, data: bytes | None = None) -> str:
        item, name = uuid.uuid4().hex, None
        if data is not None:
            nonce = os.urandom(12)
            name = f"{item}.bin"
            _write_private(self.dir / "waiting" / name, nonce + self._disk.encrypt(nonce, data, None))
        with self._lock:
            self._db.execute("insert into outbox values (?,?,?,?,?,?,0)", (item, kind, json.dumps(body), name, time.time(), 0))
            self._db.commit()
        self._trim()
        return item

    def due(self, limit: int = 20) -> list[dict]:
        with self._lock:
            rows = self._db.execute("select id,kind,body,file,created,tries from outbox where next <= ? order by kind = 'evidence', created limit ?", (time.time(), limit)).fetchall()
        return [dict(id=r[0], kind=r[1], body=json.loads(r[2]), file=r[3], created=r[4], tries=r[5]) for r in rows]

    def read_file(self, name: str) -> bytes:
        raw = (self.dir / "waiting" / name).read_bytes()
        return self._disk.decrypt(raw[:12], raw[12:], None)

    def done(self, item: dict) -> None:
        with self._lock:
            self._db.execute("delete from outbox where id = ?", (item["id"],))
            self._db.commit()
        if item.get("file"):
            (self.dir / "waiting" / item["file"]).unlink(missing_ok=True)

    def later(self, item: dict) -> None:
        with self._lock:
            self._db.execute("update outbox set tries = tries + 1, next = ? where id = ?", (time.time() + min(300, 2 ** min(item["tries"], 8)), item["id"]))
            self._db.commit()

    def waiting(self) -> int:
        with self._lock:
            return self._db.execute("select count(*) from outbox").fetchone()[0]

    def _trim(self) -> None:
        with self._lock:
            old = self._db.execute("select id,file from outbox where created < ? or (file is not null and id not in (select id from outbox where file is not null order by created desc limit ?))",
                                   (time.time() - MAX_WAITING_AGE, MAX_WAITING_FILES)).fetchall()
        for item, name in old:
            self.done({"id": item, "file": name})
