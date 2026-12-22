// The browser check of W01: the page as Vite serves it, in front of the real host (see harness.mjs),
// in a real browser driven over the DevTools protocol. The keys are trusted key events, so the tab
// order, the activation of a control by Enter or Space, the implicit submission of the login form and
// the menu closed by Escape are the browser's own doing and not the page's. Every step is keyboard
// first; the pointer is not used. The sections run in order on one host: A claims the first account
// through the page, B makes two projects with it, and the rest sign in and out of that host.
//
// This is a check of the shell mounted alone, not of the product as installed: the registry of the
// pages is wired by I01, and the mount maps HTTP onto the host in I01's place.
//
//   W01_BROWSER=<path to chrome.exe or msedge.exe>     optional; else the usual install places
//   node tests/v220/nodes/W01/browser/check.mjs [--out <dir>]
//
// Prints one line per check and exits 1 when one failed. With --out, screenshots of the wide and the
// narrow page are written there next to the results.
import {spawn} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {start} from './harness.mjs'

const args=process.argv.slice(2)
const out=args.includes('--out')?args[args.indexOf('--out')+1]:undefined
// The password of the first account, claimed through the page below. It is a value for this check.
const PASSWORD='w01-browser-check-pass'
if(out)mkdirSync(out,{recursive:true})

// ---- the browser ----
const roots=['PROGRAMFILES','PROGRAMFILES(X86)','LOCALAPPDATA'].map(name=>process.env[name]).filter(Boolean)
const candidates=[process.env.W01_BROWSER,
  ...roots.map(root=>join(root,'Google/Chrome/Application/chrome.exe')),
  ...roots.map(root=>join(root,'Microsoft/Edge/Application/msedge.exe'))].filter(file=>file&&existsSync(file))
const executable=candidates[0]
if(!executable){console.error('NO BROWSER: no Chrome or Edge found; set W01_BROWSER to the executable');process.exit(2)}

const profile=join(tmpdir(),'tally-w01-browser-'+process.pid)
const browser=spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
const exited=new Promise(resolve=>browser.once('exit',resolve))
const portFile=join(profile,'DevToolsActivePort')
for(let wait=0;wait<150&&!existsSync(portFile);wait++)await new Promise(resolve=>setTimeout(resolve,200))
if(!existsSync(portFile)){browser.kill();process.exit(2)}
const port=Number(readFileSync(portFile,'utf8').split('\n')[0])

const socket=new WebSocket((await (await fetch('http://127.0.0.1:'+port+'/json/version')).json()).webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
let next=0
const waiting=new Map()
socket.onmessage=({data})=>{
  const message=JSON.parse(data)
  if(message.id===undefined)return
  const held=waiting.get(message.id)
  waiting.delete(message.id)
  if(message.error)held.reject(new Error(message.error.message));else held.resolve(message.result)
}
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  const id=++next
  waiting.set(id,{resolve,reject})
  socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))
})
const {targetId}=await send('Target.createTarget',{url:'about:blank'})
const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
const page=(method,params)=>send(method,params,sessionId)
const version=await page('Browser.getVersion')
await page('Page.enable')
await page('Runtime.enable')

const KEYS={Tab:{key:'Tab',code:'Tab',vk:9},Enter:{key:'Enter',code:'Enter',vk:13,text:'\r'},Escape:{key:'Escape',code:'Escape',vk:27},
  ArrowDown:{key:'ArrowDown',code:'ArrowDown',vk:40},ArrowUp:{key:'ArrowUp',code:'ArrowUp',vk:38},Space:{key:' ',code:'Space',vk:32,text:' '},
  Backspace:{key:'Backspace',code:'Backspace',vk:8}}
async function press(name,{shift=false,times=1}={}){
  const {key,code,vk,text}=KEYS[name]
  const event={key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:shift?8:0}
  for(let count=0;count<times;count++){
    await page('Input.dispatchKeyEvent',{type:text?'keyDown':'rawKeyDown',...event,...(text?{text}:{})})
    await page('Input.dispatchKeyEvent',{type:'keyUp',...event})
  }
}
// Text as typed into whatever has the focus.
const type=text=>page('Input.insertText',{text})
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const evaluate=async expression=>{
  const reply=await page('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(reply.exceptionDetails)throw new Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text)
  return reply.result.value
}
const until=async(expression,what,limit=8000)=>{
  for(let wait=0;wait<limit;wait+=50){const value=await evaluate(expression);if(value)return value;await sleep(50)}
  throw new Error('timed out waiting for '+what)
}
const viewport=(width,height)=>page('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
const screenshot=async name=>{
  if(!out)return
  const {data}=await page('Page.captureScreenshot',{format:'png'})
  writeFileSync(join(out,name+'.png'),Buffer.from(data,'base64'))
}

// ---- the mount and its controls ----
const mount=await start()
const control=async op=>{
  const reply=await fetch(mount.origin+'/__w01',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(op)})
  return reply.json()
}
const held=async()=>(await fetch(mount.origin+'/__w01')).json()

// ---- what the page shows ----
const PAGE=`(()=>{
  const q=selector=>document.querySelector(selector)
  const text=selector=>[...document.querySelectorAll(selector)].map(node=>node.textContent.trim())
  const select=label=>{const s=q('select[aria-label="'+label+'"]');return s?{disabled:s.disabled,value:s.value,options:[...s.options].map(o=>o.textContent.trim())}:null}
  const active=document.activeElement
  const focused=active&&active!==document.body?(active.id||(active.tagName+':'+(active.getAttribute('aria-label')||(active.textContent||'').trim().slice(0,12)))):null
  return {
    hash:location.hash.slice(0,80),lang:document.documentElement.lang,
    mains:document.querySelectorAll('main').length,h1:text('h1'),navs:document.querySelectorAll('nav').length,active:focused,
    nav:text('nav[aria-label="主导航"] a'),current:text('nav[aria-label="主导航"] a[aria-current="page"]'),
    crumbs:text('nav[aria-label="面包屑"] li'),account:q('.w01-account')?[...q('.w01-account').children].map(node=>node.textContent.trim()):null,
    project:select('项目'),version:select('版本'),alert:text('[role="alert"]'),
    actions:[...document.querySelectorAll('.w01-actions button')].map(b=>b.textContent.trim()+(b.disabled?' (disabled)':' (enabled)')),
    buttons:[...document.querySelectorAll('main button')].map(b=>b.textContent.trim()+(b.type==='button'?' [type=button]':'')),
    mainText:q('main')?q('main').textContent.replace(/\\s+/g,' ').trim().slice(0,220):null,
    body:document.body.textContent,
    name:(q('#w01-name')||{value:null}).value,passwordLength:(q('#w01-password')||{value:''}).value.length,
    passwordAutocomplete:(q('#w01-password')||{autocomplete:null}).autocomplete,
    nameAutocomplete:(q('#w01-name')||{autocomplete:null}).autocomplete,
    cookie:document.cookie,
    // How far the page is wider than the screen; a vertical scrollbar's width is not an overflow.
    overflow:Math.max(0,document.scrollingElement.scrollWidth-document.documentElement.clientWidth),
    menu:q('.w01-menu')?{display:getComputedStyle(q('.w01-menu')).display,expanded:q('.w01-menu').getAttribute('aria-expanded')}:null,
    side:q('#w01-side')?getComputedStyle(q('#w01-side')).visibility:null,
  }
})()`
const show=async()=>{const {body,...rest}=await evaluate(PAGE);return {...rest,has:text=>body.includes(text)}}
const visit=async url=>{
  await page('Page.navigate',{url})
  await until('document.readyState==="complete"','the page to load')
}
const reload=async()=>{
  await page('Page.reload')
  await until('document.readyState==="complete"','the page to load')
}
// The keyboard starts at a control (by default the first of the page), then real Tab keys walk on.
const TAB_START='.w01-skip, main input, main button'
const startAt=selector=>evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});if(!node)throw new Error('no '+${JSON.stringify(selector)});node.focus()})()`)
const walk=async(target,{from=TAB_START,back=false,limit=40}={})=>{
  if(from)await startAt(from)
  for(let step=0;step<limit;step++){
    await press('Tab',{shift:back})
    const active=(await show()).active
    if(active===null)throw new Error('the keyboard left the page while looking for '+target)
    if(active.startsWith(target))return active
  }
  throw new Error('the keyboard did not reach '+target)
}
const tabOrder=async(count,from=TAB_START)=>{
  if(from)await startAt(from)
  const seen=[]
  for(let step=0;step<count;step++){await press('Tab');seen.push((await show()).active)}
  return seen
}
const signedIn=()=>until('document.querySelector(\'nav[aria-label="主导航"]\')!==null','the shell to be signed in')
const at=title=>until(`document.querySelector('h1')&&document.querySelector('h1').textContent===${JSON.stringify(title)}`,'the '+title+' view')
const projectPicker=()=>walk('SELECT:项目')
const versionPicker=()=>walk('SELECT:版本')
// The location as the shell writes it; on a timeout, what the page shows is told.
const hashIs=async hash=>{
  try{await until(`location.hash===${JSON.stringify(hash)}`,'the location '+hash)}
  catch(error){throw new Error(error.message+'; the page shows '+JSON.stringify(await show()).slice(0,600))}
}
// The expression reading the value of a picker.
const pick=label=>`document.querySelector('select[aria-label="${label}"]').value`
// Once the versions of the project chosen are in: the picker holds the placeholder and that many.
const versionsIn=count=>until(`document.querySelector('select[aria-label="版本"]').options.length===${count+1}`,'the versions of the project')

// ---- the checks ----
const results=[]
const check=(id,what,ok,observed)=>{
  results.push({id,what,ok:ok===true,observed})
  console.log((ok===true?'PASS ':'FAIL ')+id+' '+what+(ok===true?'':' :: '+JSON.stringify(observed)))
  return ok===true
}
// An expected object names the fields it cares about; an expected array is compared whole.
const matches=(actual,expected)=>{
  if(Array.isArray(expected))return JSON.stringify(actual)===JSON.stringify(expected)
  if(expected!==null&&typeof expected==='object')
    return actual!==null&&typeof actual==='object'&&Object.entries(expected).every(([key,value])=>matches(actual[key],value))
  return JSON.stringify(actual)===JSON.stringify(expected)
}
const want=(id,what,page,expect)=>{
  const bad=Object.entries(expect).filter(([key,value])=>!matches(page[key],value))
  return check(id,what,bad.length===0,bad.length===0?undefined:Object.fromEntries(bad.map(([key,value])=>[key,{expected:value,actual:page[key]}])))
}
let errors=0
let made
try{
  // ---- A. the first start, wide ----
  await viewport(1440,900)
  await visit(mount.url)
  await until('document.querySelector("#w01-name")!==null','the first-start view')
  const first=await show()
  await screenshot('1440-first-start')
  want('A1','an empty host offers the first account: one main view, no navigation, the name field focused, a new password of eight characters or more, nothing wider than the screen',first,
    {h1:['创建首个账户'],mains:1,navs:0,active:'w01-name',nameAutocomplete:'username',passwordAutocomplete:'new-password',lang:'zh-CN',overflow:0,cookie:''})
  await press('Tab')
  check('A2','Tab moves from the name to the password',(await show()).active==='w01-password',(await show()).active)
  await press('Tab',{shift:true})
  check('A3','Shift+Tab returns to the name',(await show()).active==='w01-name',(await show()).active)
  await type('owner')
  await press('Tab')
  await type('short')
  await press('Enter')
  await sleep(300)
  const short=await show()
  check('A4','a password under eight characters is not sent: the page stays on the first account and the host was asked nothing but the session',
    short.h1[0]==='创建首个账户'&&(await held()).asked.every(call=>call.method==='GET'),{h1:short.h1,asked:(await held()).asked})
  await press('Backspace',{times:5})
  await type(PASSWORD)
  await press('Enter')
  await signedIn()
  const signed=await show()
  const host=await held()
  const posts=host.asked.filter(call=>call.method==='POST')
  check('A5','Enter on the password claims the first account: one request to the host, which now holds one account',
    host.accounts===1&&posts.length===1&&posts[0].path==='/api/v1/session'&&posts[0].status===200,{accounts:host.accounts,posts})
  want('A6','signed in: one main view with the focus on it, the account named, the session cookie not readable by the page',signed,
    {h1:['工作台'],mains:1,navs:2,active:'w01-main',account:['会话','我的','owner','退出登录'],cookie:'',overflow:0})
  want('A7','nothing to choose yet: the navigation in the order of the design, the breadcrumb, the project picker open and the version picker closed',signed,
    {nav:['工作台','项目','需求','架构','实现','测试','运维','组件库','设置'],current:['工作台'],crumbs:['工作空间','工作台'],
      project:{disabled:false,value:'',options:['选择项目']},version:{disabled:true,value:'',options:['未选择项目']}})
  await screenshot('1440-workbench')
  // The skip link is the first thing the keyboard reaches; Enter follows it to the main view, and
  // the fragment it names is not taken for a page.
  await startAt('.w01-skip')
  await press('Enter')
  await sleep(150)
  want('A8','the skip link puts the focus on the main view; its fragment is not read as a page',await show(),
    {active:'w01-main',hash:'#w01-main',h1:['工作台'],current:['工作台']})
  const wideOrder=await tabOrder(14)
  want('A9','the tab order at 1440 after the skip link: the navigation, the project picker, the session, me, the sign-out, the breadcrumb, then the page',{order:wideOrder},
    {order:['A:工作台','A:项目','A:需求','A:架构','A:实现','A:测试','A:运维','A:组件库','A:设置','SELECT:项目','A:会话','A:我的','BUTTON:退出登录','A:工作空间']})

  // ---- B. two projects, two versions, by keyboard ----
  made=(await control({op:'seed',password:PASSWORD})).made
  const P=made.P,Q=made.Q
  // The identifiers of the two versions of P; v1 is also the name of the first one.
  const v1=P.versions[0].versionId,d2=P.versions[1].versionId
  const pHash=(page,version)=>'#/'+page+'?projectId='+P.projectId+(version?'&versionId='+version:'')
  const qHash=page=>'#/'+page+'?projectId='+Q.projectId
  await reload()
  await signedIn()
  await until('document.querySelector(\'select[aria-label="项目"]\').options.length===3','the two projects in the picker')
  want('B1','two projects are offered by name; a version is chosen only once a project is',await show(),
    {project:{disabled:false,value:'',options:['选择项目','P','Q']},version:{disabled:true,value:'',options:['未选择项目']}})
  await projectPicker()
  await press('ArrowDown')
  await hashIs(pHash('workbench'))
  await versionsIn(2)
  want('B2','choosing P lists its two versions by name and selects none of them',await show(),
    {project:{value:P.projectId},version:{disabled:false,value:'',options:['选择版本','v1','D2']},crumbs:['工作空间','P','工作台'],hash:pHash('workbench')})
  await press('Tab')
  check('B3','Tab reaches the version picker',(await show()).active==='SELECT:版本',(await show()).active)
  await press('ArrowDown')
  await hashIs(pHash('workbench',v1))
  want('B4','choosing v1 puts it in the location and the breadcrumb, by name',await show(),
    {version:{disabled:false,value:v1,options:['选择版本','v1','D2']},crumbs:['工作空间','P','v1','工作台'],hash:pHash('workbench',v1)})
  await walk('A:需求')
  await press('Enter')
  await at('需求')
  const requirements=await show()
  want('B5','Enter on the link of a page opens it with what is selected kept: one heading, the focus on the main view, the breadcrumb',requirements,
    {h1:['需求'],mains:1,active:'w01-main',navs:2,crumbs:['工作空间','P','v1','需求'],hash:pHash('requirements',v1)})
  want('B6','the actions of the scope are offered and disabled: the host allowed none of them on this page',requirements,
    {actions:['draftGraph (disabled)','freezeGraph (disabled)','publishTask (disabled)']})
  check('B7','the page says its view is not registered yet: the registry is wired by the integration task',
    requirements.mainText.includes('此页面的视图尚未注册。'),requirements.mainText)
  await screenshot('1440-requirements')
  await projectPicker()
  await press('ArrowDown')
  await hashIs(qHash('requirements'))
  await versionsIn(1)
  const other=await show()
  want('B8','switching to Q clears the version and lists only the versions of Q',other,
    {project:{value:Q.projectId},version:{disabled:false,value:'',options:['选择版本','v1']},crumbs:['工作空间','Q','需求'],hash:qHash('requirements')})
  check('B9','the workflow page of Q without a version says so',other.mainText.includes('先选择版本'),other.mainText)
  await press('ArrowUp')
  await hashIs(pHash('requirements'))
  await versionsIn(2)
  want('B10','coming back to P does not refill the version: it lists v1 and D2 and selects none',await show(),
    {project:{value:P.projectId},version:{value:'',options:['选择版本','v1','D2']},hash:pHash('requirements')})
  await walk('A:架构')
  await press('Enter')
  await at('架构')
  want('B11','a link of the navigation keeps the project that is selected',await show(),
    {project:{value:P.projectId},hash:pHash('architecture')})

  // ---- C. an answer that arrives after a switch ----
  const qVersions='/api/v1/projects/'+Q.projectId+'/versions'
  await control({op:'hold',path:qVersions})
  await projectPicker()
  await press('ArrowDown')
  await hashIs(qHash('architecture'))
  const loading=await show()
  await press('ArrowUp')
  await versionsIn(2)
  await control({op:'release',path:qVersions})
  await sleep(400)
  const after=await show()
  check('C1','while the versions of Q are answering, the picker says so and offers nothing else',
    loading.version.options.length===1&&loading.version.options[0]==='加载中…'&&loading.hash===qHash('architecture'),
    {version:loading.version.options,hash:loading.hash})
  check('C2','the versions of Q that arrive after switching back do not reach the picker',
    after.project.value===P.projectId&&after.version.options.join()==='选择版本,v1,D2'&&after.hash===pHash('architecture'),
    {project:after.project.value,version:after.version.options,hash:after.hash})

  // ---- D. a link that names a selection ----
  await visit(mount.url+pHash('implementation',d2))
  await at('实现')
  await versionsIn(2)
  want('D1','a link naming P and its second version restores both, after the host showed them',await show(),
    {h1:['实现'],project:{value:P.projectId},version:{value:d2},crumbs:['工作空间','P','D2','实现'],hash:pHash('implementation',d2)})
  await visit(mount.url+'#/implementation?projectId='+P.projectId+'&versionId=not-there')
  await hashIs(pHash('implementation'))
  const unknown=await show()
  want('D2','a link naming a version P does not hold selects the project alone, and the location forgets the version',unknown,
    {project:{value:P.projectId},version:{value:''},crumbs:['工作空间','P','实现'],hash:pHash('implementation')})
  check('D3','the page says a version is needed',unknown.mainText.includes('先选择版本'),unknown.mainText)
  await visit(mount.url+'#/implementation?projectId=ghost&versionId=x')
  await hashIs('#/implementation')
  want('D4','a link naming a project the host does not show selects nothing, not the project selected before, and the location forgets it',await show(),
    {project:{value:''},version:{disabled:true},crumbs:['工作空间','实现'],hash:'#/implementation'})
  // With a version selected before it, a link naming another version P does not hold does not leave
  // that version selected in its place; nor a link naming another project the project selected before.
  await visit(mount.url+pHash('requirements',v1))
  await at('需求')
  await visit(mount.url+'#/implementation?projectId='+P.projectId+'&versionId=not-there')
  await hashIs(pHash('implementation'))
  want('D5','a link naming a version P does not hold does not leave the version selected before it in its place',await show(),
    {project:{value:P.projectId},version:{value:''},crumbs:['工作空间','P','实现'],hash:pHash('implementation')})
  await visit(mount.url+pHash('requirements',v1))
  await at('需求')
  await visit(mount.url+'#/implementation?projectId=ghost&versionId=x')
  await hashIs('#/implementation')
  want('D6','a link naming a project the host does not show does not leave the project and version selected before it in their place',await show(),
    {project:{value:''},version:{disabled:true},crumbs:['工作空间','实现'],hash:'#/implementation'})

  // ---- E. a refused sign-in ----
  await walk('BUTTON:退出登录')
  await press('Enter')
  await at('登录工作空间')
  want('E1','Enter on the sign-out returns to the sign-in: one main view, no navigation, the focus on the name',await show(),
    {h1:['登录工作空间'],mains:1,navs:0,active:'w01-name',name:''})
  await type('owner')
  await press('Tab')
  await type('not-the-password-1')
  await press('Enter')
  await until('document.querySelector(\'[role="alert"]\')!==null','the refusal')
  const refused=await show()
  want('E2','a wrong password: one message, the name kept, the password gone, the focus back on the name',refused,
    {alert:['用户名或密码不正确。'],name:'owner',passwordLength:0,active:'w01-name',navs:0})
  check('E3','neither the code of the refusal nor the password typed is on the page',
    !refused.has('AUTH_FAILED')&&!refused.has('not-the-password-1'),refused.mainText)
  const answer=(await held()).asked.filter(call=>call.method==='POST').at(-1)
  check('E4','the host answered the sign-in with its one refusal',answer?.code==='AUTH_FAILED'&&answer?.status===401,answer)

  // ---- F. a session that ends, and the page it comes back to ----
  await press('Tab')
  await type(PASSWORD)
  await press('Enter')
  await signedIn()
  await visit(mount.url+'#/workbench')
  await until(`${pick('项目')}===''`,'nothing selected')
  await projectPicker()
  await press('ArrowDown')
  await hashIs(pHash('workbench'))
  await versionsIn(2)
  await versionPicker()
  await press('ArrowDown')
  await hashIs(pHash('workbench',v1))
  await walk('A:需求')
  await press('Enter')
  await at('需求')
  const before=await show()
  await control({op:'expire'})
  // The only read the shell makes once signed in, with no page view registered yet, is the versions of
  // a project as it is chosen; choosing Q is what meets the refusal.
  await projectPicker()
  await press('ArrowDown')
  await at('登录工作空间')
  want('F1','a session the host forgot ends at the sign-in when the next read is refused; the location keeps the page as it then was',await show(),
    {h1:['登录工作空间'],navs:0,active:'w01-name',hash:qHash('requirements')})
  await type('owner')
  await press('Tab')
  await type(PASSWORD)
  await press('Enter')
  await signedIn()
  await at('需求')
  const again=await show()
  want('F2','signing in again comes back to that page and that project; the version of P chosen before is not carried into Q',again,
    {h1:['需求'],crumbs:['工作空间','Q','需求'],hash:qHash('requirements'),version:{value:''}})

  // ---- G. a host that cannot be reached ----
  await control({op:'down'})
  await reload()
  await at('无法连接宿主')
  want('G1','a host that cannot be reached: one main view saying so, a retry control of type button, no navigation, the focus on the view',await show(),
    {h1:['无法连接宿主'],mains:1,navs:0,active:'w01-main',buttons:['重试 [type=button]']})
  await screenshot('1440-offline')
  await control({op:'up'})
  await press('Tab')
  check('G2','Tab reaches the retry control',(await show()).active==='BUTTON:重试',(await show()).active)
  await press('Enter')
  await signedIn()
  const resumed=await show()
  check('G3','retry once the host can be reached signs in with the session the browser still holds, and comes back to the page',
    resumed.h1[0]==='需求'&&resumed.hash===again.hash,{h1:resumed.h1,hash:resumed.hash})

  // ---- H. a host answering outside the contract ----
  await control({op:'odd',on:true})
  await reload()
  await at('无法确认会话')
  const odd=await show()
  check('H1','a session answered outside the contract: one main view naming the code the page judged it by, a retry control, no navigation',
    odd.mains===1&&odd.navs===0&&odd.buttons.join()==='重试 [type=button]'&&odd.alert.join()==='BAD_REPLY',
    {mains:odd.mains,navs:odd.navs,buttons:odd.buttons,alert:odd.alert})
  await control({op:'odd',on:false})
  await press('Tab')
  await press('Enter')
  await signedIn()
  check('H2','retry once the host answers inside the contract again signs in',(await show()).h1[0]==='需求',(await show()).h1)

  // ---- I. narrow ----
  await viewport(390,844)
  await reload()
  await signedIn()
  await sleep(200)
  const narrow=await show()
  want('I1','at 390 the page fits the width, the navigation is hidden and closed, and the menu button is offered',narrow,
    {overflow:0,side:'hidden',menu:{display:'block',expanded:'false'},h1:['需求']})
  await screenshot('390-closed')
  const narrowOrder=await tabOrder(7)
  want('I2','the tab order at 390 after the skip link skips the closed navigation: the menu button, the pickers, the session, me, the sign-out, the breadcrumb',{order:narrowOrder},
    {order:['BUTTON:菜单','SELECT:项目','SELECT:版本','A:会话','A:我的','BUTTON:退出登录','A:工作空间']})
  await walk('BUTTON:菜单')
  await press('Enter')
  want('I3','Enter on the menu button opens the navigation, with the keyboard on its first link',await show(),
    {menu:{display:'block',expanded:'true'},side:'visible',active:'A:工作台',overflow:0})
  await screenshot('390-open')
  await press('Tab')
  await press('Tab')
  check('I4','Tab moves on through the links of the navigation',(await show()).active==='A:需求',(await show()).active)
  await press('Escape')
  want('I5','Escape closes the navigation and returns the focus to the menu button',await show(),
    {menu:{expanded:'false'},side:'hidden',active:'BUTTON:菜单'})
  // The open navigation covers the button that opened it; it has a close control of its own.
  await press('Enter')
  await press('Tab',{shift:true})
  check('I6','Shift+Tab from the first link reaches the close control of the menu',(await show()).active==='BUTTON:关闭菜单',(await show()).active)
  await press('Enter')
  want('I7','Enter on the close control closes the navigation and returns the focus to the menu button',await show(),
    {menu:{expanded:'false'},side:'hidden',active:'BUTTON:菜单'})
  await press('Enter')
  await walk('A:需求',{from:null})
  await press('Enter')
  await at('需求')
  want('I8','a page chosen in the menu, the page already open, keeps the keyboard on the main view with the menu closed',await show(),
    {h1:['需求'],menu:{expanded:'false'},side:'hidden',active:'w01-main',overflow:0})
  await screenshot('390-requirements')
  await walk('BUTTON:退出登录')
  await press('Enter')
  await at('登录工作空间')
  want('I9','the sign-in view fits the narrow screen, with the focus on the name',await show(),
    {h1:['登录工作空间'],overflow:0,active:'w01-name',mains:1})
  await screenshot('390-login')

  // ---- J. wide again ----
  await viewport(1440,900)
  await sleep(200)
  want('J1','back at 1440 the sign-in view fits and keeps the focus on the name; there is no navigation without a session',await show(),
    {overflow:0,side:null,mains:1,navs:0,active:'w01-name'})
}catch(error){
  errors++
  console.log('ERROR '+String(error.stack??error))
}finally{
  socket.close()
  // The browser lets go of its profile only once it has exited.
  browser.kill()
  await Promise.race([exited,sleep(5000)])
  await mount.close()
  for(let attempt=0;attempt<10;attempt++){
    try{rmSync(profile,{recursive:true,force:true});break}catch{await sleep(300)}
  }
}
if(out)writeFileSync(join(out,'results.json'),JSON.stringify({browser:version.product,executable,results,errors},null,2)+'\n')
const bad=results.filter(result=>!result.ok).length+errors
console.log(JSON.stringify({checks:results.length,passed:results.length-bad+errors,failed:bad,browser:version.product}))
process.exit(bad===0?0:1)
