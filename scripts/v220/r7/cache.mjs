import {digest} from '../../../packages/tally-engineering-business/v220.ts'
// Only populate after Repository.commit has verified bytes against Git.
// One immutable entry per trajectory. Never used for independent replay or grading.
export class CandidateCache {
 #entry
 remember(ref,files){
  const copy=Object.freeze({...files})
  if(digest(copy)!==ref.candidateDigest)throw Error('CACHE_DRIFT')
  this.#entry={key:digest(ref),files:copy}
 }
 read(ref){
  if(this.#entry?.key!==digest(ref)||digest(this.#entry.files)!==ref.candidateDigest)throw Error('CACHE_MISS')
  return this.#entry.files
 }
}
