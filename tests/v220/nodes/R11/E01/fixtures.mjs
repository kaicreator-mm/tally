// Synthetic bilingual fixtures only. No corpus, weights, credentials or sealed Test data.
export const design={
  hypothesis:'candidate improves both directions without directional loss',
  protocol:'r11-e01-v1',
  baseline:'baseline',
  candidate:'candidate',
  budget:32,
  minQuality:80,
  maxFailures:2,
  samples:[
    {id:'zh-my-1',scenario:'车站',direction:'zh-my',terms:['ရန်ကုန်']},
    {id:'my-zh-1',scenario:'车站',direction:'my-zh',terms:['仰光']},
    {id:'zh-my-2',scenario:'医疗',direction:'zh-my',terms:['ဆေးရုံ']},
    {id:'my-zh-2',scenario:'医疗',direction:'my-zh',terms:['医院']},
  ],
}

export const outputs={
  'zh-my-1':{baseline:'ရန်ကုန် မြို့',candidate:'ရန်ကုန် မြို့တော်'},
  'my-zh-1':{baseline:'仰光',candidate:'仰光市'},
  'zh-my-2':{baseline:'ဆေးရုံ',candidate:'ဆေးရုံကြီး'},
  'my-zh-2':{baseline:'医院',candidate:'医院大楼'},
}

const baselineQuality={'zh-my-1':84,'my-zh-1':82,'zh-my-2':86,'my-zh-2':84}
const candidateQuality={'zh-my-1':92,'my-zh-1':90,'zh-my-2':93,'my-zh-2':91}

export const devRuns=design.samples.flatMap(sample=>['baseline','candidate'].map(arm=>({
  sample:sample.id,arm,protocol:design.protocol,budget:design.budget,
  quality:arm==='baseline'?baselineQuality[sample.id]:candidateQuality[sample.id],
  ms:arm==='baseline'?20:18,mib:arm==='baseline'?30:28,output:outputs[sample.id][arm],
})))

export const retentionSamples=[
  {id:'ret-zh-my',scenario:'保留',direction:'zh-my',terms:['နေပြည်တော်']},
  {id:'ret-my-zh',scenario:'保留',direction:'my-zh',terms:['内比都']},
]

export const retentionOutputs={
  'ret-zh-my':{baseline:'နေပြည်တော်',candidate:'နေပြည်တော်မြို့'},
  'ret-my-zh':{baseline:'内比都',candidate:'内比都市'},
}

export const retentionRuns=retentionSamples.flatMap(sample=>['baseline','candidate'].map(arm=>({
  sample:sample.id,arm,protocol:design.protocol,budget:design.budget,
  quality:arm==='baseline'?80:88,ms:12,mib:20,output:retentionOutputs[sample.id][arm],
})))

export const candidateArtifact=(sha='a')=>({
  project:'P',version:'v1',id:'candidate-model',kind:'model',sha:sha.repeat(64),schema:'artifact/v1',
  role:'CANDIDATE',purpose:'DEV',reviewDigest:'9'.repeat(64),
})

export const datasetPin=(id,sha,role,purpose)=>({
  project:'P',version:'v1',id,kind:'dataset',sha:sha.repeat(64),schema:'artifact/v1',
  role,purpose,reviewDigest:'9'.repeat(64),
})

export function baseInput(){
  return {
    schemaVersion:1,
    design:structuredClone(design),
    pins:{
      dev:datasetPin('dev-view','2','DEV','DEV'),
      retention:datasetPin('retention-view','3','RETENTION','RETENTION'),
    },
    runs:structuredClone(devRuns),
    retention:{samples:structuredClone(retentionSamples),runs:structuredClone(retentionRuns)},
    candidate:{runLock:'d'.repeat(64),artifact:candidateArtifact()},
    baseline:{runLock:'c'.repeat(64)},
    environment:{
      baseline:{id:'cpu-eval',version:'1.0.0',digest:'1'.repeat(64)},
      candidate:{id:'cpu-eval',version:'1.0.0',digest:'2'.repeat(64)},
    },
    budget:{baselineSteps:8,candidateSteps:8,baselineTokens:32768,candidateTokens:32768},
  }
}

export function make(mutate){
  const value=baseInput()
  if(mutate)mutate(value)
  return value
}
