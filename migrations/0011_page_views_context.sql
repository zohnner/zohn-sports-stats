-- D-237 — Where a page view ran, and the channel its session came from.
-- Apply to USER_DB: wrangler d1 migrations apply USER_DB --remote
--
-- Still anonymous: the browser reduces its user agent to a fixed bucket and sends
-- only that. Both columns are nullable, so earlier rows stay valid (NULL = unknown).
--   ctx        standalone   = launched from the home screen (installed)
--              inapp-tiktok = TikTok's in-app browser (cannot install a web app)
--              inapp-other  = another app's in-app browser (Instagram, Facebook, Google app...)
--              browser      = a real browser
--   entry_ref  the session's entry channel on EVERY row (ref is entry-row only), so the
--              share of sessions that reach a 2nd page can be split by channel
ALTER TABLE page_views ADD COLUMN ctx TEXT;
ALTER TABLE page_views ADD COLUMN entry_ref TEXT;

-- Installed launches per day (entry rows only):
--   SELECT date(created_at / 1000, 'unixepoch') AS day, SUM(ctx = 'standalone'), COUNT(*)
--   FROM page_views WHERE seq = 1 AND created_at > (unixepoch() * 1000) - 14*86400000 GROUP BY day;
-- Share of sessions that reach a 2nd page, by entry channel:
--   SELECT entry_ref, SUM(seq = 2) * 1.0 / SUM(seq = 1) FROM page_views
--   WHERE created_at > (unixepoch() * 1000) - 14*86400000 GROUP BY entry_ref;
