import assert from 'node:assert/strict'
import { detect, stepsFor } from '../src/install/device'
const is = (ua: string, want: string, touch = 0) => { const d = detect({ userAgent: ua, maxTouchPoints: touch }); assert.equal(`${d.device} ${d.browser}${d.inApp ? ' inApp' : ''}`, want); return stepsFor(d) }
const KIT = 'AppleWebKit/537.36 (KHTML, like Gecko)'
is(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${KIT} Chrome/143.0.0.0 Safari/537.36`, 'windows chrome')
is(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${KIT} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, 'windows edge')
assert.match(is('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', 'windows firefox')[0], /Microsoft Edge/)
is(`Mozilla/5.0 (X11; Linux x86_64) ${KIT} Chrome/143.0.0.0 Safari/537.36`, 'linux chrome')
is(`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${KIT} Chrome/143.0.0.0 Safari/537.36`, 'chromeos chrome')
is(`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${KIT} Chrome/143.0.0.0 Safari/537.36`, 'mac chrome')
assert.match(is('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'mac safari')[1], /Add to Dock/)
assert.match(is('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'ios safari', 5)[1], /Add to Home Screen/)
assert.match(is('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1', 'ios chrome')[1], /Add to Home Screen/)
is(`Mozilla/5.0 (Linux; Android 14; Pixel 8) ${KIT} Chrome/143.0.0.0 Mobile Safari/537.36`, 'android chrome')
is(`Mozilla/5.0 (Linux; Android 14; SM-S911B) ${KIT} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`, 'android samsung')
assert.match(is(`Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) ${KIT} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 Instagram 300.0`, 'android chrome inApp')[0], /Open in browser/)
console.log('ALL INSTALL PAGE TESTS PASSED')
