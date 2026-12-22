// Writes src-tauri/release.conf.json: the version and signing settings of one build. The version is never kept in the
// source code, it is always given when a build is started.
//   node release-config.mjs <version>      env: RADX_UPDATE_PUBKEY (public update key), RADX_SIGN_COMMAND, RADX_INSECURE_TEST_API=1
import { writeFileSync } from 'node:fs'
const version = process.argv[2] ?? ''
if (!/^(0|[1-9]\d{0,3})(\.(0|[1-9]\d{0,3})){2}(-(alpha|beta)\.(0|[1-9]\d{0,3}))?$/.test(version)) {
  console.error('Give a version such as 1.2.3, 1.2.3-beta.1 or 1.2.3-alpha.1')
  process.exit(1)
}
const pubkey = (process.env.RADX_UPDATE_PUBKEY ?? '').trim()
const config = {
  version,
  bundle: { createUpdaterArtifacts: Boolean(pubkey), windows: process.env.RADX_SIGN_COMMAND ? { signCommand: process.env.RADX_SIGN_COMMAND } : {} },
  plugins: { updater: { pubkey, endpoints: [], ...(process.env.RADX_INSECURE_TEST_API === '1' ? { dangerousInsecureTransportProtocol: true } : {}) } },
}
writeFileSync(new URL('./src-tauri/release.conf.json', import.meta.url), JSON.stringify(config, null, 2))
console.log(`Version ${version}, update key ${pubkey ? 'set' : 'not set (this build cannot update itself)'}`)
