"""Run manually from repo root with Playwright Python and Chromium, after npm ci in the Web package."""
import tempfile
import os
import subprocess
import pathlib
from playwright.sync_api import sync_playwright, expect
root = pathlib.Path('apps/tally-web').resolve()
script = """
import {createRoot} from 'react-dom/client'
import {Workbench} from './src/features/v220/workbench/Workbench.tsx'
const projects=['P','Q'].map(projectId=>({projectId,name:projectId,versions:[{versionId:'v1',canonicalVersion:'2.2.0'}]}))
const http={async read(path){
  const p=new URL(path,location.href).searchParams
  const projectId=p.get('projectId'),versionId=p.get('versionId')
  if(projectId==='P'&&!versionId)await new Promise(resolve=>setTimeout(resolve,450))
  if(window.offline)return {ok:false,failure:{kind:'offline'}}
  const data=projects.filter(x=>!projectId||x.projectId===projectId).map(x=>({
    key:{projectId:x.projectId,versionId:'v1',taskId:'D2',phase:'implementation'},projectName:x.name,canonicalVersion:'2.2.0',
    startedAt:null,completedAt:null,updatedAt:null,attempts:0,status:'REQUESTED'
  }))
  return {ok:true,value:{data,scope:projectId?{kind:'PROJECT',projectId,versionId}:{kind:'VISIBLE_SET'},
    revision:1,observedAt:'2026-12-20T00:00:00.000Z',completeness:{status:'complete'},allowedActions:[]}}
}}
const root=createRoot(document.getElementById('root'))
function paint(){
 root.render(location.hash.includes('taskId=')?<h1>{location.hash}</h1>:
  <Workbench http={http} subject="reader" projects={projects} timeZone="Asia/Yangon" stage={location.hash==="#/implementation"?"implementation":undefined}/>)
}
window.onhashchange=paint
paint()
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = pathlib.Path(tmp, "main.js")
    subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)], input=script, cwd=root, text=True, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page = browser.new_page()
    page.route("**/*",lambda r: r.fulfill(content_type="text/html", body='<div id="root"></div>'))
    page.goto("http://localhost/#/workbench")
    page.add_style_tag(path=str(js.with_suffix(".css")))
    page.add_script_tag(path=str(js))
    expect(page.locator("th")).to_have_text(["项目","版本","流程","任务","进度"])
    expect(page.get_by_role("group",name="本页任务").locator("strong")).to_have_text(["2","2","0"])
    expect(page.locator("tbody a")).to_have_count(2)
    project, version = page.locator("select").nth(0),page.locator("select").nth(1)
    project.select_option("P")
    version.select_option("v1")
    expect(page.locator("tbody a")).to_have_count(1)
    page.locator("tbody a").click()
    expect(page.locator("h1")).to_contain_text("projectId=P&versionId=v1&taskId=D2")
    page.go_back()
    expect(version).to_have_value("v1")
    expect(page.locator("tbody a")).to_be_focused()
    version.select_option("")
    project.select_option("Q")
    page.wait_for_timeout(550)
    expect(version).to_have_value("")
    expect(page.locator("tbody td").first).to_have_text("Q")
    page.evaluate("window.offline=true")
    page.get_by_text("刷新").click()
    expect(page.get_by_role("alert")).to_contain_text("连接中断")
    expect(page.locator("tbody")).to_have_count(0)
    page.evaluate("window.offline=false")
    page.get_by_role("button",name="重新读取").click()
    expect(page.locator("tbody a")).to_have_count(1)
    page.goto("http://localhost/#/implementation")
    expect(page.locator("th")).to_have_text(["项目","版本","流程","任务","进度","开始时间","完成时间"])
    browser.close()
    print("W03_BROWSER_PASS")
