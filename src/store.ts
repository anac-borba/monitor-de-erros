// Guarda projetos, problemas (erros agrupados) e eventos num SQLite, e decide quando avisar.
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { culprit, fingerprint } from "./fingerprint.ts";
import { scrub } from "./scrub.ts";
import { parseStack, type Frame } from "./stack.ts";
import { parseUA } from "./useragent.ts";

export interface IncomingEvent {
  type?: string; message?: string; stack?: string; url?: string; release?: string; user?: string;
  breadcrumbs?: Array<{ ts?: number; kind?: string; text?: string }>; tags?: Record<string, string>;
}
export type AlertKind = "new" | "regression" | "spike";
export interface Alert { kind: AlertKind; project: string; issueId: number; title: string; culprit: string; release: string | null; count?: number }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE, origin TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, fingerprint TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL, culprit TEXT,
  status TEXT NOT NULL DEFAULT 'unresolved', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
  first_release TEXT, last_release TEXT, resolved_in TEXT, resolved_at INTEGER, regressed_at INTEGER, UNIQUE (project_id, fingerprint)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, ts INTEGER NOT NULL, release TEXT, url TEXT, browser TEXT, os TEXT, user_hash TEXT,
  message TEXT, frames TEXT, breadcrumbs TEXT, tags TEXT
);
CREATE INDEX IF NOT EXISTS events_issue ON events(issue_id, id);
CREATE TABLE IF NOT EXISTS issue_users (issue_id INTEGER NOT NULL, user_hash TEXT NOT NULL, PRIMARY KEY (issue_id, user_hash));
CREATE TABLE IF NOT EXISTS issue_hours (issue_id INTEGER NOT NULL, hour INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (issue_id, hour));
`;

const KEEP_EVENTS = 100;     // eventos guardados por problema (os contadores continuam somando)
const SPIKE_COUNT = 50;      // pico: 50 ocorrências…
const SPIKE_WINDOW = 5 * 60_000; // …em 5 minutos
const SPIKE_COOLDOWN = 30 * 60_000;

const clip = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));

export class Monitor {
  db: DatabaseSync;
  private salt: string;
  private recent = new Map<number, number[]>();
  private spikeAt = new Map<number, number>();

  constructor(path = ":memory:", private onAlert: (a: Alert) => void = () => {}, private now = () => Date.now(), salt?: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL;" + SCHEMA);
    this.salt = salt ?? randomBytes(16).toString("hex");
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  // ---------- projetos ----------

  createProject(name: string, origin?: string, key = randomBytes(12).toString("base64url")) {
    const r = this.db.prepare("INSERT INTO projects (name, key, origin, created_at) VALUES (?, ?, ?, ?)")
      .run(clip(name, 60) || "Projeto", key, origin ?? null, this.now());
    return { id: Number(r.lastInsertRowid), key };
  }

  projectByKey(key: string) {
    return this.db.prepare("SELECT * FROM projects WHERE key = ?").get(key) as { id: number; name: string; origin: string | null } | undefined;
  }

  projects() {
    return this.db.prepare(`SELECT p.id, p.name, p.key, p.origin,
      (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.status = 'unresolved') AS open FROM projects p ORDER BY p.id`).all();
  }

  // ---------- ingestão ----------

  ingest(projectKey: string, e: IncomingEvent, userAgent?: string): { issueId: number; isNew: boolean } {
    const project = this.projectByKey(projectKey);
    if (!project) throw new Error("projeto não encontrado");
    const t = this.now();
    const type = clip(e.type, 80) || "Error";
    const message = scrub(clip(e.message, 1000) || "(sem mensagem)");
    const frames: Frame[] = parseStack(scrub(clip(e.stack, 20000)), project.origin ?? undefined)
      .map((f) => ({ ...f, file: scrub(f.file) }));
    const fp = fingerprint(type, message, frames);
    const release = clip(e.release, 60);
    const ua = parseUA(userAgent);
    const userHash = e.user ? createHash("sha256").update(this.salt + e.user).digest("hex").slice(0, 12) : null;
    const crumbs = (Array.isArray(e.breadcrumbs) ? e.breadcrumbs : []).slice(-20)
      .map((b) => ({ ts: Number(b.ts) || t, kind: clip(b.kind, 20) || "log", text: scrub(clip(b.text, 300)) }));
    const tags = Object.fromEntries(Object.entries(e.tags && typeof e.tags === "object" ? e.tags : {}).slice(0, 20)
      .map(([k, v]) => [clip(k, 40), scrub(clip(v, 200))]));

    const alerts: Alert[] = [];
    const result = this.tx(() => {
      let issue = this.db.prepare("SELECT * FROM issues WHERE project_id = ? AND fingerprint = ?").get(project.id, fp) as any;
      let isNew = false;
      if (!issue) {
        isNew = true;
        const r = this.db.prepare(`INSERT INTO issues (project_id, fingerprint, type, message, culprit, first_seen, last_seen, first_release, last_release)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(project.id, fp, type, message, culprit(frames), t, t, release, release);
        issue = { id: Number(r.lastInsertRowid), status: "unresolved" };
        alerts.push({ kind: "new", project: project.name, issueId: issue.id, title: `${type}: ${message}`, culprit: culprit(frames), release });
      } else if (issue.status === "resolved" && (!issue.resolved_in || release !== issue.resolved_in)) {
        // Voltou depois de resolvido, numa versão diferente da que tinha o conserto: regressão.
        this.db.prepare("UPDATE issues SET status = 'unresolved', regressed_at = ? WHERE id = ?").run(t, issue.id);
        alerts.push({ kind: "regression", project: project.name, issueId: issue.id, title: `${type}: ${message}`, culprit: issue.culprit, release });
      }
      this.db.prepare("UPDATE issues SET count = count + 1, last_seen = ?, last_release = COALESCE(?, last_release), message = ? WHERE id = ?")
        .run(t, release, message, issue.id);
      this.db.prepare(`INSERT INTO events (issue_id, ts, release, url, browser, os, user_hash, message, frames, breadcrumbs, tags)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(issue.id, t, release, scrub(clip(e.url, 500)) ?? null, ua.browser, ua.os, userHash,
        message, JSON.stringify(frames.slice(0, 30)), JSON.stringify(crumbs), JSON.stringify(tags));
      if (userHash) this.db.prepare("INSERT OR IGNORE INTO issue_users (issue_id, user_hash) VALUES (?, ?)").run(issue.id, userHash);
      this.db.prepare("INSERT INTO issue_hours (issue_id, hour, n) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1")
        .run(issue.id, Math.floor(t / 3_600_000));
      this.db.prepare("DELETE FROM events WHERE issue_id = ? AND id <= (SELECT id FROM events WHERE issue_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)")
        .run(issue.id, issue.id, KEEP_EVENTS);
      return { issueId: issue.id as number, isNew, ignored: issue.status === "ignored" };
    });

    const spike = this.checkSpike(result.issueId, t);
    if (spike && !result.ignored) alerts.push({ kind: "spike", project: project.name, issueId: result.issueId, title: `${type}: ${message}`, culprit: culprit(frames), release, count: spike });
    for (const a of alerts) this.onAlert(a);
    return { issueId: result.issueId, isNew: result.isNew };
  }

  private checkSpike(issueId: number, t: number): number | null {
    const list = (this.recent.get(issueId) ?? []).filter((x) => t - x < SPIKE_WINDOW);
    list.push(t);
    this.recent.set(issueId, list);
    if (list.length >= SPIKE_COUNT && t - (this.spikeAt.get(issueId) ?? -Infinity) > SPIKE_COOLDOWN) {
      this.spikeAt.set(issueId, t);
      return list.length;
    }
    return null;
  }

  // ---------- painel ----------

  setStatus(issueId: number, status: "resolved" | "ignored" | "unresolved") {
    const issue = this.db.prepare("SELECT last_release FROM issues WHERE id = ?").get(issueId) as { last_release: string | null } | undefined;
    if (!issue) return false;
    // "Resolvido" vale a partir da versão em que o erro foi visto por último: se voltar numa versão diferente, é regressão.
    this.db.prepare("UPDATE issues SET status = ?, resolved_in = ?, resolved_at = ? WHERE id = ?")
      .run(status, status === "resolved" ? issue.last_release : null, status === "resolved" ? this.now() : null, issueId);
    return true;
  }

  issues(projectId: number, status = "unresolved", q = "") {
    const hourNow = Math.floor(this.now() / 3_600_000);
    const rows = this.db.prepare(`SELECT i.*, (SELECT COUNT(*) FROM issue_users u WHERE u.issue_id = i.id) AS users FROM issues i
      WHERE project_id = ? AND status = ? AND (? = '' OR message LIKE ? OR type LIKE ? OR culprit LIKE ?) ORDER BY last_seen DESC LIMIT 200`)
      .all(projectId, status, q, `%${q}%`, `%${q}%`, `%${q}%`) as any[];
    const hours = this.db.prepare("SELECT hour, n FROM issue_hours WHERE issue_id = ? AND hour > ?");
    return rows.map((r) => {
      const h = new Array(24).fill(0);
      for (const x of hours.all(r.id, hourNow - 24) as any[]) h[23 - (hourNow - x.hour)] = x.n;
      return { ...r, hours: h, isNew: this.now() - r.first_seen < 2 * 3_600_000, regressed: !!r.regressed_at && r.status === "unresolved" };
    });
  }

  issue(issueId: number) {
    const issue = this.db.prepare("SELECT i.*, (SELECT COUNT(*) FROM issue_users u WHERE u.issue_id = i.id) AS users FROM issues i WHERE id = ?").get(issueId) as any;
    if (!issue) return null;
    const events = (this.db.prepare("SELECT * FROM events WHERE issue_id = ? ORDER BY id DESC LIMIT 20").all(issueId) as any[])
      .map((e) => ({ ...e, frames: JSON.parse(e.frames), breadcrumbs: JSON.parse(e.breadcrumbs), tags: JSON.parse(e.tags) }));
    const group = (col: string) => this.db.prepare(`SELECT ${col} AS name, COUNT(*) AS n FROM events WHERE issue_id = ? GROUP BY ${col} ORDER BY n DESC LIMIT 6`).all(issueId);
    return { issue, events, browsers: group("browser"), os: group("os"), releases: group("release") };
  }
}
