// The shell as it renders: one main view per page, a breadcrumb, the navigation in the order of the
// design, the login and the first start, the host that cannot be reached, the page that needs a project,
// an action nobody allowed, a failure named by its code. Rendered on the server with the real React.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {deferred,fakeHttp,fakeRoutePort,failed,ok,readOf,session,settle,shellModule,signedIn,versionsRead,web} from './fixtures.mjs'
import {views} from './render.mjs'

const count=(html,tag)=>html.split('<'+tag).length-1
// React's server markup writes some attribute names in camel case (autoComplete, minLength); HTML
// attribute names are case-insensitive, so only attribute names are lowercased before matching.
const norm=html=>html.replace(/\s[A-Za-z][\w:.-]*(?==")/g,name=>name.toLowerCase())
const main=html=>html.slice(html.indexOf('<main'),html.indexOf('</main>'))

async function render(app,{locale='zh-CN',registry}={}){
  const view=await views()
  return norm(view.renderToStaticMarkup(view.createElement(view.App,{shell:app,locale,registry:registry??{}})))
}
async function anonymous(answer){
  const http=fakeHttp()
  http.on('GET','/session',answer)
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  return app
}
async function atVersion(app,http,projectId,versionId){
  http.on('GET',`/projects/${projectId}/versions`,ok(versionsRead(projectId,versionId)))
  app.selectProject(projectId)
  await settle()
  app.selectVersion(versionId)
  await settle()
}

test('signed out: the login view is the one main view, with a name field, a password field and no navigation',async()=>{
  const html=await render(await anonymous(failed(401,'SESSION_REQUIRED',{actions:['login']})))
  assert.equal(count(html,'main'),1)
  assert.match(html,/<input[^>]*autocomplete="username"/)
  assert.match(html,/<input[^>]*type="password"[^>]*autocomplete="current-password"/)
  assert.equal(count(html,'nav'),0)
  assert.match(html,/登录/)
  assert.doesNotMatch(html,/会话|工作台/)
})

test('an empty host offers the first account: a new password of eight characters or more',async()=>{
  const html=await render(await anonymous(failed(401,'SESSION_REQUIRED',{actions:['setup']})))
  assert.match(html,/首个/)
  assert.match(html,/<input[^>]*type="password"[^>]*autocomplete="new-password"[^>]*minlength="8"/)
})

test('a failed login shows one message, the name that was typed, and no password',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  http.on('POST','/session',failed(401,'AUTH_FAILED',{actions:['login']}))
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  await app.login('alice','hunter2')
  const html=await render(app)
  assert.match(html,/<input[^>]*autocomplete="username"[^>]*value="alice"/)
  assert.equal(/<input[^>]*type="password"[^>]*value=/.test(html),false)
  assert.equal(html.includes('hunter2'),false)
  assert.equal(html.includes('AUTH_FAILED'),false)
  assert.match(html,/用户名或密码/)
})

test('offline: one main view saying the host cannot be reached, with a retry control',async()=>{
  const html=await render(await anonymous({ok:false,failure:{kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}}))
  assert.equal(count(html,'main'),1)
  assert.match(main(html),/无法连接/)
  assert.match(main(html),/<button[^>]*type="button"[^>]*>重试/)
  assert.equal(count(html,'nav'),0)
})

test('signed in: one main landmark, one heading, a breadcrumb, the left navigation in order, session left of me',async()=>{
  const {app}=await signedIn()
  const html=await render(app)
  assert.equal(count(html,'main'),1)
  assert.equal(count(html,'h1'),1)
  assert.match(html,/<nav[^>]*aria-label="主导航"/)
  assert.match(html,/<nav[^>]*aria-label="面包屑"/)
  const order=['工作台','项目','需求','架构','实现','测试','运维','组件库','设置'].map(label=>html.indexOf('>'+label+'<'))
  assert.ok(order.every(at=>at>0),JSON.stringify(order))
  assert.deepEqual(order,[...order].sort((a,b)=>a-b))
  assert.ok(html.indexOf('>会话<')<html.indexOf('>我的<'))
  assert.match(html,/<a[^>]*href="#\/me"[^>]*>我的<\/a>/)
  // The project and the version are chosen in the top bar; the version only once a project is.
  assert.match(html,/<select[^>]*aria-label="项目"/)
  assert.match(html,/<select[^>]*aria-label="版本"[^>]*disabled|<select[^>]*disabled[^>]*aria-label="版本"/)
  assert.match(html,/>alice</)
  // The first thing the keyboard reaches skips to the main view, and names it by its identifier.
  assert.match(html,/^<a class="w01-skip" href="#w01-main">跳到主要内容<\/a>/)
  // On a narrow screen the navigation is hidden until the menu opens it; hidden, it is out of the tab order.
  const css=readFileSync(join(web,'src/shell/views/shell.css'),'utf8')
  const narrow=css.slice(css.indexOf('@media (max-width: 1023px)'))
  assert.match(narrow,/\.w01-side \{[^}]*visibility: hidden;/)
  assert.match(narrow,/\.w01-side\.is-open \{[^}]*visibility: visible;/)
  // The menu names what it opens, and the main view takes focus.
  assert.match(html,/<button[^>]*aria-expanded="false"[^>]*aria-controls="w01-side"/)
  assert.match(html,/<main id="w01-main"[^>]*tabindex="-1"/)
})

test('without a project the workflow page says a project is needed and points to the projects page',async()=>{
  const {app}=await signedIn()
  app.navigate({page:'implementation'})
  const html=await render(app)
  assert.match(main(html),/先选择项目/)
  assert.match(main(html),/href="#\/projects"/)
})

test('with a project and no version the workflow page says which version is missing',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  app.selectProject('p')
  await settle()
  app.navigate({page:'implementation'})
  const html=await render(app)
  assert.match(main(html),/先选择版本/)
  assert.doesNotMatch(main(html),/先选择项目/)
})

test('the version picker and the breadcrumb name a version by its canonical version, never by its identifier',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(readOf({kind:'PROJECT',projectId:'p',versionId:null},
    [{versionId:'id_042',canonicalVersion:'v1',revision:1},{versionId:'id_043',canonicalVersion:'D2',revision:2}],['bindProject','createVersion'])))
  app.selectProject('p')
  await settle()
  app.selectVersion('id_042')
  app.navigate({page:'implementation'})
  const html=await render(app)
  assert.match(html,/<option value="id_042"(?: selected="")?>v1</)
  assert.match(html,/<option value="id_043">D2</)
  assert.match(html,/<nav class="w01-crumbs"[^>]*>(?:(?!<\/nav>).)*<li>v1<\/li>/)
  assert.doesNotMatch(html,/>id_04\d</)
  // The link out of the page still names the identifier, which is what the location is made of.
  assert.match(html,/href="#\/testing\?projectId=p&amp;versionId=id_042"/)
})

test('a page whose view is not registered yet says so: the registry is wired elsewhere',async()=>{
  const {app,http}=await signedIn()
  await atVersion(app,http,'p','p-v1')
  app.navigate({page:'implementation'})
  const html=await render(app)
  assert.match(main(html),/尚未注册/)
  const wired=await render(app,{registry:{implementation:()=>null}})
  assert.doesNotMatch(main(wired),/尚未注册/)
})

test('an action is offered only where it was allowed, and otherwise shown disabled with the reason',async()=>{
  const {app,http}=await signedIn()
  app.navigate({page:'components'})
  const before=await render(app)
  assert.match(main(before),/<button[^>]*disabled[^>]*>createVersion<\/button>/)
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  app.selectProject('p')
  await settle()
  const after=await render(app)
  assert.match(main(after),/<button[^>]*>createVersion<\/button>/)
  assert.doesNotMatch(main(after),/<button[^>]*disabled[^>]*>createVersion<\/button>/)
})

test('a failure is shown by its code and its trace, never by a server message, with a retry',async()=>{
  const {app,http}=await signedIn()
  await atVersion(app,http,'p','p-v1')
  await app.read('tasks',()=>failed(503,'SOURCE_UNAVAILABLE',{retryable:true,traceId:'trace-7'}))
  const html=await render(app)
  assert.match(main(html),/SOURCE_UNAVAILABLE/)
  assert.match(main(html),/trace-7/)
  assert.match(main(html),/重试/)
})

test('a page that is only partly there says so and keeps what it has',async()=>{
  const {app,http}=await signedIn()
  await atVersion(app,http,'p','p-v1')
  const partly={data:[{taskId:'12'}],scope:{kind:'PROJECT',projectId:'p',versionId:'p-v1'},revision:1,
    observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'partial',gaps:['source:github']},allowedActions:[]}
  await app.read('tasks',()=>ok(partly))
  const html=await render(app)
  assert.match(main(html),/部分数据/)
  assert.match(main(html),/source:github/)
})

test('both languages render the same shell',async()=>{
  const app=await anonymous(failed(401,'SESSION_REQUIRED',{actions:['login']}))
  const en=await render(app,{locale:'en'})
  assert.match(en,/Sign in/)
  assert.doesNotMatch(en,/登录/)
})

test('a read that is still on its way is announced, not shown as empty',async()=>{
  const {app,http}=await signedIn()
  await atVersion(app,http,'p','p-v1')
  const held=deferred()
  http.on('GET','/tasks?projectId=p',()=>held.promise)
  const reading=app.read('tasks',()=>http.read('/tasks?projectId=p'))
  const html=await render(app)
  assert.match(main(html),/加载中/)
  assert.doesNotMatch(main(html),/暂无/)
  held.resolve(failed(503,'SOURCE_UNAVAILABLE'))
  await reading
})

test('a read that is fully there and fine says nothing: no card is put up for it',async()=>{
  const {app}=await signedIn()
  assert.equal(await app.read('inbox',()=>ok(readOf({kind:'GLOBAL'},[],['savePreferences'])),{expect:'global'}),true)
  const html=await render(app)
  assert.doesNotMatch(html,/w01-reads/)
})

test('the narrow menu has a close control of its own, inside it, naming what it closes',async()=>{
  const html=await render((await signedIn()).app)
  assert.match(html,/<aside[^>]*>(?:(?!<\/aside>).)*<button[^>]*class="w01-close"[^>]*aria-controls="w01-side"[^>]*>关闭菜单</)
})

test('a host answering outside the contract: one main view naming the code, with a retry control and no navigation',async()=>{
  const html=await render(await anonymous(failed(500,'HOST_DOWN',{retryable:true})))
  assert.equal(count(html,'main'),1)
  assert.equal(count(html,'nav'),0)
  assert.match(main(html),/HOST_DOWN/)
  assert.match(main(html),/<button[^>]*type="button"[^>]*>重试/)
})

test('a link of the navigation, of the breadcrumb and of the account names the page and what is selected',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  app.selectProject('p')
  await settle()
  app.selectVersion('p-v1')
  app.navigate({page:'requirements'})
  const html=await render(app)
  const selected='\\?projectId=p&amp;versionId=p-v1"'
  assert.match(html,new RegExp('<a[^>]*href="#/testing'+selected+'[^>]*>测试<'))
  assert.match(html,new RegExp('<a[^>]*href="#/workbench'+selected+'[^>]*>工作台<'))
  assert.match(html,new RegExp('<a[^>]*href="#/sessions'+selected+'[^>]*>会话<'))
  assert.match(html,new RegExp('<a[^>]*href="#/me'+selected+'[^>]*>我的<'))
  // With nothing selected, the same links name the page alone.
  const bare=await render((await signedIn()).app)
  assert.match(bare,/<a[^>]*href="#\/testing"[^>]*>测试</)
  assert.match(bare,/<a[^>]*href="#\/me"[^>]*>我的</)
})
