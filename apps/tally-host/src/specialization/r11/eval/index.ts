// R11 evaluation specialization: private per-arm vault plus recompute and read-only review results.
import {freezeEvaluation,recomputeEvaluation,reevaluateEvaluation,reviewEvaluation} from '../../../../../../packages/tally-research-business/src/r11/index.ts'
import type {EvaluationOutcome,EvaluationRecord,EvaluationReference,ReevaluationOutcome} from '../../../../../../packages/tally-research-business/src/r11/index.ts'

export type EvaluationVault=ReturnType<typeof createEvaluationVault>

export function createEvaluationVault(){
  const records=new Map<string,EvaluationRecord>()
  return {
    seal(input:unknown):EvaluationRecord{
      const record=freezeEvaluation(input)
      records.set(record.recordDigest,structuredClone(record))
      return structuredClone(record)
    },
    digests():string[]{
      return [...records.keys()].sort()
    },
    review(recordDigest:string,reference?:EvaluationReference):EvaluationOutcome{
      const record=records.get(recordDigest)
      if(!record)throw Error('UNKNOWN_RECORD')
      return reviewEvaluation(record,reference)
    },
    recompute(recordDigest:string,input?:unknown):EvaluationOutcome{
      const record=records.get(recordDigest)
      if(!record)throw Error('UNKNOWN_RECORD')
      return recomputeEvaluation(record,input)
    },
    reevaluate(recordDigest:string,input?:unknown):ReevaluationOutcome{
      const record=records.get(recordDigest)
      if(!record)throw Error('UNKNOWN_RECORD')
      return reevaluateEvaluation(record,input)
    },
  }
}
