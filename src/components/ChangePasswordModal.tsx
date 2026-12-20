import React, { useState } from 'react';
import { Copy, KeyRound, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';

interface Props {
  token: string;
  envManaged: boolean;
  onClose: () => void;
  onTokenRefreshed: (token: string) => void;
}

export function ChangePasswordModal({ token, envManaged, onClose, onTokenRefreshed }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 8) return setError('New password must be at least 8 characters.');
    if (next !== confirm) return setError('New passwords do not match.');
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; recoveryCode: string | null }>('/api/auth/change-password', {
        method: 'POST',
        token,
        body: { current_password: current, new_password: next },
      });
      onTokenRefreshed(res.token);
      setNewCode(res.recoveryCode);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setBusy(false);
    }
  }

  const field =
    'w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#0F766E]" /> Change password
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {envManaged ? (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed">
            This deployment's password is set by the ADMIN_PASSCODE environment variable. Change it in Vercel
            (Settings, Environment Variables) and redeploy.
          </p>
        ) : done ? (
          <div className="space-y-3">
            <p className="text-sm text-[#072E28] bg-[#ECFDF9] border border-[#99F6E4] rounded-lg p-3">
              Password changed. Other sessions were signed out.
            </p>
            {newCode && (
              <div>
                <p className="text-xs text-slate-600 mb-1.5">
                  This account had no recovery code yet. Save this one; it is shown once.
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-center font-mono text-sm font-semibold tracking-widest select-all">
                    {newCode}
                  </code>
                  <button type="button" onClick={() => navigator.clipboard.writeText(newCode)} aria-label="Copy recovery code" className="h-9 w-9 rounded-lg border border-slate-200 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 cursor-pointer">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
            <button type="button" onClick={onClose} className="w-full h-10 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-sm font-semibold cursor-pointer">
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            {error && <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">{error}</div>}
            <input type={show ? 'text' : 'password'} required value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" autoComplete="current-password" className={field} />
            <input type={show ? 'text' : 'password'} required value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password (8+ characters)" autoComplete="new-password" className={field} />
            <input type={show ? 'text' : 'password'} required value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm new password" autoComplete="new-password" className={field} />
            <button type="button" onClick={() => setShow((v) => !v)} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">
              {show ? 'Hide passwords' : 'Show passwords'}
            </button>
            <button type="submit" disabled={busy} className="w-full h-10 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer">
              {busy ? 'Saving...' : 'Update password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
