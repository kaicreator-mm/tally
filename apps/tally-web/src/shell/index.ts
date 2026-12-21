// The shell of the page, as logic: the controller, the route port and the state. Nothing here needs
// React or a window; the views in ./views render it.
export {createShell} from './controller.ts'
export type {Shell,ShellDeps} from './controller.ts'
export {NAVIGATION,PAGES,contextOf,createHashRoutePort,formatLocation,parseLocation,sameRoute} from './route-port.ts'
export type {Context,HashSource,Location,NavItem,Page,Route,RoutePort,Section} from './route-port.ts'
export {initial,reduce} from './state.ts'
export type {Action,Confirmation,ReadEntry,ShellState} from './state.ts'
