// Fixed samples for the Teams codecs: the same version name in two repositories, two attempts of one
// request, and several resources of one task. Positive samples must round trip; negatives name their field path.
export const D=Object.fromEntries(['a','b','c','d','e'].map(c=>[c,c.repeat(64)]))
export const id40=n=>n.repeat(40)
const context=projectId=>({projectId,versionId:'v1',phase:'testing'})
export const key=P=>({...context(P),taskId:'D2'})
const dep=taskId=>({...key('P'),taskId})
export const ref=(kind,extra={})=>({kind,refId:'r-'+kind,label:kind+' 报告',digest:D.a,mediaType:'text/plain',origin:'attempt-2',...extra})
export const targets=['P','Q'].flatMap(projectId=>[{kind:'TASK',key:key(projectId)},{kind:'DAG',...context(projectId)}])
const executor={mode:'agent',adapterId:'codex-local',profileRevision:3,capabilities:['read','propose'],writeSet:['packages/tally-contracts/src/**']}
export const node=(taskId,extra={})=>({key:dep(taskId),rev:1,goal:'deliver '+taskId,dependsOn:[],inputs:[],expected:['it works'],criteria:['no regression'],
  executor,...extra})
export const graph={...context('P'),revision:2,upstreamDigests:[D.b],policyRevision:1,nodes:[node('D1'),node('D2',{dependsOn:[dep('D1')]})]}
export const contexts=[
  {schemaVersion:1,ref:ref('text'),historic:false},
  {schemaVersion:1,ref:ref('file',{mediaType:'text/x-diff'}),historic:false,path:'packages/tally-contracts/src/index.ts'},
  {schemaVersion:1,ref:ref('link'),historic:true,url:'https://github.com/kaicreator-mm/tally/pull/729'},
  {schemaVersion:1,ref:ref('source',{origin:'knowledge-k01'}),historic:false,locator:'gh-670-comment-7884794117'},
]
const artifactsOf=attemptId=>[
  {schemaVersion:1,attemptId,kind:'log',ref:ref('report'),stream:'stdout',seq:4},
  {schemaVersion:1,attemptId,kind:'commit',repoId:'kaicreator-mm/tally',commit:id40('c')},
  {schemaVersion:1,attemptId,kind:'artifact',ref:ref('package')},
  {schemaVersion:1,attemptId,kind:'diagnostic',ref:ref('diagram')},
]
export const artifacts=artifactsOf('att-1')
const running=attemptNo=>({schemaVersion:1,attemptId:'att-'+attemptNo,requestId:'req-7',attemptNo,claim:'claim-9',target:{kind:'TASK',key:key('P')},
  executor,profileId:'profile-economy',profileRevision:3,policyRevision:0,inputDigest:D.c,workspace:'wt-i682',
  startedAt:'2026-12-20T11:30:0'+attemptNo+'Z',exitCode:null,outputs:[]})
export const attempts=[running(1),{...running(2),startedAt:'2026-12-20T11:31:00Z',endedAt:'2026-12-20T11:32:00Z',exitCode:0,outputs:artifactsOf('att-2')}]
const DAG_P={kind:'DAG',...context('P')}
const codePatch={schemaVersion:1,path:'packages/tally-contracts/src/teams/graph.ts',expectedBlob:id40('e'),baseTree:id40('f'),
  diffRef:ref('file',{digest:D.d,mediaType:'text/x-diff'}),reason:'split the parser'}
export const positives=[
  ...targets.map(value=>({parse:'parseTarget',name:'target '+JSON.stringify(value),value})),
  {parse:'parsePatch',name:'add a task',value:{op:'addTask',key:dep('D3'),goal:'new task',dependsOn:[dep('D2')]}},
  {parse:'parsePatch',name:'split a task',value:{op:'splitTask',key:key('P'),children:[{taskId:'D2a',goal:'first half'},{taskId:'D2b',goal:'second half'}]}},
  {parse:'parsePatch',name:'remove a task',value:{op:'remove',key:key('Q')}},
  {parse:'parsePatch',name:'set dependencies',value:{op:'setDependencies',key:key('P'),dependsOn:[dep('D1')]}},
  {parse:'parsePatch',name:'reorder',value:{op:'reorder',key:key('P'),before:dep('D1')}},
  {parse:'parsePatch',name:'reorder to the end',value:{op:'reorder',key:key('P'),before:null}},
  {parse:'parsePatch',name:'revise the goal',value:{op:'reviseGoal',key:key('P'),goal:'revised'}},
  {parse:'parsePatch',name:'review inputs',value:{op:'reviewInputs',key:key('P'),inputs:[ref('source')],reason:'upstream digest changed'}},
  {parse:'parseNodeSpec',name:'node spec',value:node('D2',{dependsOn:[dep('D1')],inputs:[ref('file')],
    executor:{mode:'ci',adapterId:'woodpecker',capabilities:[],writeSet:[]}})},
  {parse:'parseGraph',name:'graph',value:graph},
  {parse:'parseExecution',name:'execution',value:executor},
  ...['text','file','link','report','source','diagram','package'].map(kind=>({parse:'parseRef',name:'ref '+kind,value:ref(kind)})),
  ...contexts.map((value,i)=>({parse:'parseContextRef',name:'context '+i,value})),
  ...artifacts.map((value,i)=>({parse:'parseArtifactRef',name:'artifact '+i,value})),
  ...attempts.map((value,i)=>({parse:'parseAttempt',name:'attempt '+(i+1),value})),
  {parse:'parseCodePatch',name:'code patch',value:codePatch},
  {parse:'parseFormPatch',name:'form patch',value:{goal:'ship it',threshold:0.5,enabled:false,note:null}},
  {parse:'parseMessage',name:'text message',value:{schemaVersion:1,clientMessageId:'m-1',event:{kind:'text',text:'continue with D2'}}},
  {parse:'parseMessage',name:'form message',value:{schemaVersion:1,clientMessageId:'m-2',event:{kind:'form',formPatch:{goal:'ship it'}}}},
  {parse:'parseComplete',name:'completion',value:{commandId:'c-1',expectedRevision:7,expectedCheckpoint:3,throughSeq:5,formPatch:{},targetRevision:3}},
  {parse:'parseSummary',name:'summary',value:{round:4,fromExclusive:3,toInclusive:5,formDigest:D.e,text:'The user asked to continue with D2.',requestId:'req-7'}},
  {parse:'parseRunRequest',name:'run a task',value:{schemaVersion:1,requestId:'req-7',conversationId:'conv-1',round:4,target:{kind:'TASK',key:key('P')},kind:'runTask'}},
  {parse:'parseRunRequest',name:'generate a graph',value:{schemaVersion:1,requestId:'req-1',conversationId:'conv-0',round:1,target:DAG_P,kind:'generateGraph'}},
  {parse:'parseRunRequest',name:'apply a patch',value:{schemaVersion:1,requestId:'req-5',conversationId:'conv-0',round:3,target:DAG_P,kind:'applyPatch',
    patch:{op:'reviseGoal',key:key('P'),goal:'revised'}}},
]
export const over=(value,diff)=>Object.assign(structuredClone(value),diff)
export const without=(value,...keys)=>{const copy=structuredClone(value);for(const k of keys)delete copy[k];return copy}
const fileContext=without(contexts[1],'path')
export const negatives=[
  // a Task without a version, and keys that would collide
  {parse:'parseTarget',name:'task without version',value:{kind:'TASK',key:{...key('P'),versionId:null}},path:'versionId'},
  {parse:'parseTarget',name:'target with a stray project',value:{...targets[0],projectId:'P'},path:'$'},
  {parse:'parseTarget',name:'unknown phase',value:{...DAG_P,phase:'planning'},path:'phase'},
  // arbitrary paths and embedded secrets
  {parse:'parseRef',name:'ref handle with a path step',value:ref('file',{refId:'../x'}),path:'refId'},
  {parse:'parseRef',name:'short digest',value:ref('file',{digest:D.a.slice(1)}),path:'digest'},
  {parse:'parseRef',name:'bare media type',value:ref('file',{mediaType:'text'}),path:'mediaType'},
  {parse:'parseRef',name:'label with a token',value:ref('file',{label:'token=abc'}),path:'sensitive'},
  {parse:'parseContextRef',name:'file without a path',value:without(contexts[1],'path'),path:'$'},
  {parse:'parseContextRef',name:'file with a bare name',value:{...fileContext,path:'README.md'},path:'path'},
  {parse:'parseContextRef',name:'file above the root',value:{...fileContext,path:'../x/y.ts'},path:'path'},
  {parse:'parseContextRef',name:'file on a drive',value:{...fileContext,path:'C:\\x\\y.ts'},path:'path'},
  {parse:'parseContextRef',name:'file given as a URL',value:{...fileContext,path:'https://x/y.ts'},path:'path'},
  {parse:'parseContextRef',name:'plain http link',value:over(contexts[2],{url:'http://example.com'}),path:'url'},
  {parse:'parseContextRef',name:'script link',value:over(contexts[2],{url:'javascript:alert(1)'}),path:'url'},
  {parse:'parseContextRef',name:'link with credentials',value:over(contexts[2],{url:'https://user:pw@example.com'}),path:'url'},
  {parse:'parseContextRef',name:'source without a locator',value:without(contexts[3],'locator'),path:'$'},
  {parse:'parseContextRef',name:'link carrying a path',value:{...contexts[2],path:'a/b'},path:'$'},
  {parse:'parseArtifactRef',name:'log without a stream',value:without(artifacts[0],'stream'),path:'$'},
  {parse:'parseArtifactRef',name:'short commit',value:over(artifacts[1],{commit:'abc'}),path:'commit'},
  {parse:'parseArtifactRef',name:'unknown artifact kind',value:over(artifacts[2],{kind:'patch'}),path:'kind'},
  {parse:'parseArtifactRef',name:'commit with a ref',value:{...artifacts[1],ref:ref('file')},path:'$'},
  {parse:'parseCodePatch',name:'bare file name',value:{...codePatch,path:'notes.md'},path:'path'},
  {parse:'parseCodePatch',name:'short blob',value:{...codePatch,expectedBlob:'abc'},path:'expectedBlob'},
  {parse:'parseCodePatch',name:'mixed id lengths',value:{...codePatch,baseTree:D.e},path:'baseTree'},
  {parse:'parseCodePatch',name:'diff is not a file',value:{...codePatch,diffRef:ref('link')},path:'diffRef'},
  // graph shape
  {parse:'parsePatch',name:'self edge',value:{op:'setDependencies',key:key('P'),dependsOn:[key('P')]},path:'dependsOn'},
  {parse:'parsePatch',name:'other project',value:{op:'setDependencies',key:key('P'),dependsOn:[key('Q')]},path:'dependsOn'},
  {parse:'parsePatch',name:'whole replacement',value:{op:'replace',key:key('P')},path:'op'},
  {parse:'parsePatch',name:'split with no children',value:{op:'splitTask',key:key('P'),children:[]},path:'children'},
  {parse:'parsePatch',name:'child named like the parent',value:{op:'splitTask',key:key('P'),children:[{taskId:'D2',goal:'same'}]},path:'children.taskId'},
  {parse:'parsePatch',name:'reorder before another phase',value:{op:'reorder',key:key('P'),before:{...key('P'),phase:'operations'}},path:'before'},
  {parse:'parsePatch',name:'review without inputs',value:{op:'reviewInputs',key:key('P'),inputs:[],reason:'r'},path:'inputs'},
  {parse:'parseGraph',name:'duplicate id',value:{...graph,nodes:[node('D1'),node('D1')]},path:'nodes.key'},
  {parse:'parseGraph',name:'dangling dependency',value:{...graph,nodes:[node('D1',{dependsOn:[dep('D9')]})]},path:'nodes.dependsOn'},
  {parse:'parseGraph',name:'cycle',value:{...graph,nodes:[node('D1',{dependsOn:[dep('D2')]}),node('D2',{dependsOn:[dep('D1')]})]},path:'nodes.dependsOn'},
  {parse:'parseGraph',name:'node of another phase',value:{...graph,nodes:[node('D1',{key:{...key('P'),phase:'operations'}})]},path:'nodes.key'},
  {parse:'parseExecution',name:'agent without a profile revision',value:{mode:'agent',adapterId:'a',capabilities:[],writeSet:[]},path:'executor.profileRevision'},
  {parse:'parseExecution',name:'ci with a profile revision',value:{mode:'ci',adapterId:'a',profileRevision:1,capabilities:[],writeSet:[]},path:'executor.profileRevision'},
  {parse:'parseExecution',name:'absolute write set',value:{...executor,writeSet:['C:/x']},path:'executor.writeSet'},
  // chat, summary windows and runs
  {parse:'parseFormPatch',name:'empty form patch',value:{},path:'formPatch'},
  {parse:'parseFormPatch',name:'verdict in a form',value:{passed:true},path:'formPatch.passed'},
  {parse:'parseFormPatch',name:'nested form value',value:{x:{y:1}},path:'formPatch.x'},
  {parse:'parseFormPatch',name:'field id starting with a digit',value:{'1bad':1},path:'formPatch.1bad'},
  {parse:'parseFormPatch',name:'secret in a form',value:{note:'token=abc'},path:'formPatch.note'},
  {parse:'parseMessage',name:'blank text',value:{schemaVersion:1,clientMessageId:'m',event:{kind:'text',text:'   '}},path:'event.text'},
  {parse:'parseMessage',name:'empty form event',value:{schemaVersion:1,clientMessageId:'m',event:{kind:'form',formPatch:{}}},path:'formPatch'},
  {parse:'parseMessage',name:'self reported pass',value:{schemaVersion:1,clientMessageId:'m',event:{kind:'text',text:'ok'},passed:true},path:'$.passed'},
  {parse:'parseComplete',name:'empty window',value:{commandId:'c',expectedRevision:7,expectedCheckpoint:3,throughSeq:3,formPatch:{},targetRevision:3},path:'throughSeq'},
  {parse:'parseSummary',name:'empty summary window',value:{round:1,fromExclusive:3,toInclusive:3,formDigest:D.e,text:'t',requestId:'r'},path:'toInclusive'},
  {parse:'parseSummary',name:'bad form digest',value:{round:1,fromExclusive:3,toInclusive:5,formDigest:'abc',text:'t',requestId:'r'},path:'formDigest'},
  {parse:'parseSummary',name:'secret in a summary',value:{round:1,fromExclusive:3,toInclusive:5,formDigest:D.e,text:'password=hunter2',requestId:'r'},path:'text'},
  {parse:'parseRunRequest',name:'apply without a patch',value:{schemaVersion:1,requestId:'r',conversationId:'c',round:1,target:DAG_P,kind:'applyPatch'},path:'patch'},
  {parse:'parseRunRequest',name:'run with a patch',value:{schemaVersion:1,requestId:'r',conversationId:'c',round:1,target:targets[0],kind:'runTask',patch:{op:'remove',key:key('P')}},path:'patch'},
  {parse:'parseRunRequest',name:'generate on a task',value:{schemaVersion:1,requestId:'r',conversationId:'c',round:1,target:targets[0],kind:'generateGraph'},path:'target'},
  {parse:'parseRunRequest',name:'round zero',value:{schemaVersion:1,requestId:'r',conversationId:'c',round:0,target:targets[0],kind:'runTask'},path:'round'},
  {parse:'parseAttempt',name:'finished without an end',value:without(attempts[1],'endedAt'),path:'endedAt'},
  {parse:'parseAttempt',name:'running with an end',value:over(attempts[0],{endedAt:'2026-12-20T11:40:00Z'}),path:'endedAt'},
  {parse:'parseAttempt',name:'cancelled without an end',value:over(attempts[0],{cancelled:true}),path:'cancelled'},
  {parse:'parseAttempt',name:'attempt number zero',value:over(attempts[0],{attemptNo:0}),path:'attemptNo'},
  {parse:'parseAttempt',name:'workspace as a machine path',value:over(attempts[0],{workspace:'D:\\x\\y'}),path:'workspace'},
  {parse:'parseAttempt',name:'exit code out of range',value:over(attempts[1],{exitCode:256}),path:'exitCode'},
  {parse:'parseAttempt',name:'end before start',value:over(attempts[1],{endedAt:'2026-12-20T11:30:00Z'}),path:'endedAt'},
  {parse:'parseAttempt',name:'verdict in outputs',value:over(attempts[1],{outputs:[{...artifacts[2],passed:true}]}),path:'$.outputs.passed'},
]
export const windows=[
  {fromExclusive:3,toInclusive:5,previous:3,last:6,ok:true},{fromExclusive:3,toInclusive:6,previous:3,last:6,ok:true},
  {fromExclusive:2,toInclusive:5,previous:3,last:6,ok:false},{fromExclusive:3,toInclusive:3,previous:3,last:6,ok:false},
  {fromExclusive:3,toInclusive:7,previous:3,last:6,ok:false},{fromExclusive:4,toInclusive:5,previous:3,last:6,ok:false},
  {fromExclusive:3.5,toInclusive:5,previous:3,last:6,ok:false},
]
