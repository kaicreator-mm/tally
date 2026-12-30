export function validateSchema(schema:object,value:unknown):{ok:true,value:unknown}|{ok:false,error:{code:string,path:(string|number)[]}}
