import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { AuthOperator, AuthStatusResponse, EmployeeRole } from '../types/vendtrack.ts';
import { dbEnabled, getSetting, queueSetting, setSetting } from './db.ts';

let SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const CLAIM_FILE = path.join('/tmp', 'vendtrack-admin-claim.json');

interface ClaimRecord {
  email: string;
  name: string;
  role: EmployeeRole;
  salt: string;
  hash: string;
  usernameCustom?: boolean;
  recoverySalt?: string;
  recoveryHash?: string;
  pwChangedAt?: number;
}

let memoryClaim: ClaimRecord | null = null;

/** Loads the admin login and a stable session secret from MySQL (no-op without a database). */
export async function hydrateAuth(): Promise<void> {
  if (!dbEnabled()) return;
  const raw = await getSetting('admin_claim');
  if (raw) {
    try {
      memoryClaim = JSON.parse(raw) as ClaimRecord;
    } catch {
      /* ignore corrupt record */
    }
  }
  if (!process.env.SESSION_SECRET) {
    let secret = await getSetting('session_secret');
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex');
      await setSetting('session_secret', secret);
    }
    SESSION_SECRET = secret;
  }
}

function loadClaim(): ClaimRecord | null {
  if (memoryClaim) return memoryClaim;
  if (dbEnabled()) return null;
  try {
    if (fs.existsSync(CLAIM_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CLAIM_FILE, 'utf8')) as ClaimRecord;
      if (parsed && parsed.hash && parsed.salt) {
        memoryClaim = parsed;
        return parsed;
      }
    }
  } catch {
    // Ignore read errors in read-only environments
  }
  return null;
}

function saveClaim(record: ClaimRecord): void {
  memoryClaim = record;
  if (dbEnabled()) {
    queueSetting('admin_claim', JSON.stringify(record));
    return;
  }
  try {
    fs.writeFileSync(CLAIM_FILE, JSON.stringify(record), 'utf8');
  } catch {
    // Ephemeral in-memory fallback is fine on read-only FS
  }
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqualHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function safeEqualText(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function envUsername(): string | null {
  const v = process.env.ADMIN_USERNAME?.trim().toLowerCase();
  return v ? v : null;
}

export function getAuthMode(): 'env' | 'claimed' | 'unclaimed' {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return 'env';
  }
  if (loadClaim() !== null) {
    return 'claimed';
  }
  return 'unclaimed';
}

export function signSessionToken(operator: AuthOperator, ttlHours = 8): string {
  const payload = {
    email: operator.email,
    name: operator.name,
    role: operator.role,
    employee_id: operator.employee_id,
    iat: Date.now(),
    exp: Date.now() + ttlHours * 3600 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AuthOperator | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!safeEqualText(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      email: string;
      name: string;
      role: EmployeeRole;
      employee_id?: number;
      iat?: number;
      exp: number;
    };
    if (!payload.exp || Date.now() > payload.exp) return null;
    // Sessions issued before the last password change are no longer valid
    const claim = loadClaim();
    if (payload.role !== 'Technician' && claim?.pwChangedAt && (payload.iat ?? 0) < claim.pwChangedAt) return null;
    return { email: payload.email, name: payload.name, role: payload.role, employee_id: payload.employee_id };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return undefined;
  if (!authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice(7).trim();
}

export function getAuthStatus(req: Request): AuthStatusResponse {
  const mode = getAuthMode();
  const token = extractBearerToken(req);
  const operator = verifySessionToken(token);
  return {
    mode,
    configured: mode !== 'unclaimed',
    authenticated: operator !== null,
    operator,
    usernameCustom: mode === 'env' ? envUsername() !== null : mode === 'claimed' ? Boolean(loadClaim()?.usernameCustom) : false,
  };
}

export function claimFirstRunOperator(
  emailInput: string,
  password: string
): { ok: true; token: string; operator: AuthOperator; recoveryCode: string } | { ok: false; error: string; status: number } {
  const mode = getAuthMode();
  if (mode !== 'unclaimed') {
    return { ok: false, error: 'Operator credentials are already configured.', status: 409 };
  }
  const email = (emailInput || 'admin@vendtrack.io').trim().toLowerCase();
  if (!password || password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.', status: 400 };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(password, salt);
  const operator: AuthOperator = {
    email,
    name: 'Fleet Administrator',
    role: 'Administrator',
  };
  const recoveryCode = generateRecoveryCode();
  const recoverySalt = crypto.randomBytes(16).toString('hex');
  saveClaim({
    email: operator.email,
    name: operator.name,
    role: operator.role,
    salt,
    hash,
    recoverySalt,
    recoveryHash: hashPassword(normalizeRecoveryCode(recoveryCode), recoverySalt),
    pwChangedAt: 0,
  });
  return {
    ok: true,
    token: signSessionToken(operator, 8),
    operator,
    recoveryCode,
  };
}

export function verifyOperatorLogin(
  identifierInput: string,
  password: string,
  remember8h: boolean
): { ok: true; token: string; operator: AuthOperator } | { ok: false; error: string; status: number } {
  const identifier = (identifierInput || '').trim().toLowerCase();
  if (!identifier || !password) {
    return { ok: false, error: 'Work email/username and password are required.', status: 400 };
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const ttl = remember8h ? 8 : 2;

  if (envPasscode && envPasscode.length > 0) {
    const customName = envUsername();
    const validIdentifier = customName
      ? identifier === customName
      : identifier === 'admin@vendtrack.io' || identifier === 'admin';
    if (!validIdentifier || !safeEqualText(password, envPasscode)) {
      return { ok: false, error: 'Invalid operator email/username or password.', status: 401 };
    }
    const operator: AuthOperator = {
      email: customName ?? 'admin@vendtrack.io',
      name: 'Fleet Administrator',
      role: 'Administrator',
    };
    return { ok: true, token: signSessionToken(operator, ttl), operator };
  }

  const claimed = loadClaim();
  if (!claimed) {
    return {
      ok: false,
      error: 'No operator password configured yet. Complete first-run setup first.',
      status: 409,
    };
  }

  const validIdentifier = matchesIdentifier(claimed, identifier);
  const candidateHash = hashPassword(password, claimed.salt);
  if (!validIdentifier || !safeEqualHex(candidateHash, claimed.hash)) {
    return { ok: false, error: 'Invalid operator email/username or password.', status: 401 };
  }

  const operator: AuthOperator = {
    email: claimed.email,
    name: claimed.name,
    role: claimed.role,
  };
  return { ok: true, token: signSessionToken(operator, ttl), operator };
}


// ---------------------------------------------------------------------------
// Recovery code, change password, forgot password
// ---------------------------------------------------------------------------
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < 16; i++) raw += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
  return raw.match(/.{4}/g)!.join('-');
}

function normalizeRecoveryCode(code: string): string {
  return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const attempts = new Map<string, { count: number; resetAt: number }>();
function tooManyAttempts(key: string, max = 5, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now > rec.resetAt) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  rec.count += 1;
  return rec.count > max;
}

const ENV_MANAGED_MSG =
  'This account password is managed by the ADMIN_PASSCODE environment variable. Change it in Vercel (Settings → Environment Variables) and redeploy.';

type Fail = { ok: false; error: string; status: number };

export function changeOperatorPassword(
  operator: AuthOperator,
  currentPassword: string,
  newPassword: string
): { ok: true; token: string; recoveryCode?: string } | Fail {
  if (getAuthMode() === 'env') return { ok: false, error: ENV_MANAGED_MSG, status: 409 };
  const claim = loadClaim();
  if (!claim) return { ok: false, error: 'No operator password configured yet.', status: 409 };
  if (tooManyAttempts(`change:${claim.email}`)) {
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
  }
  if (!currentPassword || !safeEqualHex(hashPassword(currentPassword, claim.salt), claim.hash)) {
    return { ok: false, error: 'Current password is incorrect.', status: 401 };
  }
  if (!newPassword || newPassword.length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters long.', status: 400 };
  }
  if (newPassword === currentPassword) {
    return { ok: false, error: 'New password must be different from the current one.', status: 400 };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  let recoveryCode: string | undefined;
  const next: ClaimRecord = { ...claim, salt, hash: hashPassword(newPassword, salt), pwChangedAt: Date.now() };
  if (!claim.recoveryHash || !claim.recoverySalt) {
    // Older accounts have no recovery code yet: issue one now
    recoveryCode = generateRecoveryCode();
    next.recoverySalt = crypto.randomBytes(16).toString('hex');
    next.recoveryHash = hashPassword(normalizeRecoveryCode(recoveryCode), next.recoverySalt);
  }
  saveClaim(next);
  attempts.delete(`change:${claim.email}`);
  const op: AuthOperator = { email: claim.email, name: claim.name, role: claim.role };
  return { ok: true, token: signSessionToken(op, 8), recoveryCode };
}


function matchesIdentifier(claim: ClaimRecord, identifier: string): boolean {
  if (identifier === claim.email.toLowerCase()) return true;
  // The default aliases stop working once the operator picks their own username
  if (claim.usernameCustom) return false;
  return identifier === 'admin' || identifier === 'admin@vendtrack.io';
}

export function changeOperatorUsername(
  operator: AuthOperator,
  currentPassword: string,
  newUsernameInput: string
): { ok: true; token: string; operator: AuthOperator } | Fail {
  if (getAuthMode() === 'env') {
    return {
      ok: false,
      error:
        'The username is set by the ADMIN_USERNAME environment variable. Change it in Vercel (Settings → Environment Variables) and redeploy.',
      status: 409,
    };
  }
  const claim = loadClaim();
  if (!claim) return { ok: false, error: 'No operator account configured yet.', status: 409 };
  if (tooManyAttempts(`username:${claim.email}`)) {
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
  }
  if (!currentPassword || !safeEqualHex(hashPassword(currentPassword, claim.salt), claim.hash)) {
    return { ok: false, error: 'Current password is incorrect.', status: 401 };
  }
  const newUsername = (newUsernameInput || '').trim().toLowerCase();
  if (newUsername.length < 3 || newUsername.length > 40) {
    return { ok: false, error: 'Username must be 3 to 40 characters.', status: 400 };
  }
  if (!/^[a-z0-9._@-]+$/.test(newUsername)) {
    return { ok: false, error: 'Username may only use letters, numbers and . _ @ -', status: 400 };
  }
  if (newUsername === claim.email.toLowerCase()) {
    return { ok: false, error: 'That is already your username.', status: 400 };
  }
  saveClaim({ ...claim, email: newUsername, usernameCustom: true });
  attempts.delete(`username:${claim.email}`);
  const op: AuthOperator = { email: newUsername, name: claim.name, role: claim.role };
  return { ok: true, token: signSessionToken(op, 8), operator: op };
}

export function resetPasswordWithRecovery(
  identifierInput: string,
  recoveryCodeInput: string,
  newPassword: string
): { ok: true; recoveryCode: string } | Fail {
  if (getAuthMode() === 'env') return { ok: false, error: ENV_MANAGED_MSG, status: 409 };
  const claim = loadClaim();
  if (!claim) {
    return { ok: false, error: 'No operator password configured yet. Complete first-run setup first.', status: 409 };
  }
  if (tooManyAttempts('forgot')) {
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
  }
  const identifier = (identifierInput || '').trim().toLowerCase();
  const validIdentifier = matchesIdentifier(claim, identifier);
  if (!claim.recoveryHash || !claim.recoverySalt) {
    return {
      ok: false,
      error: 'No recovery code was saved for this account. Sign in and change the password instead, or reset it in your deployment settings.',
      status: 409,
    };
  }
  const candidate = hashPassword(normalizeRecoveryCode(recoveryCodeInput), claim.recoverySalt);
  if (!validIdentifier || !safeEqualHex(candidate, claim.recoveryHash)) {
    return { ok: false, error: 'Email or recovery code is incorrect.', status: 401 };
  }
  if (!newPassword || newPassword.length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters long.', status: 400 };
  }
  // Recovery codes are single-use: rotate after a successful reset
  const recoveryCode = generateRecoveryCode();
  const salt = crypto.randomBytes(16).toString('hex');
  const recoverySalt = crypto.randomBytes(16).toString('hex');
  saveClaim({
    ...claim,
    salt,
    hash: hashPassword(newPassword, salt),
    recoverySalt,
    recoveryHash: hashPassword(normalizeRecoveryCode(recoveryCode), recoverySalt),
    pwChangedAt: Date.now(),
  });
  attempts.delete('forgot');
  return { ok: true, recoveryCode };
}

/** Usernames technicians may not take (they belong to the admin operator). */
export function reservedAdminNames(): string[] {
  return ['admin', 'admin@vendtrack.io', envUsername(), loadClaim()?.email.toLowerCase()].filter(
    (v): v is string => Boolean(v)
  );
}

export interface AuthenticatedRequest extends Request {
  operator?: AuthOperator;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const operator = verifySessionToken(token);
  if (!operator) {
    res.status(401).json({ error: 'Authentication required. Please sign in to VendTrack.' });
    return;
  }
  req.operator = operator;
  next();
}
