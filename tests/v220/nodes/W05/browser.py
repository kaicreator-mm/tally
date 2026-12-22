import os,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path('apps/tally-web').resolve()
node=os.environ.get('NODE') or shutil.which('node') or 'node'
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as api:
 b=api.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
 p=b.new_page()
 p.set_default_timeout(4000)
 def mount(src):
  file=Path(tmp,'view.js')
  subprocess.run([node,str(root/'node_modules/esbuild/bin/esbuild'),'--bundle','--loader=tsx','--jsx=automatic','--outfile='+str(file)],input="import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('root'));"+src,text=True,cwd=root,check=True)
  p.set_content('<div id="root"></div>')
  p.add_script_tag(path=str(file))
 btn=lambda title:p.get_by_role("button",name=title,exact=True)
 mount("""
 import {TestEvidence} from './src/features/v220/quality/TestEvidence.tsx'
 import {ReleaseGate,Runtime} from './src/features/v220/delivery/index.tsx'
 const rows=['failed','passed'].map((state,i)=>({state,candidate:'c'+i,caseId:'TS-04',task:'D2',report:'r'+i,qa:'pending'}))
 window.calls=[]
 const decide=async(row,action,reason)=>{window.calls.push({caseId:row.caseId,candidate:row.candidate,action,reason});throw new Error('TEST_REJECT')}
 root.render(<><TestEvidence rows={rows} open={(k,id)=>window.task=id} decide={decide}/><ReleaseGate value={{candidate:'c1',effects:[],staged:true,independent:true,eligible:true,permit:null,unknown:false,conflict:false}}/>
 <Runtime live="v1" checks={[{id:'read',healthy:false}]} inspect={v=>window.op=v}/></>)
 """)
 evidence=p.locator('details.evidence-row').first
 p.get_by_text('TS-04 · c0 · failed').click()
 evidence.get_by_role("button",name="责任任务 D2",exact=True).click()
 assert p.evaluate('window.task')=='D2'
 expect(btn('申请切换')).to_be_disabled()
 btn('回退').click()
 assert p.evaluate('window.op')=='rollback'
 # Both quality action toggles point at the shared inline reason/evidence form.
 return_toggle=evidence.get_by_role("button",name="退回缺陷",exact=True)
 accept_toggle=evidence.get_by_role("button",name="申请验收",exact=True)
 form=p.locator('details.evidence-row').first.locator('form.decision-form')
 expect(return_toggle).to_be_visible()
 expect(accept_toggle).to_be_visible()
 expect(return_toggle).to_have_attribute('aria-expanded','false')
 expect(accept_toggle).to_have_attribute('aria-expanded','false')
 target=return_toggle.get_attribute('aria-controls')
 assert target, '退回缺陷 toggle needs aria-controls'
 assert accept_toggle.get_attribute('aria-controls')==target, 'both toggles must control the same reason form'
 return_toggle.click()
 expect(form).to_be_visible()
 expect(return_toggle).to_have_attribute('aria-expanded','true')
 expect(accept_toggle).to_have_attribute('aria-expanded','false')
 reason=p.get_by_label('退回缺陷 · 原因及证据',exact=True)
 assert reason.get_attribute('id')==target, 'aria-controls must name the labelled reason field'
 submit=p.get_by_role("button",name="确认退回",exact=True)
 # Blank and whitespace-only reasons must not reach the Host callback.
 expect(submit).to_be_disabled()
 reason.fill('   \t  ')
 expect(submit).to_be_disabled()
 form.evaluate("f=>f.requestSubmit()")
 p.wait_for_timeout(100)
 assert p.evaluate('window.calls.length')==0
 expect(form).to_be_visible()
 # A real reason records the exact action/reason, then surfaces the unconfirmed failure state.
 detail='SEC-204 reproduced: candidate evidence mismatch in isolated run'
 reason.fill(detail)
 expect(submit).to_be_enabled()
 submit.click()
 p.wait_for_function("() => window.calls.length === 1")
 calls=p.evaluate('window.calls')
 assert calls==[{'caseId':'TS-04','candidate':'c0','action':'return','reason':detail}], calls
 expect(p.get_by_text('申请未确认，请核对报告。')).to_be_visible()
 expect(form).to_be_visible()
 expect(reason).to_have_value(detail)
 expect(submit).to_be_enabled()
 # The second toggle uses the same form target and can be cancelled cleanly.
 accept_toggle.click()
 expect(accept_toggle).to_have_attribute('aria-expanded','true')
 expect(return_toggle).to_have_attribute('aria-expanded','false')
 accept_reason=p.get_by_label('申请验收 · 原因及证据',exact=True)
 assert accept_reason.get_attribute('id')==target
 accept_reason.fill('retry from the other action')
 btn('取消').click()
 expect(form).to_have_count(0)
 expect(return_toggle).to_have_attribute('aria-expanded','false')
 expect(accept_toggle).to_have_attribute('aria-expanded','false')
 b.close()
print('W05_BROWSER_PASS')
