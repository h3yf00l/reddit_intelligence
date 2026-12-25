from datetime import datetime, timedelta, timezone
import random

class MockProvider:
    """Synthetic sample provider; does not access Reddit or real users."""
    async def latest_posts(self, subreddit: str, limit: int):
        now = datetime.now(timezone.utc)
        count = max(1, int(limit * .82))
        return [{'id':f'demo_{i}', 'author':f'sample_user_{i % count}', 'created_utc':(now-timedelta(hours=i)).timestamp(), 'score':i%71, 'num_comments':i%23} for i in range(limit)]
    async def author_profile(self, username: str):
        rng = random.Random(sum(map(ord, username)))
        age, post, comment = rng.randint(7,1800), rng.randint(0,8000), rng.randint(0,12000)
        return {'username':username, 'account_age_days':age, 'post_karma':post, 'comment_karma':comment, 'combined_karma':post+comment, 'synthetic':True}
