import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, LogOut, RefreshCw, Wrench } from 'lucide-react';
import type { AuthOperator, MaintenanceStatus } from '../types/vendtrack.ts';
import { apiRequest, formatPhp } from '../lib/api.ts';

interface TechTicket {
  maintenance_id: number;
  machine_id: number;
  issue_description: string;
  reported_date: string;
  resolved_date: string | null;
  maintenance_status: MaintenanceStatus;
  repair_cost: number | null;
  machine_serial: string;
  machine_model: string;
  site_name: string;
  address: string;
}

const STATUSES: MaintenanceStatus[] = ['Open', 'In Progress', 'Resolved'];
const FILTERS = ['Active', 'All', 'Resolved'] as const;

export function TechnicianView() {
  const [token, setToken] = useState<string | null>(null);
  const [operator, setOperator] = useState<AuthOperator | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tickets, setTickets] = useState<TechTicket[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('Active');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [costs, setCosts] = useState<Record<number, string>>({});

  const load = useCallback(async (t: string) => {
    try {
      const res = await apiRequest<{ operator: AuthOperator; tickets: TechTicket[] }>('/api/tech/tickets', { token: t });
      setTickets(res.tickets);
      setCosts(Object.fromEntries(res.tickets.map((x) => [x.maintenance_id, x.repair_cost?.toString() ?? ''])));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load tickets.';
      setFeedback({ type: 'error', text: msg });
      if (/required|access/i.test(msg)) signOut();
    }
  }, []);

  useEffect(() => {
    if (token) load(token);
  }, [token, load]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; operator: AuthOperator }>('/api/tech/login', {
        method: 'POST',
        body: { username, password },
      });
      setToken(res.token);
      setOperator(res.operator);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    setToken(null);
    setOperator(null);
    setTickets([]);
    setFeedback(null);
  }

  async function update(t: TechTicket, status: MaintenanceStatus) {
    if (!token) return;
    setFeedback(null);
    const raw = costs[t.maintenance_id] ?? '';
    try {
      await apiRequest(`/api/tech/tickets/${t.maintenance_id}`, {
        method: 'PATCH',
        token,
        body: { maintenance_status: status, repair_cost: raw.trim() === '' ? null : Number(raw) },
      });
      setFeedback({ type: 'success', text: `Ticket #${t.maintenance_id} saved as ${status}.` });
      await load(token);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to update ticket.' });
    }
  }

  const shown = useMemo(
    () =>
      tickets.filter((t) =>
        filter === 'All' ? true : filter === 'Resolved' ? t.maintenance_status === 'Resolved' : t.maintenance_status !== 'Resolved'
      ),
    [tickets, filter]
  );
  const openCount = tickets.filter((t) => t.maintenance_status !== 'Resolved').length;

  const input =
    'w-full h-11 px-3.5 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]';

  if (!token || !operator) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] flex items-center justify-center p-6">
        <div className="w-full max-w-[400px] bg-white rounded-2xl border border-slate-200/90 shadow-sm p-7">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 rounded-xl bg-[#0F4D42] flex items-center justify-center text-[#2DD4BF]">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <div className="text-lg font-bold text-slate-900 leading-tight">VendTrack Technician</div>
              <div className="text-xs text-slate-500">Repair tickets assigned to you</div>
            </div>
          </div>
          {loginError && (
            <div role="alert" className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700">
              {loginError}
            </div>
          )}
          <form onSubmit={login} className="space-y-3.5">
            <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Technician username" autoComplete="username" aria-label="Technician username" className={input} />
            <div className="relative">
              <input type={show ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password" className={`${input} pr-20`} />
              <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer">
                {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{show ? 'Hide' : 'Show'}</span>
              </button>
            </div>
            <button type="submit" disabled={busy} className="w-full h-11 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer">
              {busy ? 'Verifying...' : 'Sign in'}
            </button>
          </form>
          <p className="mt-4 text-[11px] text-slate-500 leading-relaxed">
            Forgot your login? Ask your administrator to reset it in Team &amp; Sites.
          </p>
          <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
            <a href="/" className="text-[#0F766E] font-medium hover:underline">Staff sign-in</a>
            <a href="/shop" className="text-slate-500 hover:text-slate-800">Customer shop</a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F7F6]">
      <header className="dot-matrix-bg text-white px-5 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-base font-bold truncate">{operator.name}</div>
            <div className="text-xs text-[#99F6E4]/80">Technician · {openCount} open ticket{openCount === 1 ? '' : 's'}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => token && load(token)} aria-label="Refresh" className="h-9 w-9 rounded-lg border border-white/20 hover:bg-white/10 inline-flex items-center justify-center cursor-pointer">
              <RefreshCw className="w-4 h-4" />
            </button>
            <button type="button" onClick={signOut} className="h-9 px-3 rounded-lg border border-white/20 hover:bg-white/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer">
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-5 space-y-4">
        {feedback && (
          <div role="alert" className={`rounded-xl border px-4 py-3 text-xs font-medium ${feedback.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-[#ECFDF9] border-[#99F6E4] text-[#072E28]'}`}>
            {feedback.text}
          </div>
        )}

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {FILTERS.map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${filter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              {f}
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            No tickets here. Nice work.
          </div>
        ) : (
          shown.map((t) => (
            <article key={t.maintenance_id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-slate-400">Ticket #{t.maintenance_id}</div>
                  <div className="text-sm font-semibold text-slate-900">
                    {t.machine_serial} <span className="text-slate-400 font-normal">· {t.machine_model}</span>
                  </div>
                  <div className="text-xs text-slate-500">{t.site_name}{t.address ? `, ${t.address}` : ''}</div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${t.maintenance_status === 'Resolved' ? 'bg-emerald-50 text-emerald-700' : t.maintenance_status === 'In Progress' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'}`}>
                  {t.maintenance_status}
                </span>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{t.issue_description}</p>
              <div className="text-[11px] font-mono text-slate-400">
                Reported {t.reported_date}{t.resolved_date ? ` · Resolved ${t.resolved_date}` : ''}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <label className="text-xs text-slate-600 inline-flex items-center gap-2">
                  Repair cost (PHP)
                  <input type="number" min={0} step="0.01" value={costs[t.maintenance_id] ?? ''} onChange={(e) => setCosts((c) => ({ ...c, [t.maintenance_id]: e.target.value }))} className="w-28 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono tabular-nums" />
                </label>
                <div className="flex gap-1.5 ml-auto">
                  {STATUSES.map((s) => (
                    <button key={s} type="button" disabled={s === t.maintenance_status && (costs[t.maintenance_id] ?? '') === (t.repair_cost?.toString() ?? '')} onClick={() => update(t, s)} className={`h-9 px-3 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${s === t.maintenance_status ? 'border-[#0F766E] bg-[#ECFDF9] text-[#072E28]' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                      {s === t.maintenance_status ? `Save (${s})` : `Mark ${s}`}
                    </button>
                  ))}
                </div>
              </div>
              {t.repair_cost !== null && (
                <div className="text-[11px] text-slate-400">Recorded cost: {formatPhp(t.repair_cost)}</div>
              )}
            </article>
          ))
        )}
      </main>
    </div>
  );
}
