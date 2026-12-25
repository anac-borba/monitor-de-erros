# monitor-de-erros-sdk

Browser SDK for [monitor-de-erros](https://github.com/anac-borba/monitor-de-erros), a small self-hosted error monitor. It captures uncaught errors and rejected promises with the stack trace, the page and the last breadcrumbs, and sends them to your monitor. The server groups equal errors, removes personal data (e-mails, CPF, card numbers) and alerts you when something new breaks or an old error comes back.

```bash
npm install monitor-de-erros-sdk
```

```js
import { init, capture } from 'monitor-de-erros-sdk';

init({ endpoint: 'https://YOUR-MONITOR/api/PROJECT-KEY/events', release: '1.4.0' });

try { riskyThing(); } catch (e) { capture(e); }
```

Without a bundler, load it with a script tag from your monitor: `<script src="https://YOUR-MONITOR/sdk.js"></script>`, then `Monitor.init({...})`.

If your site promises that nothing people type leaves the browser, add `private: true`. Only the error type, the message without quoted text and the code location are sent: no breadcrumbs, no visitor id, no query string or hash.

It sends at most 30 errors per page, counts the same error repeated within 5 seconds once, and uses `sendBeacon` so reports survive page unloads. About 2 kB gzipped, no dependencies.

MIT · Ana Clara Alcântara
