#!/usr/bin/env bash
# Builds small real Windows installers for the tests: unsigned, signed with a throwaway certificate, and changed after signing.
# Needs: nsis osslsigncode openssl node. Usage: make-fixtures.sh <empty folder>
set -euo pipefail
cd "$1"
cat > a.nsi <<'NSI'
Unicode true
Name "RADX Acadamix"
OutFile "unsigned.exe"
RequestExecutionLevel user
VIProductVersion "1.2.3.0"
VIAddVersionKey "ProductName" "RADX Acadamix"
VIAddVersionKey "FileDescription" "RADX Acadamix"
VIAddVersionKey "FileVersion" "1.2.3"
VIAddVersionKey "LegalCopyright" "RADX"
VIAddVersionKey "ProductVersion" "1.2.3-beta.4"
Section
SectionEnd
NSI
makensis -V1 a.nsi
openssl req -x509 -newkey rsa:2048 -nodes -keyout c.key -out c.pem -days 2 -subj "/C=IN/O=RADX Test/CN=RADX Test Publisher" -addext "extendedKeyUsage=codeSigning" 2>/dev/null
osslsigncode sign -h sha256 -certs c.pem -key c.key -in unsigned.exe -out signed.exe >/dev/null
node -e 'const f=require("fs"),b=f.readFileSync("signed.exe");b[3000]^=1;f.writeFileSync("changed.exe",b);f.writeFileSync("appended.exe",Buffer.concat([f.readFileSync("signed.exe"),Buffer.alloc(8)]))'
npx --yes @tauri-apps/cli@2 signer generate --ci -p "" -w u.key >/dev/null 2>&1
npx --yes @tauri-apps/cli@2 signer sign -f u.key -p "" signed.exe >/dev/null 2>&1
