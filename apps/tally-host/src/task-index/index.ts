// The task index: the service over the catalog and the run records, the local day as an interval,
// the cursor, and the projection as pure functions for whoever judges a page.
export {createTaskIndex} from './service.ts'
export type {RunPage,Runs,TaskDetail,TaskIndex,TaskIndexDeps,TaskIndexOptions,TaskQuery} from './service.ts'
export {intervalOf,midnightOf,zoneOffset} from './interval.ts'
export type {Interval} from './interval.ts'
export {encodeCursor,decodeCursor} from './cursor.ts'
export type {Cursor} from './cursor.ts'
export {TASK_STATUSES,compareRows,projectFacts,rowKey,rowOf,runsOf,selectRows} from './rows.ts'
export type {CatalogProject,Facts,Filters,RunRow,TaskFacts,TaskMetadata,TaskRow,TaskStatus} from './rows.ts'
