// Simulation project (independent rehearsal): shared types. The model is a suggestion channel, never
// a judge: every phase verdict here comes from deterministic host checks or a real process exit code.
// The main session (direct-llm) implements ModelPort; this module never reads env, keys or the network.

// The only way a model speaks. The adapter lives in the main session; the port returns what the
// provider returned (response id, model name, raw text) and nothing else.
export type ModelRequest={system:string,user:string}
export type ModelReply={id:string,model:string,text:string}
export interface ModelPort{complete(req:ModelRequest):Promise<ModelReply>}

// The five stages of one independent rehearsal run, in fixed order. A failed TEST sends the run back
// to BUILD (fix cycle); a failed REVIEW sends it back to SPEC (regenerate). DONE means deployed.
export type SimPhase='SPEC'|'REVIEW'|'BUILD'|'TEST'|'DEPLOY'|'DONE'
export type PhaseStatus='PENDING'|'PASS'|'FAIL'

// SPEC: what the model returned plus what the host recorded about the exchange.
export type AcceptanceItem={id:string,title:string,detail:string}
export type SpecEnvelope={markdown:string,acceptance:AcceptanceItem[]}
export type SpecArtifacts={
  responseId:string,model:string,at:number,
  rawSha256:string,specSha256:string,acceptanceSha256:string,
  specBytes:number,acceptanceCount:number,
  files:{spec:string,acceptance:string,response:string},
}

// REVIEW: deterministic re-validation of the persisted SPEC artifacts, model not involved.
export type ReviewCheck={name:string,ok:boolean,detail:string}
export type ReviewArtifacts={checks:ReviewCheck[],reasons:string[],at:number,reviewSha256:string}

// BUILD: whitelisted files written into a dedicated git workspace, committed locally (never pushed).
export type BuiltFile={path:string,sha256:string,bytes:number}
export type BuildArtifacts={
  attempt:number,workspace:string,files:BuiltFile[],totalBytes:number,digest:string,at:number,
  git:{commit:string,tree:string,message:string},
}

// TEST: fixed host acceptance (host-owned file, digest pinned around the run) plus the model's own
// csv.test.mjs, both under one `node --test` process; the exit code alone decides.
export type TestArtifacts={
  candidate?:string,commit?:string,tree?:string,
  attempt:number,workspace:string,exitCode:number|null,ok:boolean,at:number,durationMs:number,
  fixedSha256Before:string,fixedSha256After:string,fixedIntact:boolean,
  fixedNamesFound:string[],missingFixedNames:string[],
  passCount:number|null,failCount:number|null,tapSha256:string,signal:string|null,reasons:string[],
}

// DEPLOY: content-addressed artifacts with sha256 manifest and a rollback chain.
export type DeployedFile={path:string,sha256:string,bytes:number}
export type Manifest={
  kind:'simulation-deployment',pin:string,commit:string,tree:string,createdAt:number,
  files:DeployedFile[],manifestSha256:string,previous:{pin:string,manifestSha256:string}|null,
}
export type DeployArtifacts={pin:string,manifestSha256:string,files:DeployedFile[],deployDir:string,previous:Manifest['previous'],at:number}

// One immutable evidence line. The main session maps these into its evidence store; nothing here is
// a self-declared success: ok is always computed by the host, with reasons on every failure.
export type PhaseEvent={
  seq:number,phase:SimPhase,op:string,ok:boolean,reasons:string[],at:number,
  detail:Record<string,string|number|boolean>,
}

// Static serving. CSP is sent on every response; /healthz reports the real deployed pin.
export type ServerState={running:boolean,host:string|null,port:number|null,pin:string|null,startedAt:number|null,servedRequests:number}
