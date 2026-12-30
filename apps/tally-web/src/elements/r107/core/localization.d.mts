export function localization(dictionaries:Record<string,Record<string,string>>,options:{locale:string,fallback:string[]}):{
 lookup(key:string):{text:string,locale:string}|null
 number(value:number,options?:Intl.NumberFormatOptions):string
}
