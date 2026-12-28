// The notification switch of the parent portal, in Chrome, with a pretended server and push service: allowed, blocked, asked again, lost address.
//   APP=http://localhost:4180 OUT=/tmp/portal-shots node push.mjs     needs playwright-core (NODE_PATH) and a build whose VITE_SUPABASE_URL is http://127.0.0.1:54321
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url)('playwright-core')
const A = process.env.APP ?? 'http://localhost:4180', OUT = process.env.OUT ?? '/tmp/portal-shots', br = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' })
mkdirSync(OUT, { recursive: true })
let bad=0; const ok=(v,w)=>{console.log(v?'ok  ':'FAIL',w); if(!v)bad++}
async function open({perm='granted',ua,answer,state={push:false,all:true},sub=null,failFirst=false,slow=0,lang='en',h='#account'}={}){
 const c=await br.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,...(ua?{userAgent:ua}:{})}); const p=await c.newPage(), log=[]; p.setDefaultTimeout(12000); p.on('pageerror',e=>console.log('PAGEERROR',e.message))
 const school={id:'G',name:'Green Valley',logo:null}
 await p.route('**/functions/v1/transport-api',async r=>{const b=r.request().postDataJSON(); log.push(b); let a={ok:true}
  if(b.action==='portal_gate')a={locked:false,signed_out:false,pin:false,minutes:5,passkey:false,school,phone_end:'01',language:'en'}
  if(b.action==='push_key')a={key:'BAAA'}
  if(b.action==='parent_push')state.push=!!b.subscription
  if(b.action==='portal_prefs'&&b.notify)Object.assign(state,b.notify)
  if(b.action==='portal_home')a={now:new Date().toISOString(),school,phone:'+919876500001',name:'Ravi',language:'en',notify:{all:state.all,announcements:true,bus:true,academic:true,important:true},push:state.push,unread:0,device:{name:'x',activated_at:new Date().toISOString(),pin:false,passkey:false,minutes:5},notices:[],children:[]}
  await r.fulfill({json:a,headers:{'access-control-allow-origin':'*'}})})
 await p.addInitScript(([perm,answer,sub,failFirst,slow,lang])=>{localStorage.setItem('transport-parent-token','"x"');localStorage.setItem('parent-language',JSON.stringify(lang))
  window.__perm=perm; window.__shown=[]; window.__sub=sub; let n=0
  Object.defineProperty(Notification,'permission',{get:()=>window.__perm}); Notification.requestPermission=async()=>{window.__gesture=navigator.userActivation.isActive; window.__asked=(window.__asked||0)+1; if(window.__perm==='default'&&answer!=='default')window.__perm=answer||'granted'; return window.__perm}
  const mk=id=>({endpoint:'https://fcm.googleapis.com/'+id,toJSON(){return{endpoint:this.endpoint,keys:{p256dh:'a',auth:'b'}}},unsubscribe:async()=>{window.__sub=null;return true}})
  PushManager.prototype.getSubscription=async()=>window.__sub?mk(window.__sub):null
  PushManager.prototype.subscribe=async function(){const reg=await navigator.serviceWorker.getRegistration('/parent/'); if(!reg.active)throw new Error('no active'); if(slow)await new Promise(r=>setTimeout(r,slow)); if(failFirst&&n++===0)throw new Error('AbortError'); window.__sub='new'; return mk('new')}
  ServiceWorkerRegistration.prototype.showNotification=async(t,o)=>{window.__shown.push(t+'|'+o.body)}},[perm,answer,sub,failFirst,slow,lang])
 await p.goto(A+'/parent/'+h); const sw=p.getByRole('switch').first(); if(h==='#account')await sw.waitFor(); return {p,log,state,sw,c} }
const did=(l,a)=>l.filter(x=>x.action===a)
{ const {p,sw,state,log}=await open({perm:'default',slow:1200}); ok(!await sw.isChecked(),'off at first'); await sw.click(); await p.waitForTimeout(200); ok(await sw.isChecked()&&await p.getByText('Switching on').isVisible(),'the switch moves at once and says what it does'); await p.waitForFunction(()=>window.__shown.length); ok(state.push&&state.all&&await sw.isChecked(),'on, and the server has the address'); ok(await p.evaluate(()=>window.__gesture),'the question comes inside the tap (iPhone)'); ok(await p.evaluate(()=>window.__shown[0].startsWith('Notifications are on')),'a first notification appears')
  await sw.click(); await p.waitForTimeout(700); ok(!await sw.isChecked()&&!state.push&&!state.all,'off again'); ok(await p.evaluate(()=>window.__sub===null),'the address is forgotten'); await p.reload(); await sw.waitFor(); await p.waitForTimeout(900); ok(!await sw.isChecked()&&!state.push,'and it stays off after opening again'); await sw.click(); await p.waitForTimeout(2500); ok(await sw.isChecked()&&state.push,'and on again') }
{ const {p,sw,state}=await open({perm:'denied'}); await sw.click(); await p.getByRole('heading',{name:'Allow notifications on this phone'}).waitFor(); ok(true,'blocked: a tap shows the steps'); await p.waitForTimeout(400); await p.screenshot({path:OUT + '/push-blocked.png'}); await p.evaluate(()=>{window.__perm='granted';dispatchEvent(new Event('focus'))}); await p.waitForFunction(()=>window.__shown.length); ok(state.push&&await sw.isChecked(),'back from the settings: it switches on by itself') }
{ const {p,sw,state}=await open({perm:'default',answer:'default'}); await sw.click(); await p.getByText('was not given permission').waitFor(); ok(!await sw.isChecked()&&!state.push,'question closed: off, with the reason') }
{ const {p,sw,state}=await open({perm:'default',failFirst:true,sub:'old'}); await sw.click(); await p.waitForFunction(()=>window.__shown.length); ok(state.push,'a failed first try is repeated') }
{ const {p,state,log}=await open({perm:'granted',state:{push:false,all:true},h:'#home'}); await p.waitForTimeout(2500); ok(state.push,'after a new access code notifications come back by themselves'); ok(!await p.evaluate(()=>window.__asked),'without asking') }
{ const {p,log}=await open({perm:'granted',state:{push:true,all:true},sub:'old',h:'#home'}); await p.waitForTimeout(1500); ok(!did(log,'parent_push').length,'nothing is sent when all is well') }
{ const {p,log}=await open({perm:'denied',state:{push:true,all:true}}); ok(!await p.getByRole('switch').first().isChecked(),'blocked later in the phone: shown as off') }
for(const l of ['ta','te']){ const {p,sw}=await open({perm:'denied',lang:l}); await sw.click(); await p.locator('.how').waitFor(); await p.waitForTimeout(400); await p.screenshot({path:`${OUT}/push-${l}.png`}) }
{ const c=await br.newContext({viewport:{width:390,height:844},deviceScaleFactor:2}),p=await c.newPage(); await p.goto(A+'/parent/'); ok(await p.title()==='Parent Portal (-by Radx)'&&await p.getByText('Parent Portal (-by Radx)').isVisible(),'the name'); await p.waitForTimeout(900); await p.screenshot({path:OUT + '/push-start.png'}) }
await br.close(); console.log(bad?bad+' failed':'all good'); process.exit(bad?1:0)
