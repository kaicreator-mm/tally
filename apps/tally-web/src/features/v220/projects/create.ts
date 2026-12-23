// The pure side of creating a project: the name is required and compared by NFKC, case-insensitively,
// against the projects the host shows right now; the repository stays an optional owner/repo
// registration. No JSX here, so the checks test directly under plain node.
export type CreateTarget={projectId:string,name:string}
export type CreatedProject={projectId:string,name:string,repository:string}
export type CreateActions={create:(name:string,repository:string)=>Promise<CreatedProject>,done:(projectId:string)=>void}
const normalizeName=(name:string)=>name.normalize('NFKC').trim()
const repositoryOk=(s:string)=>s.length===0||s.length<=4096&&/^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i.test(s)
export function validateProjectInput(projects:readonly CreateTarget[],name:string,repository:string){
 const normalized=normalizeName(name)
 if(!normalized)throw Error('NAME_REQUIRED')
 if(projects.some(x=>normalizeName(x.name).toLowerCase()===normalized.toLowerCase()))throw Error('DUPLICATE_PROJECT')
 if(!repositoryOk(repository))throw Error('REPOSITORY')
 return {name:normalized,repository}
}
export function createErrorText(error:unknown,fallback:string,lang:'zh-CN'|'en'){
 const code=error instanceof Error?error.message:''
 if(code==='NAME_REQUIRED')return lang==='en'?'Enter a project name.':'请输入项目名称。'
 if(code==='DUPLICATE_PROJECT'||code==='PROJECT_EXISTS')return lang==='en'?'This project already exists. Create a version in it instead.':'已存在同名项目，请在该项目内新建版本。'
 if(code==='REPOSITORY')return lang==='en'?'Leave repository blank or use owner/repo.':'仓库可留空；绑定远程仓库时请使用 owner/repo 格式。'
 return fallback
}
