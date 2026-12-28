import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import * as schema from "./schema.js";
import { MIGRATION_SQL, runIncrementalMigrations } from "./migrations.js";
import { installProjectFolderSync } from "./project-folder.js";

export type Db = BetterSQLite3Database<typeof schema>;

const connections = new WeakMap<Db, Database.Database>();

export function sqliteFor(db: Db): Database.Database {
  const connection = connections.get(db);
  if (!connection) throw new Error("Database connection unavailable.");
  return connection;
}

export interface DatabaseConnection {
  db: Db;
  sqlite: Database.Database;
  close: () => void;
}

export function createDb(dbPath: string): DatabaseConnection {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  sqlite.exec(MIGRATION_SQL);
  runIncrementalMigrations(sqlite);

  installProjectFolderSync(sqlite);
  const db = drizzle(sqlite, { schema });
  connections.set(db, sqlite);

  return {
    db,
    sqlite,
    close: () => {
      sqlite.close();
    },
  };
}
