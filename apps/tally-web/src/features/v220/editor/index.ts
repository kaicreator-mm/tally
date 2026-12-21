export type FileView={subject:string,projectId:string,versionId:string,phase:string,taskId:string,path:string,baseTree:string,blob:string,text:string,writable:boolean}
export function draftKey(f:FileView){return JSON.stringify([f.subject,f.projectId,f.versionId,f.phase,f.taskId,f.path])}
export function preview(old:FileView,f:FileView,text:string,reason:string){
 if(!f.writable||draftKey(f)!==draftKey(old)||old.blob!==f.blob||old.baseTree!==f.baseTree||old.text!==f.text||
    ![f.blob,f.baseTree].every(x=>/^[a-f0-9]{40}$/.test(x))||!reason.trim()||text===old.text||
    [text,f.text].some(v=>typeof v!=='string'||v.includes('\0')||new TextEncoder().encode(v).length>1048576)||
    /[\\:\0]/.test(f.path)||f.path.split('/').some(p=>!p||p==='.'||p==='..'||p.toLowerCase()==='.git'))throw Error('CONFLICT')
 const {projectId,versionId,phase,taskId}=f
 return {key:{projectId,versionId,phase,taskId},path:f.path,expectedBlob:f.blob,baseTree:f.baseTree,text,reason}
}
