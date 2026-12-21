// The entry of the page: the W01 shell over the host's API, following the fragment of the location.
// The registry of page views is wired by the integration task; until then every page says its view is
// not registered, and the shell, the scope and the permissions are all that shows.
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {App, createHashRoutePort, createHttp, createShell} from '../shell/views/index.tsx';
import type {Registry} from '../shell/views/index.tsx';
import {detectLocale, rememberLocale} from '../i18n/index.ts';
import '../shell/views/shell.css';

const routePort = createHashRoutePort({
  getHash: () => window.location.hash,
  setHash: (hash) => { window.location.hash = hash; },
  addEventListener: (type, listener) => window.addEventListener(type, listener),
  removeEventListener: (type, listener) => window.removeEventListener(type, listener),
});
const locale = detectLocale({ storage: window.localStorage });
rememberLocale(window.localStorage, locale);
const registry: Registry = {};
const shell = createShell({ http: createHttp((url, init) => fetch(url, init)), routePort });
shell.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App shell={shell} locale={locale} registry={registry}/>
  </StrictMode>,
);
