// Pure import flow for existing projects: selection, read-only preview, explicit binding confirmation and cancel.
// No JSX and no network/fs here, so node --test runs it directly. Project and repository options are keyed by
// identifiers (projectId / repoId), never merged by display name; cancel never touches project bindings.

export type ImportVersion={versionId:string,name:string}
export type ImportProject={
  projectId:string
  name:string
  repository:string
  versions:readonly ImportVersion[]
  binding?:{repoId:string,rootRef:string}|null
}
export type ImportRepositoryOption={repoId:string,name:string}
export type ImportSelection={projectId:string,versionId:string,repoId:string,ref:string,rootRef?:string}

export type ImportPreviewView={
  scope:{projectId:string,versionId:string,repoId:string,ref:string}
  bindingState?:'BOUND'|'UNBOUND'
  inventory:{
    docs:readonly {path:string,kind?:string,title?:string|null}[]
    buildEntries:readonly {name?:string,command:string,source?:string}[]
    testEntries:readonly {name?:string,command:string,source?:string}[]
    ads:{present:boolean,version:string|null,capabilities?:readonly string[],gaps:readonly string[]}
    gaps:readonly string[]
  }
  candidates:readonly {candidateId:string,title:string,sourcePath:string,repoId?:string,kind?:string,excerpt?:string,ref?:string|null}[]
}

export type ImportPreviewPort=(input:{projectId:string,versionId:string,repoId:string,ref:string,rootRef?:string})=>Promise<ImportPreviewView>
export type ImportBindPort=(input:{projectId:string,repoId:string,rootRef?:string})=>Promise<{projectId:string,repository?:string}>

export type ImportStage='select'|'previewed'|'done'|'cancelled'
export type ImportFlowState={
  stage:ImportStage
  selection:ImportSelection
  preview:ImportPreviewView|null
  bindingCreated:boolean
  cancelled:boolean
  error:string
}

const PATH_LIKE=/[\\/]|\b[A-Za-z]:|^\.{1,2}$/
const firstOr=(p:ImportProject|undefined)=>p?.versions[0]?.versionId??''

export function projectChoices(projects:readonly ImportProject[]):{projectId:string,name:string}[]{
  const seen=new Set<string>(),out:{projectId:string,name:string}[]=[]
  for(const p of projects){
    if(seen.has(p.projectId))continue
    seen.add(p.projectId)
    out.push({projectId:p.projectId,name:p.name})
  }
  return out
}

export function repositoryChoices(repos:readonly ImportRepositoryOption[]):ImportRepositoryOption[]{
  const seen=new Set<string>(),out:ImportRepositoryOption[]=[]
  for(const r of repos){
    if(seen.has(r.repoId))continue
    seen.add(r.repoId)
    out.push({repoId:r.repoId,name:r.name})
  }
  return out
}

export function initialImportState(projects:readonly ImportProject[],initial:Partial<ImportSelection>={}):ImportFlowState{
  const projectId=initial.projectId??projects[0]?.projectId??''
  const p=projects.find(x=>x.projectId===projectId)
  const versionId=initial.versionId&&p?.versions.some(v=>v.versionId===initial.versionId)?initial.versionId:firstOr(p)
  const selection:ImportSelection={
    projectId,versionId,
    repoId:initial.repoId??p?.binding?.repoId??p?.repository??'',
    ref:initial.ref??'main',
    rootRef:initial.rootRef??p?.binding?.rootRef??'',
  }
  return {stage:'select',selection,preview:null,bindingCreated:false,cancelled:false,error:''}
}

export function selectImportProject(state:ImportFlowState,projects:readonly ImportProject[],projectId:string):ImportFlowState{
  const p=projects.find(x=>x.projectId===projectId)
  if(!p)throw Error('PROJECT_UNKNOWN')
  return {
    ...state,stage:'select',preview:null,bindingCreated:false,cancelled:false,error:'',
    selection:{
      projectId:p.projectId,versionId:firstOr(p),repoId:p.binding?.repoId??p.repository??'',
      ref:'main',rootRef:p.binding?.rootRef??'',
    },
  }
}

export function selectImportVersion(state:ImportFlowState,projects:readonly ImportProject[],versionId:string):ImportFlowState{
  const p=projects.find(x=>x.projectId===state.selection.projectId)
  if(!p)throw Error('PROJECT_UNKNOWN')
  if(!p.versions.some(v=>v.versionId===versionId))throw Error('UNKNOWN_VERSION')
  return {...state,stage:'select',preview:null,bindingCreated:false,cancelled:false,error:'',selection:{...state.selection,versionId}}
}

export function selectExistingBinding(state:ImportFlowState,project:ImportProject):ImportFlowState{
  const repoId=project.binding?.repoId??project.repository
  return {
    ...state,stage:'select',preview:null,bindingCreated:false,cancelled:false,error:'',
    selection:{...state.selection,repoId,rootRef:project.binding?.rootRef??''},
  }
}

export function updateImportSelection(
  state:ImportFlowState,
  patch:Partial<Pick<ImportSelection,'repoId'|'ref'|'rootRef'>>,
):ImportFlowState{
  return {...state,stage:'select',preview:null,bindingCreated:false,cancelled:false,error:'',selection:{...state.selection,...patch}}
}

export function validateImportSelection(state:ImportFlowState,projects:readonly ImportProject[]):ImportSelection{
  const {selection}=state
  if(!selection.projectId)throw Error('PROJECT_REQUIRED')
  const p=projects.find(x=>x.projectId===selection.projectId)
  if(!p)throw Error('PROJECT_UNKNOWN')
  if(!p.versions.some(v=>v.versionId===selection.versionId))throw Error('UNKNOWN_VERSION')
  const repoId=selection.repoId.trim(),ref=selection.ref.trim(),rootRef=(selection.rootRef??'').trim()
  if(!repoId||repoId.length>200||/[\x00-\x1f\x7f]/.test(repoId))throw Error('REPOSITORY_REQUIRED')
  if(p.binding&&p.binding.repoId!==repoId)throw Error('REPOSITORY_OUT_OF_SCOPE')
  if(!ref||ref.length>255||ref.includes('://')||/[\s\x00-\x1f\x7f]/.test(ref))throw Error('REF_REQUIRED')
  if(rootRef&&(PATH_LIKE.test(rootRef)||rootRef.length>128))throw Error('ROOT_REF')
  return {projectId:selection.projectId,versionId:selection.versionId,repoId,ref,...(rootRef?{rootRef}:{})}
}

export async function previewImport(
  state:ImportFlowState,
  projects:readonly ImportProject[],
  ports:{preview:ImportPreviewPort},
):Promise<ImportFlowState>{
  const sel=validateImportSelection(state,projects)
  const preview=await ports.preview(sel)
  if(!preview||!preview.scope||preview.scope.projectId!==sel.projectId||preview.scope.versionId!==sel.versionId
    ||preview.scope.repoId!==sel.repoId||preview.scope.ref!==sel.ref)throw Error('SCOPE_MISMATCH')
  // Candidates from a different repository never enter this scope's list.
  const candidates=(preview.candidates??[]).filter(c=>!c.repoId||c.repoId===sel.repoId)
  return {
    ...state,selection:sel,preview:{...preview,candidates},stage:'previewed',bindingCreated:false,cancelled:false,error:'',
  }
}

export async function confirmImport(
  state:ImportFlowState,
  projects:readonly ImportProject[],
  ports:{bind:ImportBindPort},
):Promise<ImportFlowState>{
  if(state.stage!=='previewed'||!state.preview)throw Error('PREVIEW_REQUIRED')
  const sel=validateImportSelection(state,projects)
  const pv=state.preview.scope
  if(pv.projectId!==sel.projectId||pv.versionId!==sel.versionId||pv.repoId!==sel.repoId||pv.ref!==sel.ref)
    throw Error('PREVIEW_STALE')
  const p=projects.find(x=>x.projectId===sel.projectId)
  if(!p)throw Error('PROJECT_UNKNOWN')
  const needsBinding=!p.binding||p.binding.repoId!==sel.repoId||(sel.rootRef!==undefined&&p.binding.rootRef!==sel.rootRef)
  let bindingCreated=false
  if(needsBinding){
    const bound=await ports.bind({projectId:sel.projectId,repoId:sel.repoId,...(sel.rootRef?{rootRef:sel.rootRef}:{})})
    if(!bound||bound.projectId!==sel.projectId)throw Error('BIND_SCOPE_MISMATCH')
    bindingCreated=true
  }
  return {...state,selection:sel,stage:'done',bindingCreated,cancelled:false,error:''}
}

// Cancel is a pure state transition: never calls ports, never binds.
export function cancelImport(state:ImportFlowState):ImportFlowState{
  return {...state,stage:'cancelled',cancelled:true,preview:null,bindingCreated:false,error:''}
}

export function importErrorText(error:unknown,fallback:string,lang:'zh-CN'|'en'){
  const code=error instanceof Error?error.message:''
  const en=lang==='en'
  switch(code){
    case 'PROJECT_REQUIRED':return en?'Select a project first.':'请先选择已有项目。'
    case 'PROJECT_UNKNOWN':return en?'The selected project is no longer available.':'所选项目不存在或不可访问。'
    case 'UNKNOWN_VERSION':case 'VERSION_UNKNOWN':return en?'The selected version does not belong to this project.':'所选版本不存在或不属于该项目。'
    case 'REPOSITORY_REQUIRED':return en?'Enter a repository identifier.':'请输入仓库标识。'
    case 'REPOSITORY_UNKNOWN':return en?'The repository is not registered.':'该仓库尚未登记。'
    case 'REPOSITORY_OUT_OF_SCOPE':return en?'The repository is outside the current project binding.':'仓库越界：所选仓库不属于该项目当前绑定。'
    case 'REF_REQUIRED':return en?'Enter a branch or ref name (not a URL).':'请输入分支或引用名（不能是 URL）。'
    case 'ROOT_REF':return en?'Workspace rootRef must be an approved alias, not a path.':'工作区标识须为已批准的别名，不能是路径。'
    case 'ROOT_NOT_APPROVED':return en?'This workspace root is not approved for the repository.':'该工作区未获此仓库批准。'
    case 'WORKSPACE_NOT_REGISTERED':return en?'The workspace root is not registered locally on the host.':'该工作区未在宿主本地登记。'
    case 'WORKSPACE_ROOT_REFUSED':return en?'Whole-drive or root directories are refused.':'拒绝文件系统根目录或整盘扫描。'
    case 'ORIGIN_REFUSED':return en?'Request origin was refused by the host.':'请求来源（origin）不受宿主信任。'
    case 'PREVIEW_REQUIRED':return en?'Preview the inventory before confirming import.':'请先预览盘点，再确认导入。'
    case 'PREVIEW_STALE':return en?'Selection changed after preview. Preview again before confirming.':'选择已在预览后变更，请重新预览再确认。'
    case 'SCOPE_MISMATCH':return en?'The preview does not match the selected project, version and repository.':'预览结果与所选项目、版本或仓库不一致。'
    case 'BIND_SCOPE_MISMATCH':return en?'Binding returned a different project; nothing was confirmed.':'绑定返回的项目不一致，未确认导入。'
    case 'FORBIDDEN':return en?'You do not have permission to bind this project.':'你没有绑定该项目的权限。'
    default:return fallback
  }
}
