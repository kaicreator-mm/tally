// The resource key of a write set. One normalized form stands for every alias of one path, and the
// key binds the repository and the branch: two writers of the same file, of a file and the
// directory holding it, or of the same branch spelled another way, never both hold a lease.
import type {Id,Result} from '../../../../packages/tally-contracts/src/index.ts'

export type Resource={repoId:Id,ref:Id,path:string}
// Match the GitHub ref endpoint. Keep the historic bare key for ordinary branches.
export function branchKey(ref:string){
  const full=ref.startsWith('refs/')?ref:ref.startsWith('heads/')?'refs/'+ref:'refs/heads/'+ref
  if(!full.startsWith('refs/heads/'))return full
  const name=full.slice(11)
  return name.startsWith('refs/')||name.startsWith('heads/')?full:name
}
export function branchAliases(branch:string){
  const [repo,name]=branch.split('\n')
  if(!name||name.startsWith('refs/'))return [branch,branch,branch]
  return [branch,repo+'\nheads/'+name+'\n',repo+'\nrefs/heads/'+name+'\n']
}
const MAX=512
const problem=(path:string):Result<never>=>({ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})

// A repository-relative path in one form: forward slashes; no empty, current or trailing segment
// kept; no parent step, root, drive, scheme or control character; at least a directory and a name;
// composed Unicode.
export function normalizePath(input:unknown,path='path'):Result<string>{
  if(typeof input!=='string'||input.length===0||input.length>MAX)return problem(path)
  const text=input.normalize('NFC').replace(/\\/g,'/')
  // A root, a drive or a scheme names a machine, not a place in the repository.
  if(text.startsWith('/')||/^[A-Za-z]:/.test(text)||text.includes('://'))return problem(path)
  if(/[\u0000-\u001f\u007f]/.test(text))return problem(path)
  const parts=text.split('/').filter(part=>part!==''&&part!=='.')
  // A step upward leaves the repository; a bare name is not a path here, as in the contract.
  if(parts.length<2||parts.includes('..'))return problem(path)
  return {ok:true,value:parts.join('/')}
}

// The exclusivity key of one resource: repository, branch and path. Paths are compared without
// case, because the file systems the host runs on do not tell `Apps` from `apps`.
export function resourceKey(resource:Resource):string{
  const normalized=normalizePath(resource.path)
  if(!normalized.ok)throw new Error('a resource path that is not a path')
  return `${resource.repoId}\n${branchKey(resource.ref)}\n${normalized.value.toLowerCase()}`
}

// Two resources overlap when one holds the other: a file and its directory. A prefix of a segment
// is not the segment.
export function overlaps(left:string,right:string):boolean{
  // A recursive write grant holds the entire directory, including existing unexpanded keys.
  left=left.replace(/\/\*\*$/,'')
  right=right.replace(/\/\*\*$/,'')
  return left===right||left.startsWith(right+'/')||right.startsWith(left+'/')
}

export type Pair={a:Resource,b:Resource}
// The first resource two write sets share, or nothing.
export function exclusive(left:readonly Resource[],right:readonly Resource[]):Pair|null{
  for(const a of left)for(const b of right)
    if(a.repoId===b.repoId&&branchKey(a.ref)===branchKey(b.ref)&&overlaps(a.path.toLowerCase(),b.path.toLowerCase()))return {a,b}
  return null
}

const keyOf=(path:string):string=>path.toLowerCase()
// The keys of a write set, each once, in a fixed order; a path that is not a path names its place.
export function resourcesOf(target:{repoId:Id,ref:Id},writeSet:readonly unknown[]):Result<string[]>{
  const keys=new Set<string>()
  for(const [at,input] of writeSet.entries()){
    const normalized=normalizePath(input,`writeSet[${at}]`)
    if(!normalized.ok)return normalized
    keys.add(`${target.repoId}\n${branchKey(target.ref)}\n${keyOf(normalized.value)}`)
  }
  return {ok:true,value:[...keys].sort()}
}
