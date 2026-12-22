// RoutePort: a location is read into a page and its selection, navigation writes it back and tells the
// listeners, and each page says what it needs selected before it can show anything.
import test from 'node:test'
import assert from 'node:assert/strict'
import {shellModule} from './fixtures.mjs'

test('a location is read into a page and its selection; unknown pages fall back to the workbench',async()=>{
  const {parseLocation,formatLocation}=await shellModule()
  assert.deepEqual(parseLocation('#/implementation?projectId=p&versionId=v'),{page:'implementation',projectId:'p',versionId:'v'})
  assert.deepEqual(parseLocation('#/projects?projectId=p-1&versionId='),{page:'projects',projectId:'p-1'})
  assert.deepEqual(parseLocation('#/projects?versionId=v'),{page:'projects',versionId:'v'})
  // An identifier is opaque: one with a slash, a blank or a control character names nothing.
  for(const location of ['#/projects?projectId=a%2Fb','#/projects?projectId=%20','#/projects?projectId=%00'])
    assert.deepEqual(parseLocation(location),{page:'projects'},location)
  for(const location of ['','#/','#/nowhere','#/nowhere/sub?projectId=p'])
    assert.deepEqual(parseLocation(location),{page:'workbench'},location)
  assert.deepEqual(parseLocation('#/implementation?projectId=&versionId='),{page:'implementation'})
  assert.equal(formatLocation({page:'workbench'}),'#/workbench')
  assert.equal(formatLocation({page:'projects',projectId:'p',versionId:null}),'#/projects?projectId=p')
  assert.equal(formatLocation({page:'projects',projectId:null}),'#/projects')
  assert.equal(formatLocation({page:'implementation',projectId:'p',versionId:'v'}),'#/implementation?projectId=p&versionId=v')
})

test('navigation writes the location and tells the listeners once; a listener that left hears nothing',async()=>{
  const {createHashRoutePort}=await shellModule()
  let hash=''
  const listeners=new Set()
  const source={getHash:()=>hash,setHash:value=>{hash=value},
    addEventListener(type,listener){listeners.add(listener)},removeEventListener(type,listener){listeners.delete(listener)}}
  const port=createHashRoutePort(source)
  const seen=[]
  const leave=port.subscribe(route=>seen.push(route))
  port.open({page:'settings'})
  assert.deepEqual([hash,seen],['#/settings',[{page:'settings'}]])
  leave()
  port.open({page:'projects',projectId:'p'})
  assert.deepEqual([hash,seen.length],['#/projects?projectId=p',1])
  // A location changed outside the shell reaches the listeners that stayed.
  const staying=[]
  port.subscribe(route=>staying.push(route))
  hash='#/testing'
  for(const listener of listeners)listener()
  assert.deepEqual([port.current(),staying],[{page:'testing'},[{page:'testing'}]])
})

test('a fragment that is not a route, like the target of the skip link, moves nothing; a route changed outside does',async()=>{
  const {createHashRoutePort}=await shellModule()
  let hash='#/settings'
  const listeners=new Set()
  const source={getHash:()=>hash,setHash:value=>{hash=value},
    addEventListener(type,listener){listeners.add(listener)},removeEventListener(type,listener){listeners.delete(listener)}}
  const port=createHashRoutePort(source)
  const seen=[]
  port.subscribe(route=>seen.push(route))
  // The skip link names the main view; a fragment cleared is no page either.
  for(const fragment of ['#w01-main','#top','']){
    hash=fragment
    for(const listener of listeners)listener()
    assert.deepEqual([seen,port.current()],[[],{page:'settings'}],fragment)
  }
  hash='#/projects?projectId=p'
  for(const listener of listeners)listener()
  assert.deepEqual([seen,port.current()],[[{page:'projects',projectId:'p'}],{page:'projects',projectId:'p'}])
})

test('each page says what it needs selected: a version for the five workflows, a project for the components',async()=>{
  const {contextOf,parseLocation,formatLocation,PAGES}=await shellModule()
  assert.deepEqual(['workbench','projects','requirements','architecture','implementation','testing','operations','components','settings','sessions','me']
    .map(page=>[page,contextOf(page)]),[
    ['workbench','none'],['projects','none'],['requirements','version'],['architecture','version'],['implementation','version'],
    ['testing','version'],['operations','version'],['components','project'],['settings','none'],['sessions','none'],['me','none']])
  assert.equal(PAGES.includes('me'),true)
  assert.deepEqual(parseLocation('#/me?projectId=p&versionId=v'),{page:'me',projectId:'p',versionId:'v'})
  assert.equal(formatLocation({page:'me'}),'#/me')
  assert.equal(contextOf('nowhere'),null)
})

test('the left navigation and the top bar name the pages in the order of the design',async()=>{
  const {NAVIGATION}=await shellModule()
  assert.deepEqual(NAVIGATION.map(item=>[item.section??null,item.page]),[
    ['workbench','workbench'],['workbench','projects'],['engineering','requirements'],['engineering','architecture'],
    ['engineering','implementation'],['engineering','testing'],['engineering','operations'],
    ['resources','components'],['resources','settings']])
})
