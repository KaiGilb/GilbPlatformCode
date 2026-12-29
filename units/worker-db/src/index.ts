/**
 * The small part of D1 a Worker uses, as an interface, so a test can back it with real SQL (node:sqlite) and keep the unique indexes
 * and one-statement limits honest. D1's own `D1Database` fits it.
 */

/** One prepared statement. `bind` gives the values (never joined into the SQL); a failed `run`, `first` or `all` rejects with D1's error. */
export interface Stmt {
  bind(...values: (string | number | null)[]): Stmt;
  run(): Promise<{ meta: { changes: number } }>;
  first<T>(): Promise<T | null>;
  /** Every row of the answer, in D1's own shape. */
  all<T>(): Promise<{ results: T[] }>;
}

/** The database a caller passes in. */
export interface Db {
  prepare(sql: string): Stmt;
  /**
   * Runs the statements in ONE call and ONE transaction (D1's `batch`: all of them are written or none, and the call is one outgoing request).
   * Every statement must come from this database's own `prepare`.
   */
  batch(statements: Stmt[]): Promise<{ meta: { changes: number } }[]>;
}

/**
 * True when a write failed on a UNIQUE or PRIMARY KEY constraint (SQLite says "UNIQUE constraint failed" for both); false for any other
 * value, another constraint included. The match is on the error's message and its cause.
 *
 * @param e the error D1 threw
 */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Error && /UNIQUE constraint failed/i.test(`${e.message} ${String(e.cause ?? "")}`);
}
