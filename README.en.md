# Error monitor

[![Tests](https://github.com/anac-borba/monitor-de-erros/actions/workflows/testes.yml/badge.svg)](https://github.com/anac-borba/monitor-de-erros/actions/workflows/testes.yml)
![Coverage 96%](https://img.shields.io/badge/coverage-96%25-2ea44f)

*Leia em português: [README.md](README.md)*

An error monitor for websites and web apps, in the spirit of Sentry. A small library on the site captures the errors that happen to real users. The server groups occurrences of the same cause, shows what the person did before the error, and alerts you when something new breaks or when a resolved error comes back.

**[Open the demo](https://anac-borba.github.io/monitor-de-erros/)**: the server code runs in the browser with SQLite compiled to WebAssembly, and a test shop sends real errors to the dashboard.

<img src="docs/demo.gif" alt="Each button in the test shop causes an error; the dashboard groups them and shows the stack trace and what the person did before" width="100%">

## The problem

When a site breaks in someone's browser, its author usually never finds out. The error shows up in that person's console and disappears. My own projects had this problem: I only found out about an error when it happened to me.


## Live, watching my portfolio

My [portfolio](https://anac-borba.github.io) reports to the [AWS version](aws/README.md). My other projects use the server version, which runs on [Render](https://render.com) (free plan, using the [`Dockerfile`](Dockerfile) and [`render.yaml`](render.yaml)) and receives real errors from the public pages of ten projects, which use the SDK's private mode (`private: true`: error type, message without quoted text and code location only). The `PROJETOS` variable creates the project with a fixed key at startup, and each new error arrives right away through the Discord webhook.

On the free plan the service sleeps after 15 idle minutes and its disk is wiped on restart, so the dashboard only keeps what arrived since it last woke up. The Discord alerts stay.

## What it does

- **Captures** unhandled errors, rejected promises and manually sent errors, with the stack trace.
- **Groups** occurrences of the same cause into one issue, even across different site versions.
- **Shows context:** clicks, navigation, network failures and console errors before the problem, plus browser, OS and release.
- **Counts affected people** without storing who they are.
- **Alerts** a webhook (Discord, Slack) on a new error, when a resolved error returns in a newer release, or on a spike.
- **Protects personal data:** emails, tax IDs, card numbers and tokens are erased before storing.

## How it works

**Grouping.** Each error gets a fingerprint made of the error type and the first three functions of the app's own code in the stack trace, using the file name without the build hash and without line numbers. The same error stays in the same group after a new deploy, and different errors on the same line do not get mixed. Without a stack trace, grouping uses the message with numbers, ids and quoted text replaced.

**Regression.** When an error is resolved, the monitor stores the release where it was last seen. If it returns in that same release, it is probably someone with the old page cached, so it stays resolved. If it returns in a different release, the issue is reopened as "regressed" and triggers an alert.

## Decisions

| Decision | Reason | Cost |
|---|---|---|
| The SDK sends `text/plain` with `sendBeacon` | Avoids the CORS preflight and survives the page closing | The server must accept JSON in `text/plain` |
| Stack traces parsed on the server | Does not rely on what the client sends; same for Chrome, Firefox and Safari | More work per event on the server |
| Personal data erased before storing | An error can carry someone's email or tax ID in its message or URL (privacy law) | May erase something useful, like a number that looks like a tax ID |
| Users stored as a salted hash | Allows counting affected people without knowing who they are | Cannot look up the errors of one specific person |
| Only the last 100 events per issue | The database does not grow without limit when an error spikes | Old events are lost, but counters stay correct |
| Node's built-in SQLite, no framework | Zero production dependencies, starts with one command | A single server; to scale I would use Postgres and a queue for ingestion |

## Tests

```bash
npm install
npm test           # 19 tests
npm run typecheck  # strict TypeScript
```

They cover stack-trace parsing for Chrome, Firefox and Safari, grouping across builds, personal data removal, regressions, spikes, rate limiting, oversized events and dashboard authentication.

## Run

```bash
npm install
npm run demo   # dashboard with sample data at http://localhost:4000, and a test shop at /demo
```

Real use: `ADMIN_TOKEN=a-secret ALERT_WEBHOOK=https://discord.com/api/webhooks/... npm start`, then add the SDK to the monitored site (see the Portuguese README for the snippet and the environment variables).

## Known limits

- The source map must arrive before the error: stored events are not translated again.
- Node's SQLite is still experimental (Node 22.13 or newer).

MIT license.

## AWS version

[`aws/`](aws/README.md) (Portuguese) has a serverless version with API Gateway, SQS, Lambda and DynamoDB, reusing the same grouping, scrubbing, panel and SDK. It was deployed to my AWS account on 2026-12-25 and receives errors from my portfolio ([screenshots](aws/README.md#no-ar)). My other projects still report to the Render version.
