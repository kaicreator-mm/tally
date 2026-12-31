export const data={id:'data',steps:['screen-fit'],outputs:['dataset'],rule:'FIT only. Review duplicate groups, conflicting targets and held-out overlap before use.'}
export function screened(value:{accepted:number,rejected:number,review:number,rows:number,near_scan_truncated:boolean,freezeBlocked?:boolean}){
 return !value.freezeBlocked&&value.rows>0&&value.accepted===value.rows&&!value.rejected&&!value.review&&!value.near_scan_truncated
}
