import mysql from 'mysql2/promise';
import type { Pool, PoolOptions } from 'mysql2/promise';
import { VENDTRACK_MYSQL_DDL } from './schemaSql.ts';
import type { VendTrackDatabaseState } from './seedData.ts';

/**
 * MySQL / MariaDB persistence (XAMPP locally, TiDB Cloud or any MySQL host online).
 *
 * Configure with EITHER
 *   DATABASE_URL=mysql://user:password@host:3306/vendtrack_db
 * OR
 *   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME   (XAMPP defaults: 127.0.0.1, 3306, root, empty, vendtrack_db)
 * Optional: DB_SSL=true|false (default: on for remote hosts, off for localhost).
 * With neither set, the app keeps running in memory exactly as before.
 */

interface DbConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function readConfig(): DbConfig | null {
  const url = process.env.DATABASE_URL?.trim();
  let host: string;
  let port: number;
  let user: string;
  let password: string;
  let database: string;

  if (url) {
    const u = new URL(url);
    host = u.hostname;
    port = Number(u.port) || 3306;
    user = decodeURIComponent(u.username);
    password = decodeURIComponent(u.password);
    database = decodeURIComponent(u.pathname.replace(/^\//, '')) || 'vendtrack_db';
  } else if (process.env.DB_HOST?.trim() || process.env.DB_NAME?.trim()) {
    host = process.env.DB_HOST?.trim() || '127.0.0.1';
    port = Number(process.env.DB_PORT) || 3306;
    user = process.env.DB_USER?.trim() || 'root';
    password = process.env.DB_PASSWORD ?? '';
    database = process.env.DB_NAME?.trim() || 'vendtrack_db';
  } else {
    return null;
  }

  // "localhost" can resolve to IPv6 (::1) where XAMPP is not listening
  if (host === 'localhost') host = '127.0.0.1';
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error('Database name may only contain letters, numbers and underscores.');
  }
  const sslEnv = process.env.DB_SSL?.trim().toLowerCase();
  const ssl = sslEnv ? sslEnv === 'true' : !LOCAL_HOSTS.has(host);
  return { host, port, user, password, database, ssl };
}

let config: DbConfig | null | undefined;
let pool: Pool | null = null;
let lastError: string | null = null;
let connected = false;

function cfg(): DbConfig | null {
  if (config === undefined) config = readConfig();
  return config;
}

export function dbEnabled(): boolean {
  return cfg() !== null;
}

export function getDbStatus() {
  const c = cfg();
  return {
    enabled: c !== null,
    connected,
    host: c ? `${c.host}:${c.port}` : null,
    database: c?.database ?? null,
    error: lastError,
  };
}

export function setDbError(msg: string | null): void {
  lastError = msg;
}

function connOptions(c: DbConfig, withDatabase: boolean): PoolOptions {
  return {
    host: c.host,
    port: c.port,
    user: c.user,
    password: c.password,
    database: withDatabase ? c.database : undefined,
    ssl: c.ssl ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
    dateStrings: true,
    decimalNumbers: true,
    charset: 'utf8mb4',
    connectionLimit: 4,
    connectTimeout: 15000,
  };
}

export function getPool(): Pool {
  const c = cfg();
  if (!c) throw new Error('Database is not configured.');
  if (!pool) pool = mysql.createPool(connOptions(c, true));
  return pool;
}

function friendlyError(err: unknown): string {
  const e = err as { code?: string; message?: string };
  switch (e?.code) {
    case 'ECONNREFUSED':
      return 'Cannot reach MySQL. Start MySQL in the XAMPP Control Panel (or check DB_HOST / DB_PORT).';
    case 'ER_ACCESS_DENIED_ERROR':
      return 'MySQL refused the username or password (check DB_USER / DB_PASSWORD).';
    case 'ENOTFOUND':
      return 'Database host not found (check DB_HOST or DATABASE_URL).';
    case 'ER_BAD_DB_ERROR':
      return 'The database does not exist and could not be created.';
    default:
      return e?.message || String(err);
  }
}

/** Connects, creates the database and any missing tables (idempotent). */
export async function initDb(): Promise<void> {
  const c = cfg();
  if (!c) return;
  try {
    // 1. Create the database if it does not exist yet (ignored on hosts that forbid it)
    try {
      const bare = await mysql.createConnection(connOptions(c, false) as mysql.ConnectionOptions);
      try {
        await bare.query(
          `CREATE DATABASE IF NOT EXISTS \`${c.database}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
      } finally {
        await bare.end();
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ER_ACCESS_DENIED_ERROR') throw err;
    }

    // 2. Create the 12 tables and indexes
    const p = getPool();
    const statements = VENDTRACK_MYSQL_DDL.split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^(CREATE DATABASE|USE)\b/i.test(s));

    for (const stmt of statements) {
      const sql = stmt.replace(/^CREATE TABLE\s+(?!IF NOT EXISTS)/i, 'CREATE TABLE IF NOT EXISTS ');
      try {
        await p.query(sql);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'ER_DUP_KEYNAME' || code === 'ER_TABLE_EXISTS_ERROR') continue; // already there
        throw err;
      }
    }

    // 3. App support table (login records + session secret), outside the 12-table ERD
    await p.query(
      `CREATE TABLE IF NOT EXISTS app_settings (
         setting_key VARCHAR(50) NOT NULL,
         setting_value TEXT NOT NULL,
         PRIMARY KEY (setting_key)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );
    connected = true;
    lastError = null;
  } catch (err) {
    connected = false;
    lastError = friendlyError(err);
    throw new Error(lastError);
  }
}

// ---------------------------------------------------------------------------
// Entity tables <-> in-memory state
// ---------------------------------------------------------------------------
type StateKey = Exclude<keyof VendTrackDatabaseState, 'counters'>;

const TABLES: Array<{ table: string; key: StateKey; cols: string[]; counter?: keyof VendTrackDatabaseState['counters']; id?: string }> = [
  { table: 'LOCATION', key: 'locations', counter: 'location_id', id: 'location_id', cols: ['location_id', 'site_name', 'address', 'city', 'contact_person', 'contact_no'] },
  { table: 'CATEGORY', key: 'categories', counter: 'category_id', id: 'category_id', cols: ['category_id', 'category_name', 'description'] },
  { table: 'SUPPLIER', key: 'suppliers', counter: 'supplier_id', id: 'supplier_id', cols: ['supplier_id', 'supplier_name', 'contact_person', 'contact_no', 'email', 'address'] },
  { table: 'MACHINE', key: 'machines', counter: 'machine_id', id: 'machine_id', cols: ['machine_id', 'location_id', 'serial_no', 'model', 'machine_type', 'install_date', 'machine_status'] },
  { table: 'EMPLOYEE', key: 'employees', counter: 'employee_id', id: 'employee_id', cols: ['employee_id', 'first_name', 'last_name', 'role', 'email', 'contact_no', 'date_hired'] },
  { table: 'PRODUCT', key: 'products', counter: 'product_id', id: 'product_id', cols: ['product_id', 'sku', 'product_name', 'category_id', 'supplier_id', 'unit_cost', 'unit_price'] },
  { table: 'MACHINE_SLOT', key: 'machine_slots', cols: ['machine_id', 'slot_no', 'product_id', 'quantity', 'max_capacity'] },
  { table: 'MAINTENANCE', key: 'maintenance', counter: 'maintenance_id', id: 'maintenance_id', cols: ['maintenance_id', 'machine_id', 'employee_id', 'issue_description', 'reported_date', 'resolved_date', 'maintenance_status', 'repair_cost'] },
  { table: 'RESTOCK', key: 'restocks', counter: 'restock_id', id: 'restock_id', cols: ['restock_id', 'machine_id', 'employee_id', 'restock_date'] },
  { table: 'RESTOCK_ITEM', key: 'restock_items', cols: ['restock_id', 'product_id', 'quantity_added'] },
  { table: 'SALE', key: 'sales', counter: 'sale_id', id: 'sale_id', cols: ['sale_id', 'machine_id', 'sale_datetime', 'payment_method'] },
  { table: 'SALE_ITEM', key: 'sale_items', cols: ['sale_id', 'product_id', 'quantity', 'unit_price_at_sale'] },
];

const toDb = (col: string, v: unknown) => {
  if (v === undefined || v === '') return null;
  if (col === 'sale_datetime' && typeof v === 'string') return v.replace('T', ' ').slice(0, 19);
  return v;
};

export async function loadStateFromDb(): Promise<VendTrackDatabaseState | null> {
  const p = getPool();
  const state: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    const [rows] = await p.query(`SELECT ${t.cols.map((c) => `\`${c}\``).join(', ')} FROM \`${t.table}\``);
    state[t.key] = (rows as Array<Record<string, unknown>>).map((r) => {
      const out = { ...r };
      if (t.key === 'sales' && typeof out.sale_datetime === 'string') {
        out.sale_datetime = (out.sale_datetime as string).replace(' ', 'T');
      }
      return out;
    });
  }
  const empty = ['locations', 'machines', 'products', 'employees'].every((k) => (state[k] as unknown[]).length === 0);
  if (empty) return null;

  const counters: Record<string, number> = {};
  for (const t of TABLES) {
    if (t.counter && t.id) {
      const max = (state[t.key] as Array<Record<string, number>>).reduce((m, r) => Math.max(m, Number(r[t.id!]) || 0), 0);
      counters[t.counter] = max + 1;
    }
  }
  return { ...(state as object), counters } as unknown as VendTrackDatabaseState;
}

/** Replaces every table's rows with the in-memory state, inside one transaction. */
export async function flushStateToDb(state: VendTrackDatabaseState): Promise<void> {
  // Build all rows synchronously so the snapshot is consistent
  const batches = TABLES.map((t) => ({
    t,
    rows: (state[t.key] as unknown as Array<Record<string, unknown>>).map((r) => t.cols.map((c) => toDb(c, r[c]))),
  }));

  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    // children first, so ON DELETE RESTRICT never blocks
    for (const { t } of [...batches].reverse()) {
      await conn.query(`DELETE FROM \`${t.table}\``);
    }
    // parents first
    for (const { t, rows } of batches) {
      if (rows.length === 0) continue;
      await conn.query(`INSERT INTO \`${t.table}\` (${t.cols.map((c) => `\`${c}\``).join(', ')}) VALUES ?`, [rows]);
    }
    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw new Error(friendlyError(err));
  } finally {
    conn.release();
  }
}

// ---------------------------------------------------------------------------
// Key/value settings (admin login, technician logins, session secret)
// ---------------------------------------------------------------------------
export async function getSetting(key: string): Promise<string | null> {
  const [rows] = await getPool().query('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
  const row = (rows as Array<{ setting_value: string }>)[0];
  return row ? row.setting_value : null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await getPool().query(
    'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
    [key, value]
  );
}

let settingsChain: Promise<string | null> = Promise.resolve(null);

/** Queues a settings write; await waitForSettings() to learn whether it succeeded. */
export function queueSetting(key: string, value: string): void {
  settingsChain = settingsChain.then(async () => {
    try {
      await setSetting(key, value);
      return null;
    } catch (err) {
      const msg = friendlyError(err);
      lastError = msg;
      return msg;
    }
  });
}

export function waitForSettings(): Promise<string | null> {
  return settingsChain;
}
