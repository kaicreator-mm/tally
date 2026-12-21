// The views of the W01 shell: App over the guard and the shell, with the controller, the route port
// and the client it is created from. The views render the state the controller holds and call the
// controller; they decide nothing about what is true.
export {App} from './AppShell.tsx'
export type {Registry} from './AppShell.tsx'
export {createHashRoutePort,createShell} from '../index.ts'
export type {Context,Page,Route,Shell,ShellState} from '../index.ts'
export {createHttp} from '../../client/http.ts'
export type {Http} from '../../client/http.ts'
export type {Locale} from '../../i18n/v220/W01/index.ts'
