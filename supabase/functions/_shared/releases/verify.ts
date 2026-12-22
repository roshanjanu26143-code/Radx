// Server-side checks of an uploaded Windows installer. The file is only read, never run.
//  * it is a real Windows program (PE file) and the version embedded in it is known;
//  * its Windows (Authenticode) signature covers exactly these bytes. Whether Windows TRUSTS the certificate can only be
//    checked on Windows: the Super Owner confirms that, and the installed app checks it again before every update;
//  * its RADX update signature (minisign / Ed25519) was made with the private key that belongs to the RADX update key.
import { blake2b } from "npm:@noble/hashes@1.8.0/blake2b";

export type SignatureStatus = "unsigned" | "invalid" | "signed";
export type Installer = { version: string | null; product: string | null; signature_status: SignatureStatus; signature_subject: string | null };
type Bytes = Uint8Array<ArrayBuffer>;

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (b: Bytes) => hex(await crypto.subtle.digest("SHA-256", b));

function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  for (let i = hay.indexOf(needle[0], from); i !== -1 && i <= hay.length - needle.length; i = hay.indexOf(needle[0], i + 1)) {
    let j = 1;
    while (j < needle.length && hay[i + j] === needle[j]) j++;
    if (j === needle.length) return i;
  }
  return -1;
}

/** Reads one text value ("ProductVersion") from the version information Windows shows under Properties > Details. */
function versionString(file: Uint8Array, key: string): string | null {
  const utf16 = (s: string) => Uint8Array.from([...s].flatMap((c) => [c.charCodeAt(0), 0]));
  const start = indexOf(file, utf16(key + "\0"));
  if (start < 0) return null;
  let i = start + (key.length + 1) * 2;
  while (i + 1 < file.length && i < start + (key.length + 1) * 2 + 4 && !file[i] && !file[i + 1]) i += 2;
  let out = "";
  for (; i + 1 < file.length && out.length < 80; i += 2) {
    const c = file[i] | (file[i + 1] << 8);
    if (!c) break;
    out += String.fromCharCode(c);
  }
  return out.trim() || null;
}

// ---- the few DER structures needed to read a signature
type Node = { tag: number; body: Uint8Array };
function der(b: Uint8Array): Node[] {
  const out: Node[] = [];
  for (let i = 0; i + 1 < b.length;) {
    const tag = b[i++];
    let len = b[i++];
    if (len & 0x80) { let n = len & 0x7f; if (!n || n > 4) throw new Error("bad length"); len = 0; while (n--) len = len * 256 + b[i++]; }
    if (i + len > b.length) throw new Error("bad length");
    out.push({ tag, body: b.subarray(i, i + len) });
    i += len;
  }
  return out;
}
/** Digest that was signed, and the name on the signer's certificate. */
function readPkcs7(blob: Uint8Array): { content: Uint8Array; subject: string | null } {
  const signed = der(der(der(der(blob)[0].body)[1].body)[0].body);
  const signerSerial = hex(der(der(der(signed[signed.length - 1].body)[0].body)[1].body)[1].body);
  let subject: string | null = null;
  for (const cert of der(signed.find((n) => n.tag === 0xa0)?.body ?? new Uint8Array())) {
    if (cert.tag !== 0x30) continue;
    const tbs = der(der(cert.body)[0].body);
    const at = tbs[0].tag === 0xa0 ? 1 : 0;
    if (hex(tbs[at].body) !== signerSerial) continue;
    for (const rdn of der(tbs[at + 4].body)) for (const pair of der(rdn.body)) {
      const [oid, value] = der(pair.body);
      if (hex(oid.body) === "550403") subject = value.tag === 0x1e ? new TextDecoder("utf-16be").decode(value.body) : new TextDecoder().decode(value.body);
    }
  }
  return { content: signed[2].body, subject };
}

export async function readInstaller(file: Bytes): Promise<Installer | null> {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 1024 || v.getUint16(0, true) !== 0x5a4d) return null; // "MZ"
  const pe = v.getUint32(0x3c, true);
  if (pe + 200 > file.length || v.getUint32(pe, true) !== 0x4550) return null; // "PE\0\0"
  const opt = pe + 24, magic = v.getUint16(opt, true);
  if (magic !== 0x10b && magic !== 0x20b) return null;
  if (v.getUint16(pe + 22, true) & 0x2000) return null; // a DLL is not an installer
  const checksum = opt + 64, entry = opt + (magic === 0x20b ? 112 : 96) + 32;
  const certAt = v.getUint32(entry, true), certSize = v.getUint32(entry + 4, true);
  const info: Installer = { version: versionString(file, "ProductVersion"), product: versionString(file, "ProductName"), signature_status: "unsigned", signature_subject: null };
  if (!certAt || !certSize) return info;
  info.signature_status = "invalid";
  // Nothing may follow the signature: extra data there would not be covered by it.
  if (certAt + certSize !== file.length || certAt < entry + 8 || v.getUint16(certAt + 6, true) !== 2) return info;
  try {
    const { content, subject } = readPkcs7(file.subarray(certAt + 8, certAt + v.getUint32(certAt, true)));
    const covered = new Uint8Array(certAt - 12);
    covered.set(file.subarray(0, checksum), 0);
    covered.set(file.subarray(checksum + 4, entry), checksum);
    covered.set(file.subarray(entry + 8, certAt), entry - 4);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", covered));
    if (indexOf(content, digest) >= 0) { info.signature_status = "signed"; info.signature_subject = subject; }
  } catch { /* unreadable signature stays invalid */ }
  return info;
}

const b64 = (s: string) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0)) as Bytes;
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Checks a Tauri update signature (.sig file) against the RADX public update key. Both are base64 of a minisign text. */
export async function verifyUpdateSignature(file: Bytes, signature: string, publicKey: string): Promise<boolean> {
  try {
    const key = b64(new TextDecoder().decode(b64(publicKey)).trim().split("\n")[1]);
    const lines = new TextDecoder().decode(b64(signature)).trim().split("\n");
    const sig = b64(lines[1]), trusted = lines[2].replace(/^trusted comment: /, "").replace(/\r$/, ""), global = b64(lines[3]);
    if (key.length !== 42 || sig.length !== 74 || global.length !== 64 || !same(key.subarray(2, 10), sig.subarray(2, 10))) return false;
    if (String.fromCharCode(sig[0], sig[1]) !== "ED") return false; // only the hashed format
    const pub = await crypto.subtle.importKey("raw", key.slice(10), "Ed25519", false, ["verify"]);
    const comment = new TextEncoder().encode(trusted), signedComment = new Uint8Array(64 + comment.length);
    signedComment.set(sig.subarray(10), 0); signedComment.set(comment, 64);
    return await crypto.subtle.verify("Ed25519", pub, sig.slice(10), blake2b(file, { dkLen: 64 }) as Bytes) && await crypto.subtle.verify("Ed25519", pub, global, signedComment);
  } catch { return false; }
}

export function imageType(b: Uint8Array): string | null {
  const h = hex(b.subarray(0, 12));
  return h.startsWith("89504e470d0a1a0a") ? "image/png" : h.startsWith("ffd8ff") ? "image/jpeg" : h.startsWith("52494646") && h.slice(16) === "57454250" ? "image/webp" : null;
}
