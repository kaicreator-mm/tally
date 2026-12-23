// The tool areas of the shell, as the prototype draws them: the two scope pickers take the width of
// what they name, capped at a quarter of the viewport, and the top-bar tool area stays on one line;
// the workbench keeps its six filters and the reset/refresh pair on one row on the desktop, the pair
// traveling as one group that is never split, wrapping only below a named breakpoint. The layout
// lives in the stylesheet, so a rendered page plus its rules are read together.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {web,i18nModule,shellModule} from './fixtures.mjs'

const css=readFileSync(join(web,'src/shell/views/shell.css'),'utf8')
const blockOf=selector=>{
 const at=css.indexOf(selector+' {')
 assert.ok(at>0,selector+' is styled')
 return css.slice(at,css.indexOf('}',at))
}

test('the scope pickers take the width of what they name, capped at 25vw, and the tool area never wraps',()=>{
 const pickers=blockOf('.w01-scope select')
 assert.match(pickers,/width: auto;/)
 assert.match(pickers,/max-width: 25vw;/)
 assert.match(pickers,/min-width: 0;/)
 assert.match(blockOf('.w01-scope'),/flex-wrap: nowrap;/)
})

test('the workbench tool row keeps the filters and the reset/refresh pair on one desktop line',()=>{
 const row=blockOf('.w01-main .task-filters')
 assert.match(row,/display: flex;/)
 assert.match(row,/flex-wrap: nowrap;/)
 const tools=blockOf('.w01-main .task-filters > .task-tools')
 assert.match(tools,/flex: 0 0 auto;/)
 assert.match(css,/\.w01-main \.task-filters button \{ flex: 0 0 auto; white-space: nowrap; \}/)
 // Below the named breakpoint the row wraps; the narrow rules no longer force the old grid.
 const narrow=css.slice(css.indexOf('@media (max-width: 899px)'))
 assert.ok(narrow.includes('@media (max-width: 767px)'),'the breakpoint comes before the narrow layouts')
 assert.match(narrow,/\.w01-main \.task-filters \{ flex-wrap: wrap; \}/)
 assert.match(css,/\.w01-main \.task-filters > label \{ flex: 1 1 150px; \}/)
 // No rule of the tool row may go back to the old auto-fit grid.
 for(const rule of css.matchAll(/[^{}]*task-filters[^{]*\{[^}]*\}/g))
  assert.equal(rule[0].includes('grid-template'),false,rule[0])
})

test('the narrow top bar keeps the pickers inside the same quarter-viewport cap',()=>{
 const from=css.indexOf('@media (max-width: 767px)'),to=css.indexOf('@media (max-width: 720px)')
 const narrow=css.slice(from,to)
 const block=narrow.slice(narrow.indexOf('.w01-scope select {'))
 assert.match(block,/^\.w01-scope select \{[^}]*max-width: 25vw;/)
 assert.doesNotMatch(block,/max-width: none/)
})

test('the new-project page is a route of the shell, named in both languages, outside the left navigation',async()=>{
 const {parseLocation,formatLocation,contextOf,NAVIGATION}=await shellModule()
 assert.deepEqual(parseLocation('#/project-new'),{page:'project-new'})
 assert.equal(contextOf('project-new'),'none')
 assert.equal(formatLocation({page:'project-new',projectId:'p'}),'#/project-new?projectId=p')
 assert.equal(NAVIGATION.some(item=>item.page==='project-new'),false,'it opens from the projects page, not from the navigation')
 const {W01_MESSAGES}=await i18nModule()
 assert.equal(W01_MESSAGES['zh-CN']['nav.project-new'],'新建项目')
 assert.equal(W01_MESSAGES['en']['nav.project-new'],'New project')
})
