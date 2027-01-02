// Bundles browser-harness.tsx with real TaskChatPanel and real verified R14.1 modules for Chromium.
import {createRequire} from 'node:module'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {findR14Root} from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const repoRoot = join(here,'../../../../..')
export const webDir = join(repoRoot,'apps/tally-web')

// Pure-JS SHA-256 shim for node:crypto createHash used by R14 task-template.mjs (browser build only).
const SHA256_SHIM = `
function rotr(x,n){return (x>>>n)|(x<<(32-n))}
function sha256Hex(str){
  const bytes=new TextEncoder().encode(str)
  const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]
  const l=bytes.length,size=Math.ceil((l+9)/64)*64,buf=new Uint8Array(size)
  buf.set(bytes);buf[l]=0x80
  const dv=new DataView(buf.buffer),bits=l*8
  dv.setUint32(size-8,Math.floor(bits/0x100000000));dv.setUint32(size-4,bits>>>0)
  const H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]
  for(let off=0;off<size;off+=64){
    const w=new Uint32Array(64)
    for(let i=0;i<16;i++)w[i]=dv.getUint32(off+i*4)
    for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(rotr(a,7)^rotr(a,18)^(a>>>3))+w[i-7]+(rotr(b,17)^rotr(b,19)^(b>>>10)))>>>0}
    let [a,b,c,d,e,f,g,h]=H
    for(let i=0;i<64;i++){
      const s1=rotr(e,6)^rotr(e,11)^rotr(e,25),ch=(e&f)^(~e&g),t1=(h+s1+ch+K[i]+w[i])>>>0
      const s0=rotr(a,2)^rotr(a,13)^rotr(a,22),mj=(a&b)^(a&c)^(b&c),t2=(s0+mj)>>>0
      h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0
    }
    const n=[a,b,c,d,e,f,g,h]
    for(let i=0;i<8;i++)H[i]=(H[i]+n[i])>>>0
  }
  return H.map(x=>x.toString(16).padStart(8,'0')).join('')
}
export function createHash(alg){ if(alg!=='sha256') throw new Error('unsupported'); return { _s:'', update(x){ this._s += typeof x==='string'?x:new TextDecoder().decode(x); return this }, digest(enc){ const h=sha256Hex(this._s); return enc==='hex'||!enc ? h : Buffer.from(h,'hex') } } }
`

export async function buildBrowserHarness(outFile) {
  const require = createRequire(join(webDir,'package.json'))
  const {build} = require('esbuild')
  const found = findR14Root()
  const r14VirtualSource = found
    ? [
        `import {planRoutes} from ${JSON.stringify(join(found.root,'packages/core/router.mjs').replaceAll('\\','/'))}`,
        `import {reduceProposal,prefillValues} from ${JSON.stringify(join(found.root,'packages/core/proposal.mjs').replaceAll('\\','/'))}`,
        `import {planMemory} from ${JSON.stringify(join(found.root,'packages/core/task-memory.mjs').replaceAll('\\','/'))}`,
        `import {guardTransition} from ${JSON.stringify(join(found.root,'packages/core/task-policy.mjs').replaceAll('\\','/'))}`,
        `import {validateTemplate} from ${JSON.stringify(join(found.root,'packages/core/task-template.mjs').replaceAll('\\','/'))}`,
        `import {assessData} from ${JSON.stringify(join(found.root,'packages/data/task-view.mjs').replaceAll('\\','/'))}`,
        `export const r14InBrowser = { planRoutes, reduceProposal, prefillValues, planMemory, guardTransition, validateTemplate, assessData, pin: ${JSON.stringify({commit: '56fd42b0203c93d3543e8453c462e7eb2dfd6a79',packageVersion: '0.1.0-alpha.12'})}, digests: ${JSON.stringify(found.digests)} }`,
      ].join('\n')
    : 'export const r14InBrowser = null'

  mkdirSync(dirname(outFile),{recursive:true})
  await build({
    entryPoints: [join(here,'browser-harness.tsx')],
    outfile: outFile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    target: ['chrome120'],
    nodePaths: [join(webDir,'node_modules'),join(repoRoot,'node_modules')],
    logLevel: 'silent',
    plugins: [{
      name: 'f01-browser-shims',
      setup(build) {
        build.onResolve({filter: /^node:crypto$/}, () => ({path: 'node:crypto',namespace: 'f01-shim'}))
        build.onLoad({filter: /.*/,namespace: 'f01-shim'}, () => ({contents: SHA256_SHIM,loader: 'js'}))
        build.onResolve({filter: /^virtual:r14-bindings$/}, () => ({path: 'virtual:r14-bindings',namespace: 'f01-virtual'}))
        build.onLoad({filter: /.*/,namespace: 'f01-virtual'}, () => ({contents: r14VirtualSource,loader: 'js',resolveDir: found ? join(found.root,'packages') : webDir}))
      },
    }],
  })
  return {outFile, hasRealR14InBrowser: !!found}
}

export function writeBrowserHtml(jsFile, htmlFile) {
  const code = readFileSync(jsFile,'utf8')
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>R11-F01 Task Chat 验证</title>' +
    '<style>body{margin:0;padding:16px;background:#f8fafc;color:#111827;font-family:"Microsoft YaHei","PingFang SC",sans-serif}</style>' +
    '</head><body><main id="root"></main><script>\n' + code.replace(/<\/script/gi,'<\\/script') + '\n</script></body></html>'
  mkdirSync(dirname(htmlFile),{recursive:true})
  writeFileSync(htmlFile,html,'utf8')
  return htmlFile
}
