/**
 * Test helpers: a D1 stand-in backed by node:sqlite, so the unique key runs as real SQL, and a JWT signer.
 *
 * `node:sqlite` is read through `process.getBuiltinModule` because vite's resolver does not know the `node:sqlite` name.
 */
import type { Db, Stmt } from "@kaigilb/gilbplatformcode-worker-db";
import { b64urlEncode } from "@kaigilb/gilbplatformcode-platform-jwt";

interface SqliteStatement {
  run(...values: unknown[]): { changes: number | bigint };
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
}
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}
interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDatabase;
}

function sqliteModule(): SqliteModule {
  const mod = process.getBuiltinModule("node:sqlite");
  if (!mod || !("DatabaseSync" in mod)) throw new Error("node:sqlite is not available in this node");
  return mod as SqliteModule;
}

/** A fresh in-memory database. */
export function newDb(): Db & { raw: SqliteDatabase } {
  const raw = new (sqliteModule().DatabaseSync)(":memory:");
  /** What each statement of this database holds, so `batch` can run it and can refuse one this database did not make (a wrapper live D1 would refuse). */
  const made = new WeakMap<Stmt, { sql: string; values: (string | number | null)[] }>();
  const statement = (sql: string, values: (string | number | null)[]): Stmt => {
    const s: Stmt = {
      bind: (...more) => statement(sql, more),
      async run() {
        const r = raw.prepare(sql).run(...values);
        return { meta: { changes: Number(r.changes) } };
      },
      async first<T>() {
        const row = raw.prepare(sql).get(...values);
        return row === undefined ? null : (row as T);
      },
      async all<T>() {
        return { results: raw.prepare(sql).all(...values) as T[] };
      },
    };
    made.set(s, { sql, values });
    return s;
  };
  return {
    raw,
    prepare: (sql) => statement(sql, []),
    // Same promise as D1's `batch`: one transaction, all or none.
    async batch(statements) {
      const parts = statements.map((s) => {
        const part = made.get(s);
        if (!part) throw new Error("batch: a statement that this database did not prepare (D1 refuses a wrapper)");
        return part;
      });
      raw.exec("BEGIN");
      try {
        const out = parts.map((p) => ({ meta: { changes: Number(raw.prepare(p.sql).run(...p.values).changes) } }));
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

const enc = new TextEncoder();
type Json = Record<string, unknown>;

/** Signs a compact JWT with ES256 (test only; the Worker never signs a JWT of this kind). */
export async function signJwt(key: CryptoKey, header: Json, claims: Json): Promise<string> {
  const input = `${b64urlEncode(enc.encode(JSON.stringify(header)))}.${b64urlEncode(enc.encode(JSON.stringify(claims)))}`;
  return `${input}.${b64urlEncode(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input)))}`;
}

