# worker-db

The small part of Cloudflare D1 a Worker uses, as an interface a test can back with real SQL, and the check for a unique-key failure.

## What this is

The small part of Cloudflare D1 a Worker uses, as an interface a test can back with real SQL, and the check for a unique-key failure.

- `Db` and `Stmt`: `prepare`, `bind`, `run`, `first`, `all`, `batch`. D1's own `D1Database` is meant to fit it.
- `isUniqueViolation(error)`: true when a write failed on a UNIQUE or PRIMARY KEY constraint.

## What this is not

- Not a database client, not a query builder, not a migration tool.
- Not all of D1: `exec`, `dump`, `raw` and `withSession` are not in the interface.

## How to take it

Package: `@kaigilb/gilbplatformcode-worker-db`

```sh
npm install --install-links <path-to-the-library>/units/worker-db
```

The package ships TypeScript source (`src/`). No runtime dependency.

## Examples

```ts
import { isUniqueViolation, type Db } from "@kaigilb/gilbplatformcode-worker-db";

export async function claim(db: Db, name: string): Promise<boolean> {
  try {
    await db.prepare("INSERT INTO names (name) VALUES (?)").bind(name).run();
    return true;
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
}
```

## What the host must supply

The database: on a Worker, the D1 binding.

## Do not

- Do not join a value into the SQL text. Give it to `bind`.
- Do not pass a wrapped statement to `batch`: every statement must come from the same database's own `prepare`.

## Wrong readings

- "`isUniqueViolation` is true for any constraint." It is not: `NOT NULL`, `CHECK` and others are false.
- "It reads an error code." It matches the words `UNIQUE constraint failed` in the error's message and its cause, and the value must be an `Error`.

## Where it came from

surfboard-graphics (local, no GitHub remote), commit `a10bc4eac767678e3020245fbb9c805be1cce4d3`, files `worker/src/db/index.ts` and `index.test.ts`, copied whole by script.

Named changes to the source file: none. New test: `src/pins.test.ts`.
