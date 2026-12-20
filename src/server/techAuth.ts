import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuthOperator } from '../types/vendtrack.ts';
import { signSessionToken } from './auth.ts';
import { getEmployeeById } from './store.ts';
import { dbEnabled, getSetting, queueSetting } from './db.ts';

const TECH_FILE = path.join('/tmp', 'vendtrack-technician-accounts.json');

interface TechAccount {
  employee_id: number;
  username: string;
  salt: string;
  hash: string;
}

let accounts: TechAccount[] | null = null;

/** Loads technician logins from MySQL (no-op without a database). */
export async function hydrateTech(): Promise<void> {
  if (!dbEnabled()) return;
  const raw = await getSetting('technician_accounts');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) accounts = parsed as TechAccount[];
    } catch {
      /* ignore corrupt record */
    }
  }
  if (!accounts) accounts = [];
}

function load(): TechAccount[] {
  if (accounts) return accounts;
  if (dbEnabled()) {
    accounts = [];
    return accounts;
  }
  try {
    if (fs.existsSync(TECH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TECH_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        accounts = parsed as TechAccount[];
        return accounts;
      }
    }
  } catch {
    // ignore read errors on read-only filesystems
  }
  accounts = [];
  return accounts;
}

function save(next: TechAccount[]): void {
  accounts = next;
  if (dbEnabled()) {
    queueSetting('technician_accounts', JSON.stringify(next));
    return;
  }
  try {
    fs.writeFileSync(TECH_FILE, JSON.stringify(next), 'utf8');
  } catch {
    // in-memory fallback
  }
}

const hashPw = (pw: string, salt: string) => crypto.scryptSync(pw, salt, 64).toString('hex');

function safeEq(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

type Fail = { ok: false; error: string; status: number };

export function listTechAccounts(): Record<number, string> {
  const out: Record<number, string> = {};
  for (const a of load()) out[a.employee_id] = a.username;
  return out;
}

export function techAccountMatches(employeeId: number, username: string): boolean {
  return load().some((a) => a.employee_id === employeeId && a.username === username);
}

export function setTechAccount(
  employeeId: number,
  usernameInput: string,
  password: string,
  reserved: string[]
): { ok: true; username: string } | Fail {
  const emp = getEmployeeById(employeeId);
  if (!emp) return { ok: false, error: 'Employee not found.', status: 404 };
  if (emp.role !== 'Technician') {
    return { ok: false, error: 'Only employees with the Technician role can have a technician login.', status: 400 };
  }
  const username = (usernameInput || '').trim().toLowerCase();
  if (username.length < 3 || username.length > 40 || !/^[a-z0-9._@-]+$/.test(username)) {
    return { ok: false, error: 'Username must be 3 to 40 characters: letters, numbers and . _ @ - only.', status: 400 };
  }
  if (reserved.includes(username)) {
    return { ok: false, error: 'That username is reserved. Choose another.', status: 409 };
  }
  if (!password || password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.', status: 400 };
  }
  const list = load();
  if (list.some((a) => a.username === username && a.employee_id !== employeeId)) {
    return { ok: false, error: 'That username is already taken.', status: 409 };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const next = list.filter((a) => a.employee_id !== employeeId);
  next.push({ employee_id: employeeId, username, salt, hash: hashPw(password, salt) });
  save(next);
  return { ok: true, username };
}

export function removeTechAccount(employeeId: number): boolean {
  const list = load();
  const next = list.filter((a) => a.employee_id !== employeeId);
  if (next.length === list.length) return false;
  save(next);
  return true;
}

const tries = new Map<string, { count: number; resetAt: number }>();
function limited(key: string): boolean {
  const now = Date.now();
  const r = tries.get(key);
  if (!r || now > r.resetAt) {
    tries.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  r.count += 1;
  return r.count > 8;
}

export function verifyTechLogin(
  usernameInput: string,
  password: string
): { ok: true; token: string; operator: AuthOperator } | Fail {
  const username = (usernameInput || '').trim().toLowerCase();
  if (!username || !password) {
    return { ok: false, error: 'Username and password are required.', status: 400 };
  }
  if (limited(username)) {
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
  }
  const acct = load().find((a) => a.username === username);
  const salt = acct?.salt ?? '00'.repeat(16);
  const candidate = hashPw(password, salt);
  if (!acct || !safeEq(candidate, acct.hash)) {
    return { ok: false, error: 'Invalid technician username or password.', status: 401 };
  }
  const emp = getEmployeeById(acct.employee_id);
  if (!emp || emp.role !== 'Technician') {
    return { ok: false, error: 'This technician account is no longer active.', status: 403 };
  }
  tries.delete(username);
  const operator: AuthOperator = {
    email: acct.username,
    name: `${emp.first_name} ${emp.last_name}`,
    role: 'Technician',
    employee_id: emp.employee_id,
  };
  return { ok: true, token: signSessionToken(operator, 8), operator };
}
