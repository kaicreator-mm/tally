import {createHash} from 'node:crypto'
export function inspectPackage(bytes:Uint8Array){
 if(!(bytes instanceof Uint8Array)||!bytes.byteLength)throw Error('EMPTY_PACKAGE')
 return createHash('sha256').update(bytes).digest('hex')
}
