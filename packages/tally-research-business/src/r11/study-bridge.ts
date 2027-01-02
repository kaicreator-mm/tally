// Reuse the R10 register/report implementation without duplicating it.
// The Woodpecker sparse checkout includes tally-research-business but omits
// tally-translation-business; study.ts imports only directions/missingTerms from it.
// When that sibling is absent, resolve just that one leaf to the equivalent R11 quality exports.
// G01 follow-up: remove this global resolve hook and the translation->research re-export layering
// once .woodpecker/ci.yaml sparse includes packages/tally-translation-business.
import {existsSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {fileURLToPath} from 'node:url'

const translationIndex=new URL('../../../tally-translation-business/src/index.ts',import.meta.url)
const qualityFallback=new URL('./quality.ts',import.meta.url)
if(!existsSync(fileURLToPath(translationIndex))){
  registerHooks({
    resolve(specifier,context,nextResolve){
      if(specifier==='../../tally-translation-business/src/index.ts'
        &&typeof context.parentURL==='string'
        &&context.parentURL.endsWith('tally-research-business/src/study.ts')){
        return {url:qualityFallback.href,shortCircuit:true}
      }
      return nextResolve(specifier,context)
    },
  })
}
const study=await import('../study.ts')
export const register=study.register
export const report=study.report
