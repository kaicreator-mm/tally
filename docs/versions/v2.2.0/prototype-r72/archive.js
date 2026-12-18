'use strict';
// Reproducible Git objects for an isolated sample repository. Never writes a remote.
function makeArchive(){
  const enc=new TextEncoder(),bytes=x=>typeof x==='string'?enc.encode(x):x;
  function join(...parts){
    const arrays=parts.map(bytes),a=new Uint8Array(arrays.reduce((n,b)=>n+b.length,0));
    let at=0;for(const b of arrays){a.set(b,at);at+=b.length;}return a;
  }
  // Standard Git SHA-1 object identity, only for interoperability. Tests compare with git fast-import.
  function digest(input){
    const a=bytes(input),p=new Uint8Array(Math.ceil((a.length+9)/64)*64),v=new DataView(p.buffer);
    p.set(a);p[a.length]=128;v.setUint32(p.length-4,a.length*8);
    const h=[0x67452301,0xefcdab89,0x98badcfe,0x10325476,0xc3d2e1f0],w=new Uint32Array(80);
    const rot=(n,b)=>(n<<b)|(n>>>(32-b));
    for(let i=0;i<p.length;i+=64){
      let [a,b,c,d,e]=h;
      for(let k=0;k<80;k++){
        w[k]=k<16?v.getUint32(i+k*4):rot(w[k-3]^w[k-8]^w[k-14]^w[k-16],1);
        const f=k<20?(b&c)|(~b&d):k<40?b^c^d:k<60?(b&c)|(b&d)|(c&d):b^c^d;
        const t=rot(a,5)+f+e+w[k]+[0x5a827999,0x6ed9eba1,0x8f1bbcdc,0xca62c1d6][Math.floor(k/20)];
        e=d;d=c;c=rot(b,30);b=a;a=t|0;
      }
      for(const [k,n] of [a,b,c,d,e].entries())h[k]=(h[k]+n)>>>0;
    }
    return h.map(n=>n.toString(16).padStart(8,'0')).join('');
  }
  const gitId=(type,body)=>digest(join(type+' '+bytes(body).length+'\0',body));
  const blob=data=>gitId('blob',data);
  const oid=obj=>blob(JSON.stringify(obj));
  function tree(files){
    const root={};
    for(const [path,id] of Object.entries(files)){
      const parts=path.split('/'),name=parts.pop();let dir=root;
      for(const key of parts)dir=dir[key]||(dir[key]={});
      dir[name]=id;
    }
    const walk=d=>{
      const names=Object.keys(d).map(k=>typeof d[k]==='string'?k:k+'/').sort();
      const entries=names.map(name=>{
        const folder=name.endsWith('/'),k=folder?name.slice(0,-1):name;
        const hash=folder?walk(d[k]):d[k];
        return join((folder?'40000 ':'100644 ')+k+'\0',Uint8Array.from(hash.match(/../g),x=>parseInt(x,16)));
      });
      return gitId('tree',join(...entries));
    };
    return walk(root);
  }
  const json=x=>JSON.stringify(x,null,2)+'\n';
  const index=files=>Object.fromEntries(Object.entries(files).map(([p,data])=>[p,blob(data)]));
  function commit(repo,branch,agent,message,when,parents,changes) {
    const snapshots=parents.map(id=>repo.find(x=>x.sha===id).files);
    const files=Object.assign({},...snapshots,index(changes));
    const root=tree(files);
    const identity=agent+' <'+agent.toLowerCase()+'@tally.invalid> '+Math.floor(Date.parse(when)/1000)+' +0000';
    const body=['tree '+root,...parents.map(s=>'parent '+s),'author '+identity,'committer '+identity,'',message,''].join('\n');
    const sha=gitId('commit',body);
    repo.push({sha,root,identity,message,branch,parents,changes,files,when});
    return sha;
  }
  function stream(repo){
    const data=s=>'data '+bytes(s).length+'\n'+s+'\n';
    const mark=sha=>':'+(repo.findIndex(c=>c.sha===sha)+1);
    let out='feature done\n';
    for(const c of repo){
      out+='commit refs/heads/'+c.branch+'\nmark '+mark(c.sha)+'\nauthor '+c.identity+'\ncommitter '+c.identity+'\n'+data(c.message+'\n');
      c.parents.forEach((sha,i)=>{out+=(i?'merge ':'from ')+mark(sha)+'\n';});
      // fast-import takes the first parent's contents. Explicitly materialize the other parents.
      const base=repo.find(x=>x.sha===c.parents[0])?.files||{};
      for(const [path,id] of Object.entries(c.files)){
        if(base[path]===id)continue;
        const src=repo.find(x=>x.files[path]===id && Object.prototype.hasOwnProperty.call(x.changes,path));
        out+='M 100644 inline '+path+'\n'+data(src.changes[path]);
      }
      out+='\n';
    }
    return out+'done\n';
  }
  function zip(files) {
    const crc=buf=>{
      let n=-1;
      for(const b of buf){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}
      return (~n)>>>0;
    };
    const u16=n=>new Uint8Array([n,n>>8]),u32=n=>join(u16(n),u16(n>>>16));
    const entries=[],toc=[];let offset=0;
    for(const [path,body] of Object.entries(files)){
      const name=bytes(path),data=bytes(body);
      const head=join(u16(20),u16(2048),u16(0),u16(0),u16(33),u32(crc(data)),u32(data.length),u32(data.length),u16(name.length),u16(0));
      const entry=join(u32(0x04034b50),head,name,data);
      entries.push(entry);toc.push(join(u32(0x02014b50),u16(20),head,new Uint8Array(10),u32(offset),name));
      offset+=entry.length;
    }
    const dir=join(...toc);
    return join(...entries,dir,u32(0x06054b50),u32(0),u16(toc.length),u16(toc.length),u32(dir.length),u32(offset),u16(0));
  }
  function deliveryFiles(x){
    const files={},c=x.candidates?.slice(-1)[0];
    if(!c)return files;
    files['evidence/qualification.json']=json(x.qualification||{});
    files['dist/release-manifest.json']=json(c);
    files['release/rollback.json']=json({previous:x.previous,target:c.target,mode:'保留原订单，回退新业务入口'});
    files['release/notes.json']=json({sample:true,version:c.version,candidate:c.key,source:c.source,plan:c.plan,
      target:c.target,sdk:x.resources.config.sdk.version,changes:{before:x.previous?.r||null,after:x.r},components:c.components,
      exclusions:x.manifest.excluded,qualificationBoundary:'仅为本地合成样例；实际安装、真实迁移、保留验证及真实发布 NOT_RUN'});
    // Export the exact accepted sample artifact files, even when a newer repair is in progress.
    const manifestCommit=x.repo.find(r=>r.changes['dist/release-manifest.json']===json(c));
    const refs=[...c.commits,...(manifestCommit?[['T07',manifestCommit.sha]]:[])];
    for(const [id,sha] of refs){
      const t=x.tasks.find(v=>v.id===id),commit=x.repo.find(r=>r.sha===sha);
      if(t&&commit&&Object.prototype.hasOwnProperty.call(commit.changes,t.file))files['candidate-files/'+t.file]=commit.changes[t.file];
    }
    return files;
  }
  function evidence(b,x,spec){
    const files={...b.files,...b.exchange,'BLUEPRINT.md':spec};
    if(!x)return files;
    const key='evidence/';
    files[key+'review.json']=json(x.audit);files[key+'batch.json']=json(x);
    files[key+'test-runs.json']=json(x.runs||[]);
    files[key+'deployment.json']=json({lock:x.lock||null,deployment:x.deployment||null});
    Object.assign(files,deliveryFiles(x));
    if(x.lock?.packet)files['release/packet-index.json']=json(x.lock.packet);
    if(x.review.draft)files[key+'plan.json']=json(x.lockedPlan||x.review.draft);
    for(const t of x.tasks){
      files[key+'tasks/'+t.id+'.json']=json(t);
      for(const r of t.runs)files[key+'logs/'+r.claim+'.log']=r.log.join('\n')+'\n';
    }
    files['history.fi']=stream(x.repo);
    files['git-index.json']=json(x.repo.map(({sha,parents,branch,message})=>({sha,parents,branch,message})));
    files['README.txt']=[
      'Tally v2.2.0 · '+x.key+' · 本地工程证据样例',
      '先读 BLUEPRINT.md。打开 blueprint/domain.yaml，由 refs 定位规则、策略、来源和验收场景。',
      'exchange/ 保存只读选区和清单。evidence/ 下的 review.json、plan.json、tasks/、logs/、test-runs.json 对应不同环节。',
      '尚未产生的任务或测试没有记录。git-index.json 记录每次提交和父提交。角色与执行环境均为样例。',
      '只在新建的空白演示仓库中导入。以下命令供 Git Bash 或 POSIX shell 使用。',
      'git init --object-format=sha1 sample-repo',
      'git -C sample-repo fast-import < history.fi',
      'git -C sample-repo log --all --graph --oneline',
      '每次成功生成提交的尝试有独立分支，未接入远端。'
    ].join('\n')+'\n';
    return files;
  }
  return {evidence,deliveryFiles,gitId,oid,blob,tree,index,json,commit,stream,zip};
}
if(typeof module!=='undefined'&&module.exports)module.exports=makeArchive;
