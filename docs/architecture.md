# Architecture
- Next.js frontend: dashboard, scan form, reports and exports.
- FastAPI backend: validation, provider abstraction, analysis and orchestration.
- Provider interface: synthetic demo now; authorized Reddit provider later.
- Supabase/Postgres: subreddits, scans and per-scan author snapshots.
- Analysis: deduplicate authors within a scan and compute descriptive statistics.

Keep provider-specific access separate from analytics. Apply user-scoped RLS before exposing tables to browser clients. Respect Reddit deletion, retention, rate-limit and approved-use requirements.
