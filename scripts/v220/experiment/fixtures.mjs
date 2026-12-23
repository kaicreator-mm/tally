// Offline smoke test only. Never supplied to the live generator.
export const sources={
 loans:`export default rows=>{const s=new Set;for(const [op,id] of rows)if(id.trim()){if(op==='borrow')s.add(id);if(op==='return')s.delete(id)}return [...s].sort()}`,
 stock:`export default input=>input.reduce(([n,r],v,i)=>n+v<0?[n,[...r,i]]:[n+v,r],[0,[]])`,
 billing:`export default lines=>lines.reduce((n,[p,q,d])=>n+Math.floor((p*q*(100-d)+50)/100),0)`,
 exports:`export default rows=>rows.filter(r=>r.consent===true).map(r=>({id:r.id,name:r.name??''}))`,
 schedule:`export default rows=>rows.filter(([a,b])=>a<b).sort((a,b)=>a[0]-b[0]).reduce((r,[a,b])=>{const x=r.at(-1);if(x&&x[1]>a)x[1]=Math.max(b,x[1]);else r.push([a,b]);return r},[])`,
 release:`export default rows=>{const done=new Set;while(done.size<rows.length){const x=rows.filter(([k,d])=>!done.has(k)&&d.every(t=>done.has(t))).map(x=>x[0]).sort()[0];if(x===undefined)return null;done.add(x)}return [...done]}`
}
