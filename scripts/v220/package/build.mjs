import {join} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {readFileSync,readdirSync} from 'node:fs'
const root=fileURLToPath(new URL('../../../apps/tally-web/',import.meta.url))
const {build,createServer}=await import(pathToFileURL(join(root,'node_modules/vite/dist/node/index.js')).href)
const marker='const registry: Registry = {};'
export async function buildWeb(outDir=join(root,'dist'),dev=false){
 let registered=0
 const config={root,build:{manifest:true,outDir,sourcemap:false,emptyOutDir:outDir===join(root,'dist')},
  plugins:[{name:'tally-v220-production',enforce:'pre',transform(code,id){
   if(!id.replaceAll('\\','/').endsWith('/src/app/main.tsx'))return
   if(code.split(marker).length!==2||(!dev&&registered++))throw Error('UNEXPECTED_SHELL')
   return 'import * as React from "react"; import {registerPages} from "../shell/registry.ts";\n'+
    code.replace(marker,'const registry: Registry = registerPages(createHttp((url,init)=>fetch(url,init)),React,locale);')
  }}]}
 if(dev){
  const server=await createServer(config)
  await server.listen();server.printUrls()
  return
 }
 await build(config)
 if(registered!==1)throw Error('NO_REGISTRY')
 const assets=join(outDir,'assets')
 const code=readdirSync(assets).filter(f=>f.endsWith('.js')).map(f=>readFileSync(join(assets,f),'utf8')).join('')
 for(const check of ['threads/','component-lock','project-detail','account/password','specifications']){
  if(!code.includes(check))throw Error('MISSING_FEATURE '+check)
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url))await buildWeb(undefined,process.argv[2]==='--dev')
