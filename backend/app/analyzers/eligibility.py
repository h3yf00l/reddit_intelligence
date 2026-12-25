from statistics import median
from typing import Any

def summarize_authors(authors: list[dict[str, Any]]) -> dict[str, Any]:
    unique = {}
    for a in authors:
        name = (a.get('username') or '').strip().lower()
        if name and name not in {'[deleted]', 'deleted'}:
            unique.setdefault(name, a)
    rows = list(unique.values())
    def stats(vals):
        vals = sorted(int(v) for v in vals if v is not None)
        if not vals: return {'count': 0, 'min': None, 'median': None, 'p10': None, 'p25': None, 'max': None}
        def pct(p): return vals[round((len(vals)-1)*p)]
        return {'count':len(vals), 'min':vals[0], 'median':median(vals), 'p10':pct(.1), 'p25':pct(.25), 'max':vals[-1]}
    ages = [a.get('account_age_days') for a in rows]
    posts = [a.get('post_karma') for a in rows]
    comments = [a.get('comment_karma') for a in rows]
    combined = [a.get('combined_karma', (a.get('post_karma') or 0)+(a.get('comment_karma') or 0)) for a in rows]
    return {'posts_authors_seen':len(authors), 'unique_authors':len(rows), 'duplicate_author_records_removed':len(authors)-len(rows), 'account_age_days':stats(ages), 'post_karma':stats(posts), 'comment_karma':stats(comments), 'combined_karma':stats(combined), 'interpretation':'Observed sample statistics, not confirmed subreddit requirements.'}
