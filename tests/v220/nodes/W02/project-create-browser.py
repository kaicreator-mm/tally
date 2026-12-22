from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from playwright.sync_api import sync_playwright, expect
import os

root = Path('apps/tally-web').resolve()
source = """
import {createRoot} from 'react-dom/client'
import {ProjectList} from './src/features/v220/projects/index.tsx'
const rows=[]
let nextId=0
const ports={create:async(name,repository)=>({projectId:'p'+(++nextId),name,repository,live:null,versions:[]})}
createRoot(document.getElementById('root')).render(<ProjectList initial={rows} ports={ports} lang="zh-CN"/>)
"""
with TemporaryDirectory() as d, sync_playwright() as pw:
    js = Path(d, 'app.js')
    run(['node', str(root/'node_modules/esbuild/bin/esbuild'), '--bundle', '--loader=tsx', '--jsx=automatic', '--outfile='+str(js)], input=source, cwd=root, text=True, check=True)
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    p = b.new_page()
    p.set_default_timeout(4000)
    p.set_content('<div id="root"></div>')
    p.add_script_tag(path=str(js))
    button = lambda name: p.get_by_role('button', name=name, exact=True)

    p.get_by_label('仓库（可选，owner/repo）').fill('')
    p.get_by_label('名称').fill('No Repo')
    button('新建项目').click()
    expect(p.get_by_text('No Repo · 当前运行 未发布')).to_be_visible()
    print('EMPTY_REPOSITORY_CREATE_PASS')

    button('项目').click()
    p.get_by_label('名称').fill('No Repo')
    button('新建项目').click()
    expect(p.get_by_text('已存在同名项目，请在该项目内新建版本。')).to_be_visible()
    print('DUPLICATE_PROJECT_MESSAGE_PASS')

    p.get_by_label('名称').fill('Bad Repo')
    p.get_by_label('仓库（可选，owner/repo）').fill('invalid')
    button('新建项目').click()
    expect(p.get_by_text('仓库可留空；绑定远程仓库时请使用 owner/repo 格式。')).to_be_visible()
    print('INVALID_REPOSITORY_MESSAGE_PASS')

    p.get_by_label('名称').fill('Valid Repo')
    p.get_by_label('仓库（可选，owner/repo）').fill('org/valid')
    button('新建项目').click()
    expect(p.get_by_text('Valid Repo · 当前运行 未发布')).to_be_visible()
    print('VALID_REPOSITORY_CREATE_PASS')
    b.close()
