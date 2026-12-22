// Runs the same checks as the RADX server on an installer:
//   deno run --allow-read check-installer.ts <setup.exe> <setup.exe.sig> <public key> <version> [--require-signed]
import { readInstaller, sha256, verifyUpdateSignature } from "../../../supabase/functions/_shared/releases/verify.ts";
const [exe, sig, key, version, strict] = Deno.args;
const file = Deno.readFileSync(exe);
const info = await readInstaller(file);
const report = { file: exe.split(/[\\/]/).pop(), size: file.length, sha256: await sha256(file), ...info, update_signature_ok: await verifyUpdateSignature(file, Deno.readTextFileSync(sig), key) };
console.log(JSON.stringify(report, null, 2));
if (info?.version !== version || !report.update_signature_ok || info.signature_status === "invalid" || (strict && info.signature_status !== "signed")) { console.error("The RADX server would refuse this installer."); Deno.exit(1); }
