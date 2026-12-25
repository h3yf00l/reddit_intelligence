'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

type Metric = { count: number; min: number | null; median: number | null; p10: number | null; p25: number | null; max: number | null };
type Author = { username: string; account_age_days: number | null; post_karma: number | null; comment_karma: number | null; combined_karma: number | null; synthetic?: boolean };
type Report = { id?: string; subreddit: string; post_count: number; statistics: { unique_authors: number; duplicate_author_records_removed: number; profiles_unavailable?: number; account_age_days: Metric; post_karma: Metric; comment_karma: Metric; combined_karma: Metric; interpretation: string }; authors: Author[]; data_mode?: string };
type HistoryItem = { id: string; status: string; provider_mode?: string; requested_post_limit: number; posts_collected: number; unique_authors: number; created_at: string; subreddits?: { name: string } | null };
type ProviderStatus = { live_enabled: boolean; approval_recorded: boolean; runtime_enabled: boolean; credentials_configured: boolean; provider_mode: string; reason: string };
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

const formatNumber = (value: number | null | undefined) => value == null ? '—' : Number(value).toLocaleString();
const formatDate = (value: string) => new Date(value).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const initials = (value?: string | null) => (value || 'RI').slice(0, 2).toUpperCase();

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
  const [historyFilter, setHistoryFilter] = useState('');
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
    fetch(API + '/api/provider-status').then(r => r.json()).then(setProviderStatus).catch(() => setProviderStatus(null));
  }, []);

  async function authSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthMessage('');
    if (!supabase) return setAuthMessage('The authentication service is not configured. Please contact the workspace administrator.');
    try {
      const action = authMode === 'signin'
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: { emailRedirectTo: window.location.origin },
          });
      if (action.error) setAuthMessage(action.error.message);
      else if (authMode === 'signup' && !action.data.session) setAuthMessage('Account created. Confirm your email before signing in. Check your inbox and spam folder.');
      else setAuthMessage('Signed in successfully.');
    } catch (e) {
      setAuthMessage(e instanceof Error ? e.message : 'Authentication failed. Please try again.');
    }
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
    const response = await fetch(API + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(init.headers || {}) },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.detail || 'API error ' + response.status);
    }
    return response;
  }

  async function loadHistory(activeSession = session) {
    if (!activeSession) return;
    try {
      const response = await apiFetch('/api/scans?limit=30', {}, activeSession);
      const body = await response.json();
      setHistory(body.items || []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load history.');
    }
  }

  async function preview() {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch(API + '/api/scans/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subreddit: sub, post_limit: limit }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || 'Preview failed');
      }
      setResult(await response.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  async function saveScan() {
    if (!session) return;
    setSaving(true);
    setError('');
    try {
      const response = await apiFetch('/api/scans', {
        method: 'POST',
        body: JSON.stringify({ subreddit: sub, post_limit: limit }),
      });
      const report = await response.json();
      setResult(report);
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save scan.');
    } finally {
      setSaving(false);
    }
  }

  async function openHistory(id: string) {
    setError('');
    try {
      const response = await apiFetch('/api/scans/' + id);
      const data = await response.json();
      setResult({
        id: data.id,
        subreddit: data.subreddits?.name || 'unknown',
        post_count: data.posts_collected,
        statistics: data.statistics,
        authors: data.author_snapshots || [],
        data_mode: data.provider_mode,
      });
      document.getElementById('report')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open scan.');
    }
  }

  async function exportCsv(id: string) {
    try {
      const response = await apiFetch('/api/scans/' + id + '/export.csv');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'reddit-scan-' + id.slice(0, 8) + '.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    }
  }

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return history;
    return history.filter(item => (item.subreddits?.name || '').toLowerCase().includes(q) || item.status.toLowerCase().includes(q));
  }, [history, historyFilter]);

  const latestHistory = history[0];
  const metricCards = [
    { label: 'Saved scans', value: formatNumber(history.length), note: session ? 'Private to your account' : 'Sign in to save reports', icon: '▤', tone: 'violet' },
    { label: 'Posts analysed', value: formatNumber(result?.post_count ?? latestHistory?.posts_collected), note: result ? 'Current report' : 'Latest saved scan', icon: '⌁', tone: 'blue' },
    { label: 'Unique authors', value: formatNumber(result?.statistics.unique_authors ?? latestHistory?.unique_authors), note: 'De-duplicated authors', icon: '◎', tone: 'mint' },
    { label: 'Median account age', value: result ? formatNumber(result.statistics.account_age_days?.median) + ' days' : '—', note: 'Observed profile sample', icon: '◷', tone: 'amber' },
  ];

  if (!authReady) return <main className="loading-screen"><div className="loading-mark">RI</div><p>Preparing your research workspace…</p></main>;

  return (
    <main className="app-frame">
      <aside className="sidebar">
        <a className="brand-lockup" href="#overview">
          <span className="brand-mark">ri</span>
          <span><strong>Reddit Intelligence</strong><small>RESEARCH CONSOLE</small></span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <a className="active" href="#overview"><span>◫</span> Overview</a>
          <a href="#scanner"><span>⌕</span> New analysis</a>
          <a href="#history"><span>◷</span> Scan history</a>
          <a href="#report"><span>▥</span> Reports</a>
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-status">
          <span className="status-dot" />
          <div><strong>{providerStatus?.live_enabled ? 'Live provider enabled' : 'Demo environment'}</strong><small>{providerStatus?.live_enabled ? 'Reddit API connected' : 'Synthetic sample data'}</small></div>
        </div>
        <div className="sidebar-user">
          <span className="avatar">{initials(session?.user.email)}</span>
          <div className="user-copy"><strong>{session ? session.user.email : 'Guest workspace'}</strong><small>{session ? 'Personal account' : 'Preview access'}</small></div>
          {session && <button className="icon-button" title="Sign out" onClick={() => supabase?.auth.signOut()}>↗</button>}
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><b>/</b><strong>Overview</strong></div>
          <div className="topbar-actions">
            <span className={'top-status ' + (providerStatus?.live_enabled ? 'is-live' : 'is-demo')}><i />{providerStatus?.live_enabled ? 'LIVE DATA' : 'DEMO DATA'}</span>
            {session ? <span className="top-account"><span className="avatar small">{initials(session.user.email)}</span>{session.user.email}</span> : <a className="top-signin" href="#account">Sign in</a>}
          </div>
        </header>

        <div className="page-content" id="overview">
          <section className="welcome-row">
            <div>
              <div className="eyebrow">SUBREDDIT RESEARCH PLATFORM <span className="eyebrow-line" /></div>
              <h1>Research overview<span>.</span></h1>
              <p>Understand community activity, author profiles and observed account patterns.</p>
            </div>
            <a href="#scanner" className="primary-link"><span>＋</span> New analysis</a>
          </section>

          {!session && (
            <section className="auth-panel" id="account">
              <div className="auth-intro">
                <div className="auth-icon">↗</div>
                <div><span className="section-kicker">YOUR WORKSPACE</span><h2>Sign in to save your research</h2><p>Preview reports are available without an account. Sign in to keep private scan history and export results.</p></div>
              </div>
              <div className="auth-form-wrap">
                <div className="auth-tabs">
                  <button className={authMode === 'signin' ? 'selected' : ''} onClick={() => { setAuthMode('signin'); setAuthMessage(''); }}>Sign in</button>
                  <button className={authMode === 'signup' ? 'selected' : ''} onClick={() => { setAuthMode('signup'); setAuthMessage(''); }}>Create account</button>
                </div>
                <form onSubmit={authSubmit} className="auth-form">
                  <label>Email address<input type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} /></label>
                  <label>Password<input type="password" required minLength={6} autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} placeholder="At least 6 characters" value={password} onChange={e => setPassword(e.target.value)} /></label>
                  <button className="auth-submit" type="submit">{authMode === 'signin' ? 'Sign in to workspace' : 'Create your account'} <span>→</span></button>
                </form>
                {authMessage && <p className="auth-message" role="status">{authMessage}</p>}
                <button type="button" onClick={resendConfirmation} disabled={resendingConfirmation || !email.trim()} className="resend-link">{resendingConfirmation ? 'Sending confirmation…' : 'Resend confirmation email'}</button>
              </div>
            </section>
          )}

          <section className="metric-grid" aria-label="Workspace summary">
            {metricCards.map(card => (
              <article className="metric-card" key={card.label}>
                <div className={'metric-icon ' + card.tone}>{card.icon}</div>
                <div className="metric-label">{card.label}</div>
                <div className="metric-value">{card.value}</div>
                <div className="metric-note">{card.note}</div>
              </article>
            ))}
          </section>

          <section className="analysis-grid" id="scanner">
            <article className="panel scan-panel">
              <div className="panel-heading">
                <div><span className="section-kicker">ANALYSIS BUILDER</span><h2>Start a new scan</h2><p>Choose a subreddit and sample size to begin.</p></div>
                <span className="panel-symbol">⌕</span>
              </div>
              <div className="scan-fields">
                <label>SUBREDDIT<div className="input-with-prefix"><span>r/</span><input value={sub} onChange={e => setSub(e.target.value.replace(/^r\//i, ''))} placeholder="AskReddit" maxLength={21} /></div></label>
                <label>POST SAMPLE<select value={limit} onChange={e => setLimit(Number(e.target.value))}>{[100, 200, 500, 1000].map(n => <option key={n} value={n}>{n.toLocaleString()} posts</option>)}</select></label>
              </div>
              <div className="scan-actions">
                <button onClick={preview} disabled={busy || saving || !sub.trim()} className="button-secondary">{busy ? <><span className="spinner" /> Analysing sample…</> : 'Preview analysis'}</button>
                {session && <button onClick={saveScan} disabled={saving || busy || !sub.trim()} className="button-primary">{saving ? <><span className="spinner" /> Saving scan…</> : 'Run & save scan'} <span>→</span></button>}
              </div>
              {error && <div className="inline-error" role="alert">{error}</div>}
            </article>

            <article className="panel data-panel">
              <div className="panel-heading compact">
                <div><span className="section-kicker">DATA CONNECTION</span><h2>Provider status</h2></div>
                <span className={'connection-icon ' + (providerStatus?.live_enabled ? 'connected' : '')}>{providerStatus?.live_enabled ? '✓' : '◌'}</span>
              </div>
              <div className="provider-state">
                <span className={'provider-pill ' + (providerStatus?.live_enabled ? 'live' : 'demo')}><i />{providerStatus?.live_enabled ? 'Live API active' : 'Synthetic demo mode'}</span>
                <p>{providerStatus?.reason || 'Checking provider configuration…'}</p>
              </div>
              <div className="provider-foot"><span>Data source</span><strong>{providerStatus?.live_enabled ? 'Reddit API' : 'Generated sample profiles'}</strong></div>
              <div className="provider-foot"><span>Access approval</span><strong>{providerStatus?.approval_recorded ? 'Recorded' : 'Not recorded'}</strong></div>
              {!providerStatus?.live_enabled && <p className="provider-note">Live Reddit collection stays disabled until approval and explicit operator enablement.</p>}
            </article>
          </section>

          {result && (
            <section className="panel report-panel" id="report">
              <div className="report-topline">
                <div><span className="section-kicker">{result.id ? 'SAVED REPORT' : 'PREVIEW REPORT'}</span><h2>r/{result.subreddit}</h2><p>{formatNumber(result.post_count)} posts · {formatNumber(result.statistics.unique_authors)} unique authors · {result.statistics.duplicate_author_records_removed} duplicate records removed</p></div>
                <div className="report-actions"><span className={'provider-pill ' + (result.data_mode === 'reddit_live' ? 'live' : 'demo')}><i />{result.data_mode === 'reddit_live' ? 'Live data' : 'Synthetic data'}</span>{result.id && <button className="button-secondary compact-button" onClick={() => exportCsv(result.id!)}>↓ Export CSV</button>}</div>
              </div>
              <div className="report-kpis">
                <div><span>Median account age</span><strong>{formatNumber(result.statistics.account_age_days?.median)} <small>days</small></strong></div>
                <div><span>Median combined karma</span><strong>{formatNumber(result.statistics.combined_karma?.median)}</strong></div>
                <div><span>Profiles unavailable</span><strong>{formatNumber(result.statistics.profiles_unavailable ?? 0)}</strong></div>
              </div>
              <div className="distribution-grid">
                {[
                  ['Account age · days', result.statistics.account_age_days],
                  ['Post karma', result.statistics.post_karma],
                  ['Comment karma', result.statistics.comment_karma],
                  ['Combined karma', result.statistics.combined_karma],
                ].map(([label, raw]) => {
                  const metric = raw as Metric;
                  return <div className="distribution-card" key={label as string}>
                    <h3>{label as string}</h3>
                    <div className="distribution-values">
                      <span><small>Min</small><b>{formatNumber(metric?.min)}</b></span>
                      <span><small>P10</small><b>{formatNumber(metric?.p10)}</b></span>
                      <span><small>Median</small><b>{formatNumber(metric?.median)}</b></span>
                      <span><small>P25</small><b>{formatNumber(metric?.p25)}</b></span>
                      <span><small>Max</small><b>{formatNumber(metric?.max)}</b></span>
                    </div>
                  </div>;
                })}
              </div>
              <div className="table-heading"><div><h3>Author sample</h3><p>Showing up to 50 unique author records.</p></div><span>{formatNumber(result.authors.length)} profiles</span></div>
              {result.authors.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>AUTHOR</th><th>ACCOUNT AGE</th><th>POST KARMA</th><th>COMMENT KARMA</th><th>COMBINED KARMA</th><th>TYPE</th></tr></thead><tbody>
                {result.authors.slice(0, 50).map((author, index) => <tr key={author.username}>
                  <td><div className="author-cell"><span className="row-number">{String(index + 1).padStart(2, '0')}</span><a href={'https://www.reddit.com/user/' + encodeURIComponent(author.username) + '/'} target="_blank" rel="noreferrer">{author.username}</a></div></td>
                  <td>{formatNumber(author.account_age_days)} <span className="subtle-unit">days</span></td>
                  <td>{formatNumber(author.post_karma)}</td><td>{formatNumber(author.comment_karma)}</td><td className="emphasis-cell">{formatNumber(author.combined_karma)}</td>
                  <td><span className={'type-tag ' + (author.synthetic ? 'synthetic' : 'observed')}>{author.synthetic ? 'Synthetic' : 'Observed'}</span></td>
                </tr>)}
              </tbody></table></div> : <div className="empty-state">No author profiles were returned for this sample.</div>}
              <div className="interpretation"><span>ⓘ</span><p>{result.statistics.interpretation} These sample statistics describe observed records; they do not establish Reddit's hidden eligibility rules or guaranteed thresholds.</p></div>
            </section>
          )}

          <section className="panel history-panel" id="history">
            <div className="history-heading">
              <div><span className="section-kicker">YOUR RESEARCH</span><h2>Recent scans</h2><p>Your saved scan history is private to your account.</p></div>
              <div className="history-tools"><label className="history-search"><span>⌕</span><input value={historyFilter} onChange={e => setHistoryFilter(e.target.value)} placeholder="Filter subreddit…" /></label>{session && <button className="refresh-button" onClick={() => loadHistory()}>↻ Refresh</button>}</div>
            </div>
            {!session ? <div className="empty-state"><span className="empty-icon">▤</span><strong>Sign in to build your research history</strong><p>Preview a scan above, or sign in to save reports and return to them later.</p><a href="#account">Go to sign in →</a></div> : filteredHistory.length ? (
              <div className="table-scroll"><table className="data-table history-table"><thead><tr><th>SUBREDDIT</th><th>STATUS</th><th>POSTS</th><th>UNIQUE AUTHORS</th><th>DATA SOURCE</th><th>DATE</th><th>ACTIONS</th></tr></thead><tbody>
                {filteredHistory.map(item => <tr key={item.id}>
                  <td className="emphasis-cell">r/{item.subreddits?.name || 'unknown'}</td>
                  <td><span className={'status-tag ' + item.status}>{item.status}</span></td>
                  <td>{formatNumber(item.posts_collected)}</td><td>{formatNumber(item.unique_authors)}</td>
                  <td><span className={'type-tag ' + (item.provider_mode === 'reddit_live' ? 'observed' : 'synthetic')}>{item.provider_mode === 'reddit_live' ? 'Live' : 'Demo'}</span></td>
                  <td className="date-cell">{formatDate(item.created_at)}</td>
                  <td><div className="row-actions"><button onClick={() => openHistory(item.id)}>Open</button><button onClick={() => exportCsv(item.id)}>CSV ↓</button></div></td>
                </tr>)}
              </tbody></table></div>
            ) : <div className="empty-state"><span className="empty-icon">⌕</span><strong>{history.length ? 'No matching scans' : 'No saved scans yet'}</strong><p>{history.length ? 'Try another subreddit name.' : 'Run your first saved scan to populate this table.'}</p></div>}
          </section>

          <footer className="page-footer"><span>REDDIT INTELLIGENCE <b>·</b> RESEARCH WORKSPACE</span><span>Public community analysis · Respect platform rules and rate limits</span></footer>
        </div>
      </div>
    </main>
  );
}
