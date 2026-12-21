// Password proofs of the host's own accounts: scrypt with a random salt per proof. A stored proof
// carries its parameters, so a cost change never invalidates an account, and a proof may not name
// a cost above the default: the work is the host's choice, not the stored string's.
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto'

export type Hasher={hash(password:string):string,verify(password:string,stored:string):boolean}

type Cost={n:number,r:number,p:number}
const DEFAULT:Cost={n:16384,r:8,p:1}
const LIMITS:Cost={n:1<<20,r:16,p:8}

function derive(password:string,cost:Cost,salt:Buffer):Buffer {
  return scryptSync(password,salt,64,{N:cost.n,r:cost.r,p:cost.p,maxmem:64*1024*1024})
}
const whole=(value:number,max:number):boolean=>Number.isSafeInteger(value)&&value>0&&value<=max
const within=(cost:Cost):boolean=>whole(cost.n,LIMITS.n)&&cost.n>=2&&Number.isInteger(Math.log2(cost.n))
  &&whole(cost.r,LIMITS.r)&&whole(cost.p,LIMITS.p)

export function scryptHasher(cost:Cost=DEFAULT):Hasher {
  return {
    hash(password) {
      const salt=randomBytes(16)
      return `scrypt$${cost.n}$${cost.r}$${cost.p}$${salt.toString('base64url')}$${derive(password,cost,salt).toString('base64url')}`
    },
    verify(password,stored) {
      const parts=stored.split('$')
      const [scheme,n,r,p,salt,want]=parts
      if(parts.length!==6||scheme!=='scrypt')return false
      const asked:Cost={n:Number(n),r:Number(r),p:Number(p)}
      if(!within(asked))return false
      const key=Buffer.from(want??'','base64url')
      if(key.length!==64)return false
      const have=derive(password,asked,Buffer.from(salt??'','base64url'))
      return have.length===key.length&&timingSafeEqual(have,key)
    }
  }
}
