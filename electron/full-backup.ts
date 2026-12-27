import type Database from "better-sqlite3";
import { ROW_SYNC_SCHEMA } from "../src/lib/row-sync-schema";
import { withRemoteChangesApplied } from "./row-sync";

type Row = Record<string, unknown>;

/**
 * Every row with its sync identity (uid, dirty...). Without it, the cloud takes restored rows for new ones
 * and all stocks and sales are counted twice.
 */
export type FullBackup = {
  tables: Record<string, Row[]>;
  tombstones: Row[];
  invoiceSequence: Row | null;
  proformaNumbers: Row[];
};

const TABLES = ROW_SYNC_SCHEMA.map((schema) => schema.table);

export function exportFullBackup(db: Database.Database): FullBackup {
  const tables: Record<string, Row[]> = {};
  TABLES.forEach((table) => {
    const rows = db.prepare(`SELECT * FROM ${table} ORDER BY id ASC`).all() as Row[];
    // Sync passwords never leave this PC.
    tables[table] = table === "users" ? rows.map((row) => ({ ...row, auth_sync_password: null })) : rows;
  });
  return {
    tables,
    tombstones: db.prepare("SELECT table_name, uid, deleted_at, pushed, ref FROM row_sync_tombstones ORDER BY id ASC").all() as Row[],
    invoiceSequence: (db.prepare("SELECT * FROM invoice_sequence_settings WHERE id = 1").get() as Row | undefined) ?? null,
    proformaNumbers: db.prepare("SELECT prefix, last_number FROM proforma_numbers ORDER BY prefix ASC").all() as Row[],
  };
}

export function restoreFullBackup(db: Database.Database, backup: FullBackup) {
  const users = backup.tables?.users;
  if (!Array.isArray(users) || !users.some((user) => user.role === "Super admin" && Number(user.active) === 1)) {
    throw new Error("Cette sauvegarde est incomplete : elle ne contient aucun super administrateur actif.");
  }

  const insertRow = (table: string, row: Row) => {
    const known = columnsOf(db, table);
    const names = Object.keys(row).filter((name) => known.has(name));
    db.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((name) => `@${name}`).join(", ")})`).run(
      Object.fromEntries(names.map((name) => [name, row[name]]))
    );
  };

  withRemoteChangesApplied(db, () => {
    db.transaction(() => {
      db.pragma("defer_foreign_keys = ON");

      const secrets = db.prepare("SELECT username, auth_sync_password FROM users WHERE auth_sync_password IS NOT NULL").all() as Array<{
        username: string;
        auth_sync_password: string;
      }>;

      [...TABLES].reverse().forEach((table) => db.prepare(`DELETE FROM ${table}`).run());
      TABLES.forEach((table) => (backup.tables[table] ?? []).forEach((row) => insertRow(table, row)));

      const giveSecretBack = db.prepare("UPDATE users SET auth_sync_password = ? WHERE LOWER(username) = LOWER(?)");
      secrets.forEach((entry) => giveSecretBack.run(entry.auth_sync_password, entry.username));

      db.prepare("DELETE FROM row_sync_tombstones").run();
      (backup.tombstones ?? []).forEach((row) => insertRow("row_sync_tombstones", row));

      restoreNumbering(db, backup);
      // Everything is read again from the cloud: changes made after this backup come back.
      db.prepare("UPDATE row_sync_state SET last_pulled_version = 0 WHERE id = 1").run();
    })();
  });
}

/** A number already printed on an invoice or a proforma must never be used again: the highest one wins. */
function restoreNumbering(db: Database.Database, backup: FullBackup) {
  const rank = (row: Row) => [Number(row.current_year), Number(row.series_index), Number(row.next_number)];
  const saved = backup.invoiceSequence;
  if (saved) {
    const current = db.prepare("SELECT * FROM invoice_sequence_settings WHERE id = 1").get() as Row | undefined;
    if (!current || compare(rank(saved), rank(current)) > 0) {
      db.prepare("INSERT OR REPLACE INTO invoice_sequence_settings (id, current_year, series_index, next_number, updated_at) VALUES (1, ?, ?, ?, ?)").run(
        ...rank(saved),
        String(saved.updated_at ?? new Date().toISOString())
      );
    }
  }
  const keepHighest = db.prepare(
    "INSERT INTO proforma_numbers (prefix, last_number) VALUES (?, ?) ON CONFLICT (prefix) DO UPDATE SET last_number = MAX(last_number, excluded.last_number)"
  );
  (backup.proformaNumbers ?? []).forEach((row) => keepHighest.run(row.prefix, row.last_number));
}

function compare(left: number[], right: number[]) {
  const index = left.findIndex((value, position) => value !== right[position]);
  return index < 0 ? 0 : left[index] - right[index];
}

function columnsOf(db: Database.Database, table: string) {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name));
}
