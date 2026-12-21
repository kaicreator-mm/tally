// The React views bundled once for Node. The components are TypeScript with JSX, which Node cannot
// load as they are, so the web app's own locked esbuild bundles them with React and its server
// renderer into one file. Tests render with that same React, never another copy.
import {createRequire} from 'node:module'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {web} from './fixtures.mjs'

let loading
export function views(){
  loading??=(async()=>{
    const require=createRequire(join(web,'package.json'))
    const built=await require('esbuild').build({
      stdin:{contents:"export * from './src/shell/views/index.tsx'\nexport {createElement} from 'react'\nexport {renderToStaticMarkup} from 'react-dom/server'",
        resolveDir:web,loader:'tsx'},
      bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.tsx':'tsx','.ts':'ts'},logLevel:'silent',
      define:{'process.env.NODE_ENV':'"production"'},
    })
    const dir=mkdtempSync(join(tmpdir(),'tally-w01-views-'))
    const file=join(dir,'views.cjs')
    writeFileSync(file,built.outputFiles[0].text)
    process.on('exit',()=>rmSync(dir,{recursive:true,force:true}))
    const module=await import(pathToFileURL(file).href)
    return module.default??module
  })()
  return loading
}
