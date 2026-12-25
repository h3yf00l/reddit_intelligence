'use client';

import { FormEvent, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

type Metric = { count: number; min: number | null; median: number | null; p10: number | null; p25: number | null; max: number | null };
type Author = { username: string; account_age_days: number | null; post_karma: number | null; comment_karma: number | null; combined_karma: number | null; synthetic?: boolean };
type Report = { id?: string; subreddit: string; post_count: number; statistics: { unique_authors: number; duplicate_author_records_removed: number; account_age_days: Metric; post_karma: Metric; comment_karma: Metric; combined_karma: Metric; interpretation: string }; authors: Author[]; data_mode?: string };
type HistoryItem = { id: string; status: string; provider_mode?: string; requested_post_limit: number; posts_collected: number; unique_authors: number; created_at: string; subreddits?: { name: string } | null };
type ProviderStatus = { live_enabled: boolean; approval_recorded: boolean; runtime_enabled: boolean; credentials_configured: boolean; provider_mode: string; reason: string };
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authMessage, setAuthMessage] = useState('');
  const [resendingConfirmation, setResendingConfirmation] = useState(false);
  const [sub, setSub] = useState('AskReddit');
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<Report | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => { if (session) void loadHistory(session); else setHistory([]); }, [session]);

  useEffect(() => {
    fetch(`${API}/api/provider-status`).then(r => r.json()).then(setProviderStatus).catch(() => setProviderStatus(null));
  }, []);

  async function authSubmit(e: FormEvent) {
    e.preventDefault(); setAuthMessage('');
    if (!supabase) return setAuthMessage('Add the frontend Supabase environment variables and restart Next.js.');
    const action = authMode === 'signin'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
    if (action.error) setAuthMessage(action.error.message);
    else if (authMode === 'signup' && !action.data.session) setAuthMessage('Account created. Confirm your email before signing in. Check your inbox and spam folder.');
    else setAuthMessage('Signed in successfully.');
  }

  async function resendConfirmation() {
    if (!supabase || !email.trim()) {
      setAuthMessage('Enter your email address first.');
      return;
    }
    setResendingConfirmation(true);
    setAuthMessage('');
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin },
      });
      setAuthMessage(error
        ? error.message
        : 'Confirmation email requested. Check your inbox and spam folder. The link will return to this site.');
    } catch (e) {
      setAuthMessage(e instanceof Error ? e.message : 'Could not resend the confirmation email.');
    } finally {
      setResendingConfirmation(false);
    }
  }

  async function apiFetch(path: string, init: RequestInit = {}, activeSession = session) {
    const token = activeSession?.access_token;
    if (!token) throw new Error('Sign in to save and view scan history.');
    const response = await fetch(`${API}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || `API error ${response.status}`); }
    return response;
  }

  async function loadHistory(activeSession = session) {
    if (!activeSession) return;
    try { const response = await apiFetch('/api/scans?limit=30', {}, activeSession); const body = await response.json(); setHistory(body.items || []); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load history.'); }
  }

  async function preview() {
    setBusy(true); setError(''); setResult(null);
    try {
      const response = await fetch(`${API}/api/scans/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subreddit: sub, post_limit: limit }) });
      if (!response.ok) throw new Error((await response.json()).detail || 'Preview failed');
      setResult(await response.json());
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }

  async function saveScan() {
    if (!session) return;
    setSaving(true); setError('');
    try {
      const response = await apiFetch('/api/scans', { method: 'POST', body: JSON.stringify({ subreddit: sub, post_limit: limit }) });
      const report = await response.json(); setResult(report); await loadHistory();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save scan.'); }
    finally { setSaving(false); }
  }

  async function openHistory(id: string) {
    setError('');
    try { const response = await apiFetch(`/api/scans/${id}`); const data = await response.json(); setResult({ id: data.id, subreddit: data.subreddits?.name || 'unknown', post_count: data.posts_collected, statistics: data.statistics, authors: data.author_snapshots || [], data_mode: data.provider_mode }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not open scan.'); }
  }

  async function exportCsv(id: string) {
    try {
      const response = await apiFetch(`/api/scans/${id}/export.csv`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `reddit-scan-${id.slice(0, 8)}.csv`; link.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed.'); }
  }

  const fmt = (v: number | null | undefined) => v == null ? '—' : Number(v).toLocaleString();
  if (!authReady) return <main className="mx-auto max-w-7xl p-8 text-slate-300">Loading workspace…</main>;

  return <main className="mx-auto max-w-7xl p-6 md:p-10">
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-[.25em] text-violet-300">Research workspace</p><h1 className="mt-2 text-3xl font-bold">Reddit Intelligence</h1><p className="mt-2 text-sm text-slate-400">Subreddit analytics · author insights · eligibility estimates</p></div>
      <div className="flex items-center gap-3">{session ? <><span className="text-sm text-slate-400">{session.user.email}</span><button onClick={() => supabase?.auth.signOut()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Sign out</button></> : <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs text-amber-200">DEMO MODE</span>}</div>
    </header>

    {!session && <section className="mb-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Sign in to save scans</h2><p className="mt-1 text-sm text-slate-400">You can preview synthetic demo scans without signing in.</p></div><div className="flex gap-2"><button onClick={() => setAuthMode('signin')} className={`rounded-lg px-3 py-2 text-sm ${authMode === 'signin' ? 'bg-violet-500' : 'bg-slate-800'}`}>Sign in</button><button onClick={() => setAuthMode('signup')} className={`rounded-lg px-3 py-2 text-sm ${authMode === 'signup' ? 'bg-violet-500' : 'bg-slate-800'}`}>Create account</button></div></div>
      <form onSubmit={authSubmit} className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto]"><input type="email" required placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-3"/><input type="password" required minLength={6} placeholder="Password (6+ characters)" value={password} onChange={e => setPassword(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-3"/><button className="rounded-lg bg-violet-500 px-5 py-3 font-semibold">{authMode === 'signin' ? 'Sign in' : 'Create account'}</button></form>
      {authMessage && <p className="mt-3 text-sm text-slate-300">{authMessage}</p>}
      <button type="button" onClick={resendConfirmation} disabled={resendingConfirmation || !email.trim()} className="mt-3 rounded-lg border border-slate-700 px-3 py-2 text-sm text-violet-200 disabled:opacity-40">{resendingConfirmation ? 'Sending…' : 'Resend confirmation email'}</button>
      {!supabase && <p className="mt-2 text-xs text-amber-200">Supabase frontend keys are not configured yet. Follow the setup guide.</p>}
    </section>}

    <section className="grid gap-5 lg:grid-cols-[1.2fr_.8fr]">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6"><h2 className="text-lg font-semibold">New scan</h2><p className="mt-1 text-sm text-slate-400">Preview uses synthetic profiles. Saved scans use the approved provider when enabled; otherwise they remain demo scans.</p><div className="mt-6 grid gap-4 sm:grid-cols-[1fr_130px_auto]"><label className="text-sm text-slate-300">Subreddit<input value={sub} onChange={e => setSub(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-white"/></label><label className="text-sm text-slate-300">Posts<select value={limit} onChange={e => setLimit(Number(e.target.value))} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-white">{[100,200,500,1000].map(n => <option key={n}>{n}</option>)}</select></label><button onClick={preview} disabled={busy || !sub.trim()} className="self-end rounded-lg bg-violet-500 px-5 py-3 font-semibold hover:bg-violet-400 disabled:opacity-50">{busy ? 'Analysing…' : 'Preview scan'}</button></div>
      {session && <button onClick={saveScan} disabled={saving || !sub.trim()} className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-200 disabled:opacity-50">{saving ? 'Scanning posts and analysing unique authors…' : 'Run and save scan'}</button>}
      {providerStatus && <div className={`mt-4 rounded-lg border p-3 text-xs ${providerStatus.live_enabled ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200'}`}><strong>{providerStatus.live_enabled ? 'LIVE REDDIT API ENABLED' : 'LIVE REDDIT API DISABLED'}</strong><p className="mt-1">{providerStatus.reason} {providerStatus.live_enabled ? 'Saved scans will use Reddit data.' : 'Saved scans currently use synthetic demo data.'}</p></div>}{error && <p className="mt-4 text-sm text-rose-300">{error}</p>}</div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6"><h2 className="font-semibold">Platform modules</h2><div className="mt-4 grid grid-cols-2 gap-3 text-sm">{['Eligibility analysis','Unique authors','Community activity','Subreddit comparison','Scan history','CSV exports'].map(x => <div key={x} className="rounded-lg bg-slate-800/70 p-3 text-slate-300">{x}</div>)}</div><p className="mt-4 text-xs text-slate-500">Phase 2 adds account sign-in, private scan history and CSV export.</p></div>
    </section>

    {session && <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-6"><div className="flex items-center justify-between"><div><h2 className="font-semibold">Saved scan history</h2><p className="mt-1 text-xs text-slate-500">Only your account's scans are shown.</p></div><button onClick={() => loadHistory()} className="text-sm text-violet-300">Refresh</button></div>{history.length ? <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-xs text-slate-400"><tr>{['Subreddit','Posts','Unique authors','Provider','Date','Actions'].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{history.map(item => <tr key={item.id} className="border-t border-slate-800"><td className="p-3 font-medium">r/{item.subreddits?.name || 'unknown'}</td><td className="p-3">{item.posts_collected}</td><td className="p-3">{item.unique_authors}</td><td className="p-3 text-xs">{item.provider_mode === 'reddit_live' ? 'Live' : 'Demo'}</td><td className="p-3 text-slate-400">{new Date(item.created_at).toLocaleDateString()}</td><td className="p-3"><button onClick={() => openHistory(item.id)} className="mr-3 text-violet-300">Open</button><button onClick={() => exportCsv(item.id)} className="text-emerald-300">CSV</button></td></tr>)}</tbody></table></div> : <p className="mt-4 text-sm text-slate-500">No saved scans yet. Run your first saved scan above.</p>}</section>}

    {result && <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-6"><p className="text-xs uppercase tracking-widest text-violet-300">{result.id ? 'Saved report' : 'Preview report'}</p><h2 className="mt-1 text-2xl font-bold">r/{result.subreddit}</h2><p className="mt-1 text-sm text-slate-400">{result.post_count} {result.data_mode === 'reddit_live' ? 'live' : 'demo'} posts · {result.statistics.unique_authors} unique authors · {result.statistics.duplicate_author_records_removed} duplicate author records removed</p><div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['Youngest observed account',fmt(result.statistics.account_age_days?.min) + ' days'],['Lowest combined karma',fmt(result.statistics.combined_karma?.min)],['Median account age',fmt(result.statistics.account_age_days?.median) + ' days'],['Median combined karma',fmt(result.statistics.combined_karma?.median)]].map(([k,v]) => <div key={k} className="rounded-xl border border-slate-800 bg-slate-950 p-4"><p className="text-xs text-slate-400">{k}</p><p className="mt-2 text-2xl font-semibold">{v}</p></div>)}</div><div className="mt-6 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-400"><tr>{['Author','Age (days)','Post karma','Comment karma','Combined'].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{result.authors.slice(0,50).map(a => <tr key={a.username} className="border-t border-slate-800">{[a.username,a.account_age_days,a.post_karma,a.comment_karma,a.combined_karma].map((v,i) => <td key={i} className="p-3">{typeof v === 'number' ? fmt(v) : (v ?? '—')}</td>)}</tr>)}</tbody></table></div><p className="mt-4 text-xs text-amber-200">{result.statistics.interpretation}</p>{result.data_mode === 'reddit_live' && <p className="mt-2 text-xs text-emerald-200">Live Reddit API data · profile values reflect the time of this scan.</p>}</section>}
    <footer className="mt-10 border-t border-slate-800 pt-5 text-xs text-slate-500">Live Reddit integration remains disabled until approval and the backend operator's explicit enablement. Synthetic demo profiles are not real Reddit accounts.</footer>
  </main>;
}
