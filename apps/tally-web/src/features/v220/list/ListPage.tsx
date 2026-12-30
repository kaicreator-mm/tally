import {useId} from 'react'
import type {ReactNode} from 'react'

// The shared furniture of the v2.2 list pages: one panel with a heading, the actions of that
// heading beside it, and a table that scrolls inside the panel instead of widening the page.
// Presentation only; data, selection and behavior stay with the page that composes them.
export function ListPage({title,actions,hint,children,label}:
 {title:ReactNode,actions?:ReactNode,hint?:ReactNode,children:ReactNode,label?:string}){
  const headingId=useId()
  return <section className="list-page" {...(label?{'aria-label':label}:{'aria-labelledby':headingId})}>
    {title!=null&&<header className="list-head">
      <h2 id={headingId}>{title}</h2>
      {actions&&<div className="list-actions">{actions}</div>}
    </header>}
    {hint&&<p className="list-hint">{hint}</p>}
    {children}
  </section>
}

// One column of the shared table: what the header says, and what a row shows in it. A column that
// carries prose opts into wrapping; the short data columns stay on one line.
export type Column<T>={key:string,header:ReactNode,cell:(row:T)=>ReactNode,width?:string,wrap?:boolean}

// The shared table: a scroll frame around a plain table, headers named as column headers for the
// screen readers, stable row keys, and one empty state when there is nothing to list. A page that
// has to reach the table element itself, to restore focus in it, names it by its reference.
export function DataTable<T>({rows,columns,rowKey,empty,className,caption,tableRef}:
 {rows:readonly T[],columns:readonly Column<T>[],rowKey:(row:T,index:number)=>string,empty?:ReactNode,
  className?:string,caption?:string,tableRef?:React.RefObject<HTMLTableElement>}){
  if(rows.length===0)return empty===undefined?null:<div className="list-empty" role="status">{empty}</div>
  return <div className={className?'list-scroll '+className:'list-scroll'}>
    <table ref={tableRef}>{caption?<caption className="list-hint">{caption}</caption>:null}
      <thead><tr>{columns.map(column=><th key={column.key} scope="col"
        {...(column.width?{style:{width:column.width}}:{})}>{column.header}</th>)}</tr></thead>
      <tbody>{rows.map((row,index)=><tr key={rowKey(row,index)}>{columns.map(column=>
        <td key={column.key} className={column.wrap?'list-wrap':undefined}>{column.cell(row)}</td>)}</tr>)}</tbody>
    </table>
  </div>
}
