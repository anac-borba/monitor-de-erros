import assert from "node:assert/strict";
import test from "node:test";
import { Monitor, type Alert } from "../src/store.ts";

const STACK = "TypeError: x is undefined\n    at soma (https://a.com/app.js:1:10)\n    at clique (https://a.com/app.js:1:50)";
function setup() {
  let t = 1_700_000_000_000; const alerts: Alert[] = [];
  const mon = new Monitor(":memory:", (a) => alerts.push(a), () => t, "sal");
  const { id, key } = mon.createProject("Loja", "https://a.com");
  return { mon, id, key, alerts, tick: (ms: number) => { t += ms; } };
}
const ev = (o = {}) => ({ type: "TypeError", message: "x is undefined", stack: STACK, release: "1.0.0", user: "u1", ...o });

test("agrupa ocorrências e conta pessoas afetadas", () => {
  const { mon, id, key, alerts } = setup();
  mon.ingest(key, ev()); mon.ingest(key, ev({ user: "u2" })); mon.ingest(key, ev({ user: "u2" }));
  const [i] = mon.issues(id);
  assert.equal(i.count, 3); assert.equal(i.users, 2);
  assert.deepEqual(alerts.map((a) => a.kind), ["new"], "só avisa na primeira vez");
});

test("erro resolvido que volta em outra versão é regressão", () => {
  const { mon, id, key, alerts } = setup();
  const { issueId } = mon.ingest(key, ev());
  mon.setStatus(issueId, "resolved");
  mon.ingest(key, ev({ release: "1.0.0" }));
  assert.equal(alerts.length, 1, "ainda na versão antiga (cache do navegador) não reabre");
  mon.ingest(key, ev({ release: "1.1.0" }));
  assert.deepEqual(alerts.map((a) => a.kind), ["new", "regression"]);
  assert.equal(mon.issues(id)[0].regressed, true);
});

test("erro ignorado conta, mas não avisa", () => {
  const { mon, key, alerts } = setup();
  const { issueId } = mon.ingest(key, ev());
  mon.setStatus(issueId, "ignored");
  for (let k = 0; k < 60; k++) mon.ingest(key, ev());
  assert.deepEqual(alerts.map((a) => a.kind), ["new"]);
  assert.equal(mon.issue(issueId)!.issue.count, 61);
});

test("pico: avisa uma vez quando passa de 50 em 5 minutos", () => {
  const { mon, key, alerts, tick } = setup();
  for (let k = 0; k < 120; k++) { mon.ingest(key, ev()); tick(1000); }
  assert.equal(alerts.filter((a) => a.kind === "spike").length, 1);
});

test("guarda só os últimos 100 eventos, mas o total continua certo", () => {
  const { mon, key } = setup();
  let issueId = 0;
  for (let k = 0; k < 130; k++) issueId = mon.ingest(key, ev()).issueId;
  const n = (mon.db.prepare("SELECT COUNT(*) AS n FROM events WHERE issue_id = ?").get(issueId) as any).n;
  assert.equal(n, 100);
  assert.equal(mon.issue(issueId)!.issue.count, 130);
});

test("dados pessoais não chegam ao banco e o usuário é anonimizado", () => {
  const { mon, key } = setup();
  const { issueId } = mon.ingest(key, ev({ message: "falha para ana@gmail.com", url: "https://a.com/?token=segredo", user: "ana@gmail.com",
    breadcrumbs: [{ kind: "clique", text: "CPF 123.456.789-09" }] }));
  const dump = JSON.stringify(mon.db.prepare("SELECT * FROM events WHERE issue_id = ?").all(issueId)) + JSON.stringify(mon.issue(issueId));
  assert.ok(!/ana@gmail|segredo|123\.456/.test(dump), dump);
});

test("histórico das últimas 24 horas para o gráfico", () => {
  const { mon, id, key, tick } = setup();
  mon.ingest(key, ev()); tick(2 * 3_600_000); mon.ingest(key, ev()); mon.ingest(key, ev());
  const h = mon.issues(id)[0].hours;
  assert.equal(h.length, 24); assert.equal(h[23], 2); assert.equal(h[21], 1);
});
