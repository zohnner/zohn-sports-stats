# Video studio run book (D-225)

Two kinds of video, kept apart:

| | Data video | Footage clip |
|---|---|---|
| What | Vertical 1080x1920, 15-22s, rendered from a published story | A cut of someone else's video (presser, show segment) |
| Made by | `render-story.cjs`, automatically for every new story | `cut-clip.cjs` from a source file you have, or the dashboard's Upload |
| Numbers | Only the story's own, which passed the story number checker | None added |
| On sportstrata.cc | `/videos` and `/videos/<id>` | Never. `/media` refuses it even by exact id |
| In the dashboard | Yes | Yes, download only |

Everything lives in one R2 bucket, bound to Pages as `VIDEOS`:
`meta/<id>.json`, `videos/<id>.mp4`, `posters/<id>.jpg`.

## Owner setup (once)

1. **Create the bucket.** Cloudflare dashboard → R2 Object Storage → Create bucket → name `sportstrata-videos`, location Automatic. (If R2 isn't enabled on the account yet, it asks you to add a payment method. The free tier is 10 GB stored and 10 million reads a month, and R2 charges nothing for egress. These videos run 3-8 MB each.)
2. **Bind it to the site.** Workers & Pages → the SportStrata Pages project → Settings → Bindings (older dashboards: Functions → R2 bucket bindings) → Add → R2 bucket. Variable name `VIDEOS`, bucket `sportstrata-videos`. Add it to **Production** (and Preview if you want previews to work).
3. **Set the admin key.** Same project → Settings → Variables and Secrets → Add → type **Secret**, name `ADMIN_KEY`, value: a long random string. Make one in Terminal with `openssl rand -base64 32`. Save it in your password manager; it is the dashboard login.
4. **Give GitHub the same key.** GitHub → zohnner/zohn-sports-stats → Settings → Secrets and variables → Actions → New repository secret → name `ADMIN_KEY`, same value. This lets the render workflow upload.
5. **Redeploy.** Bindings and secrets apply to the next deployment: Deployments → the latest production deployment → ⋯ → Retry deployment (or merge any PR).
6. **Check it.** Open `https://sportstrata.cc/admin/videos`, paste the key. An empty studio that says "0 videos" means it works; "VIDEOS bucket not bound" or "ADMIN_KEY not configured" names the step that's missing.
7. **First videos.** GitHub → Actions → SportStrata Video Render → Run workflow (days `30` the first time). It renders and uploads up to 6 stories per run; run it again for more.

## Daily use

- **Download for posting:** `/admin/videos`, filter "Not posted yet", tick videos, **Download selected**. Files arrive as `sportstrata-<id>.mp4`, the original encode with no watermark. Chrome asks once to allow multiple downloads. **Copy captions** puts every selected caption on the clipboard.
- **After posting:** **Mark posted** and paste the TikTok link. The video's public page then links to the TikTok post.
- **Sound:** data videos carry a silent track on purpose. Add a sound from TikTok's own library when posting; it is licensed for use there, and a trending sound helps reach.
- **Hide or drop:** **Hide from site** keeps a data video in the studio but off `/videos`. **Archive** keeps it out of the to-post list and off the site. **Delete** removes it; the render job re-makes a deleted data video while its story is under 10 days old, so archive instead if you want it gone.

## Footage clips

Footage is yours to source; the site never serves it. Cut a clip from a file you downloaded:

```
node tools/videos/cut-clip.cjs ~/Downloads/presser.mp4 --start 1:12 --end 1:40 \
  --title "Rodgers on the Steelers' offense" --sport nfl \
  --source-url https://www.youtube.com/watch?v=... --upload
```

It fits the source into 1080x1920 over a blurred fill, burns the title at the top, and uploads as private footage (`ADMIN_KEY` in the environment). Or skip the command line: the dashboard's **Upload a clip** takes any mp4. The tooling does not download from YouTube or anywhere else. YouTube's terms forbid it, and a tool that pulls and re-posts footage on a schedule is the pattern that most likely cost the YouTube channel (D-137).

## Commands

```
node tools/videos/render-story.cjs content/nfl/stories/<slug>.md      # -> tools/videos/out/<id>/
ADMIN_KEY=... node tools/videos/upload.cjs tools/videos/out/<id>
ADMIN_KEY=... node tools/videos/render-missing.cjs --days 10 --max 6 [--dry-run]
```

Rendering needs ffmpeg and Playwright's Chromium:
`npm i --no-save --no-package-lock playwright@1 && npx playwright install chromium`.
`tools/videos/out/` is git-ignored.

## How the render job runs

`.github/workflows/video-render.yml` runs after "SportStrata Stories Share Links" finishes (the story is live by then), on demand, and daily at 15:17 UTC as a fallback (GitHub's schedule runs hours late on this repo, D-222, so the share-links trigger is the real one). It lists stories in each sport's `index.json` from the last 10 days, asks the studio which already have a video, and renders the rest, 6 per run at most. Without the `ADMIN_KEY` secret it logs a notice and stops.

## Admin API

All calls need `X-Admin-Key`. `GET /api/admin/videos` (list), `GET|PUT|PATCH|DELETE /api/admin/videos/:id` (meta), `PUT|GET /api/admin/videos/:id/file` (mp4; GET is an attachment), `PUT|GET /api/admin/videos/:id/poster` (jpeg). Meta rules live in `tools/videos/video-core.cjs` (`validateMeta`, `isPublic`); `tests/videos.test.js` covers them, including a planted fault that writes public footage straight into the bucket and checks that nothing serves it.
