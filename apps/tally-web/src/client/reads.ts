// Reads bound to a generation. A read that starts supersedes the ones of its key that went before; a
// read that is invalidated by a switch is superseded by the switch. An answer applies only while the
// generation it left under is still the current one, so a late answer reaches nothing.
export type Reads={
  // The generation a read of the key would leave under now.
  current(key:string):number
  // Start a read of the key: the generation it leaves under, older ones of the key superseded.
  begin(key:string):number
  // Supersede whatever is on its way for these keys, without starting anything.
  invalidate(...keys:string[]):void
}

export function createReads():Reads{
  const generations=new Map<string,number>()
  const current=(key:string):number=>generations.get(key)??0
  const begin=(key:string):number=>{
    generations.set(key,current(key)+1)
    return current(key)
  }
  return {
    current,
    begin,
    invalidate:(...keys)=>{for(const key of new Set(keys))begin(key)},
  }
}
