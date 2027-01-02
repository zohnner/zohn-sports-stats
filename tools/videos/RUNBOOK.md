# Video studio run book (D-225, storage D-226, scripts D-227, Muse scripts D-229, interview clips D-246, caption standard D-NEXT-a)

| | Data video | Interview clip | Footage clip |
|---|---|---|---|
| What | Vertical 1080x1920, 15-30s, rendered from a published story | A presser/postgame moment built from a Muse packet: karaoke captions, Data and Verdict cards | A cut of someone else's video (presser, show segment) |
| Made by | `render-story.cjs`, automatically for every new story | A Claude build session, from a packet in the private `zohnner/sportstrata-clips` repo | `cut-clip.cjs`, from a source file you have |
| Numbers | Only the story's own, which passed the story number checker | Only the packet's, each with Muse's citation | None added |
| Stored | Workers KV, on the free plan | Workers KV, private, only after Muse's QA passes (`upload-clip.cjs`) | Your computer only. Never uploaded |
| On sportstrata.cc | `/videos`, `/videos/<id>`, the top of its story, and the "Latest videos" rail (home, sport and team pages, stories, `/follow`) | **Never.** `isPublic` refuses every clip, and a clip can't be set public | Never |
| In the dashboard | Yes: download, captions, mark posted | Yes: download, caption, mark posted, tagged "clip · dashboard only" | No |

## Why KV on the free plan

It can't bill you. Workers KV's free plan has hard daily limits, and going over one makes the call fail; there's no overage charge. So the worst case is videos not loading until the limits reset (daily at 00:00 UTC), not a surprise bill. No payment method is needed.

The limits that matter, and what the code does about each:

| Free-plan limit | How the studio stays inside it |
|---|---|
| 1 GB stored | Uploads stop at 900 MB (`507 storage is full`). The render job expires data videos by their date: unposted after 14 days, archived after 7, posted after 14 (D-NEXT); interview clips 14 days after posting (D-272), or 14 days after upload if not posted (D-NEXT). Expiring deletes the file and poster and keeps the details, so the video is never made again. A data video is ~3-8 MB, so that's 100+ videos at once |
| 25 MiB per file | Videos are encoded with a 6 Mbit/s ceiling (~17 MB at most for 22s). Uploads over 24 MiB are refused |
| 100,000 reads a day | Public reads go through Cloudflare's edge cache, so a video is read from KV about once per data center per day, however many times it's played or seeked |
| 1,000 writes a day | Each new video takes ~5 writes, so about 200 uploads a day would be needed to reach it |
| 1,000 list calls a day | Never used: one `index` entry holds every video's details |

**This only holds on the Workers Free plan.** On Workers Paid ($5/month), KV overages are billed. Check under Workers & Pages → Plans; if it says Paid, stop and ask before going further.

## Owner setup (once)

1. **Confirm the plan.** Cloudflare dashboard → Workers & Pages → Plans (or Compute → Workers plans). It should say **Free**.
2. **Create the KV namespace.** Storage & Databases → KV (older dashboards: Workers & Pages → KV) → Create a namespace → name it `sportstrata-videos`. No payment step.
3. **Bind it to the site.** Workers & Pages → the SportStrata Pages project → Settings → Bindings → Add → **KV namespace**. Variable name `VIDEOS`, namespace `sportstrata-videos`. Add it under **Production** (and Preview if you want preview builds to work). If you already created an R2 bucket for this, delete it under R2; nothing uses it.
4. **Set the admin key.** Same project → Settings → Variables and Secrets → Add → type **Secret**, name `ADMIN_KEY`, value a long random string. To make one, run `openssl rand -base64 32` in Terminal. Keep it in your password manager; it's the dashboard login.
5. **Give GitHub the same key.** GitHub → zohnner/zohn-sports-stats → Settings → Secrets and variables → Actions → New repository secret → name `ADMIN_KEY`, same value.
6. **Redeploy.** Bindings and secrets take effect on the next deployment: Deployments → latest production deployment → ⋯ → Retry deployment (or merge any PR).
7. **Check it.** Open `https://sportstrata.cc/admin/videos` and paste the key. "0 videos" and a storage line means it works. "VIDEOS KV namespace not bound" or "ADMIN_KEY not configured" names the missing step.
8. **First videos.** GitHub → Actions → SportStrata Video Render → Run workflow (days up to `13`: older stories would expire the next day). Each run renders up to 6; run it again for more.

## Daily use

- **Post from the queue (D-234):** every video the render job uploads goes on the week's **🎬 Video post queue** issue (label `video-queue`) as a comment: poster, a **Download the video** link (saves `sportstrata-<id>.mp4` in one tap on a phone, the same file as the dashboard's), the caption and hashtags in a copy block, the pinned comment in a second copy block, and the story. A re-render you haven't posted yet comes back marked **New cut**. Post it, then **Mark posted** below. A new week's queue closes the old one. A **New caption** entry is the same video with a better caption (D-236): use that caption. After posting, post the pinned comment as the first comment and pin it. If a queue comment didn't get filed, run **Video Render** by hand with **queue_all** ticked: it queues every unposted public video from the last 7 days. To add only certain videos (say two you marked posted by mistake and set back to ready), leave queue_all off and put their ids in **queue_ids**, comma-separated; it ignores the 7-day window.
- **Or download in bulk:** `/admin/videos`, filter "Not posted yet", tick videos, **Download selected**. Files arrive as `sportstrata-<id>.mp4`: the original encode, no watermark. Chrome asks once to allow multiple downloads. **Copy captions** copies every selected caption with its pinned comment; each video also has **Copy pinned comment**. Captions and videos carry no link (D-233): TikTok holds back posts with links. The end card says "Link in bio"; on `/follow` each video's card opens its story through `/v/<code>?from=bio`, so `/api/stats` counts the readers each video brought.
- **After posting:** **Mark posted** and paste the TikTok link. The public page then links to the TikTok post, and the file is deleted 14 days after its date (download it first if you want to keep a copy). A video you don't post loses its file 14 days after its date too, so post within two weeks.
- **Sound:** data videos come with their own sound track (D-241: whooshes, count ticks, a hit when a number lands, synthesized by `sound.cjs`, nothing licensed), timed to the motion. Post them as they are. If you add a song from TikTok's library (licensed there), turn the original sound down rather than off in TikTok's volume controls, so the ticks and hits still land under the music.
- **On the site:** a new video shows on its story page and in the rails within about 5 minutes of upload, with nothing to do. Google finds it through `/videos/sitemap.xml`.
- **Hide or drop:** **Hide from site** keeps a video in the dashboard but off `/videos`. **Archive** takes it off the to-post list and the site, and its file goes 7 days after its date. **Delete** removes it. The render job re-makes a deleted video while its story is under 10 days old, so archive instead if you want it gone. An expired video stays under **Expired** in the dashboard with its caption and details; uploading a file again brings it back.

## Video scripts

Every story gets a video from its own text with no script. A script makes it a better one: a hook written for the first two seconds, and a chart built for the video. Put it at `content/videos/<sport>/<slug>.json`, named after the story. This one is committed (`team`, `teamName`, `name`, `caption`, `cta`, `pinned` and `hashtags` are optional, though new scripts always set `cta`; `name` is the player or team tag on the first frame; the caption fields are under *Captions* below):

```json
{
  "story": "nfl/2026-10-13-titans-fewest-points-scored",
  "team": "TEN",
  "teamName": "Tennessee Titans",
  "caption": "The Titans' offense is scoring at half the league rate. The defense? Top 10.",
  "beats": [
    { "type": "hook", "text": "Every NFL team has scored more points than *this one*." },
    { "type": "stat", "kicker": "Tennessee Titans, through Week 5", "value": "58", "label": "points in 5 games" },
    { "type": "bars", "title": "Points per game", "rows": [
      { "label": "League avg", "value": 23.3 },
      { "label": "Titans", "value": 11.6, "hi": true }
    ] },
    { "type": "text", "text": "The defense isn't the problem." },
    { "type": "rank", "rank": 10, "of": 32, "label": "Fewest points allowed (tied)" }
  ]
}
```

Beat types: `hook` and `text` (`*word*` gets the team-color underline), `stat` (`value`, `label`, `kicker`; numbers count up, records like `7-1` scale in), `rank` (`rank` of `of`), `bars` (up to 8 rows), `columns` (`points` with short labels, `hi` for the one to light). The first beat must be a hook, at most 6 beats, at most 30 seconds.

**What the renderer adds (D-241).** Frame 0 is a finished frame: the brand, the name tag and the hook are on screen before playback starts, and the first data beat's number counts in under the hook. Nothing sits in the top 280px, where TikTok's tabs are. A "Link in bio · Follow @sportstrata" line rides the last data beat, then a 0.8s loop-back returns to the hook frame, so TikTok's replay has no seam. The sound track is synthesized from the plan (`sound.cjs`: whooshes, count ticks, a hit when a number lands, nothing licensed). `poster.jpg` is the cover: the hook frame once the number has landed. Save it from the post queue and pick it as the TikTok cover.

Muse writes a script with every story it drafts, in the same PR, and auto-merge publishes the pair together (D-229; the rules Muse follows are in `tools/stories/PLAYBOOK.md`, *Video scripts*). A script added or changed later re-renders its video on the next render run, as long as the video isn't posted or archived yet; your visibility and notes carry over.

Every number in a script, chart values and ranks included, must be in the story's `.facts.json`, the same rule the story itself passed. Check with `node tools/videos/check-scripts.cjs`; a PR touching `content/videos/` runs it and renders the scripted stories as `sample-videos`.

## Interview clips (D-246)

Muse scouts a moment and puts a packet (`segment.mp4`, word-level transcript, `packet.md` with the verified quote, stat and verdict) in `packets/<packet-id>/` of the private repo `zohnner/sportstrata-clips`. Claude builds `final.mp4`, `caption.txt`, `pinned.txt` and `keywords.md` into the same folder and sets `STATUS: DONE`. `caption.txt` follows the caption standard (*Captions* below); the packet's search phrase goes first in `keywords.md` and nowhere in the caption. A `caption.txt` still in the old layout, search phrase first, is rebuilt on upload: line 1 becomes `Speaker: "quote."` from the packet title. Muse QAs the bytes and adds `QA: PASS` to `packet.md`. Then:

```
ADMIN_KEY=... node tools/videos/upload-clip.cjs <path to packets/<packet-id>> --mark
```

uploads it as `clip-<packet-id>` (private) and appends a `STUDIO: uploaded ...` line, which tells Muse the packet can be pruned. The line is written only after the studio index lists the file and poster at their right sizes (D-272); if a record was lost, the tool sends it again, which can take a few minutes. The hourly clips check runs this for every QA-passed packet. Without `QA: PASS` nothing uploads, and a clip you already posted or archived is never replaced.

To post: `/admin/videos` → **Not posted yet** → the clip → **Download** and **Copy caption** (the hook, the call to action, `via @Source`, the hashtags), then **Copy pinned comment** for the first comment. The search phrase is in the packet's `keywords.md`, for TikTok's Manage keywords. Then **Mark posted** with the TikTok link. A posted clip's file is deleted from the studio 14 days after you mark it posted (D-272); one you haven't posted loses its file 14 days after upload (D-NEXT), so post clips within two weeks.

Clips never reach the public site: no `/videos` page, no rail, no `/media` file, no video sitemap entry, no post-queue issue (that issue is public). `tests/videos.test.js` plants a clip marked public straight into the index and checks every one of those surfaces still refuses it.

## Captions (D-NEXT-a)

Every video in the studio, data video or clip, carries a caption in four lines and a pinned comment. One module builds them, `tools/videos/captions.cjs`, for the renderer, `upload-clip.cjs` and the recaption pass, so they can't drift apart.

```text
Sean Payton: "We have bison at every meal."        <- hook: plain English, never a search phrase
Would you eat bison at every meal?                 <- one call to action
via @Broncos                                       <- credit
#Broncos #SeanPayton #NFL                          <- 3-5 hashtags tied to the video
```

- **The call to action** is one of five, rotated so posts don't all ask the same thing: pick a side, predict, rank, send it to a rival fan, save the stat. A follow ask only with a payoff ("Follow for the Week 18 result"); never "Follow for more". Data video scripts set it as `cta: { type, text }`; a clip's is line 2 of `caption.txt`. A data video without a `cta` uses its caption's closing question, or else "Save this stat for the next argument." or "Send this to a <rival> fan.", picked by its id so the caption is the same on every run.
- **The credit** on a data video names the facts file's sources ("via ESPN and nflverse"); on a clip it is the packet's `via @Source`.
- **The pinned comment** is one line, 150 characters at most: a data script's `pinned`, a packet's `pinned.txt`, or by default the sources and "the full story is at the link in bio" (data) or "Full video: @Source." (clips).
- **Search phrases** go in `keywords.md` (clips) for TikTok's Manage keywords, never in the caption.
- **For videos made from now on.** Videos stored before the standard keep the captions they were made with, and nothing recaptions or re-renders them for it (owner, 2027-01-01). A video made under the standard carries a `pinned` line; if its script's caption fields change while it is unposted, the render run updates it in place (D-236), and `render-missing.cjs --dry-run` prints the caption and pinned comment before and after.

## Footage clips

These stay on your computer. Cut one from a file you downloaded:

```
node tools/videos/cut-clip.cjs ~/Downloads/presser.mp4 --start 1:12 --end 1:40 \
  --title "Rodgers on the Steelers' offense" --sport nfl \
  --source-url https://www.youtube.com/watch?v=... --out ~/Movies/SportStrata
```

It fits the source into 1080x1920 over a blurred fill and burns the title in at the top; `notes.json` keeps the source link for your records. There's no downloader: YouTube's terms forbid pulling video, and automated pull-and-repost is the pattern most likely behind the YouTube termination (D-137).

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

`.github/workflows/video-render.yml` is started by the stories auto-merge right after a story or script PR merges (2026-12-02: its old trigger, Share Links finishing, never fired for auto-merged stories, because a workflow another workflow dispatched fires no follow-on run), on demand, and daily at 15:17 UTC as a fallback (GitHub's schedule runs hours late on this repo, D-222). Each run prints storage by kind, status and age, expires videos past their retention (data: unposted 14 days, archived 7, posted 14; clips 14 from posting, or from upload if unposted), then renders stories from the last 10 days that have no video, at most 6. Without the `ADMIN_KEY` secret it logs a notice and stops. A dry run (the **dry_run** box) changes nothing and lists what would expire and the MB it would free; run from a branch, it runs that branch's code. On a PR that touches the renderer or a script, a smoke job checks every script and renders what the PR changed: its new or edited scripts, or, when the renderer itself changed, the Titans and Corum scripts plus one unscripted chart story. It checks format and size and attaches them as the `sample-videos` artifact.

## Admin API

All calls need `X-Admin-Key`. `GET /api/admin/videos` (list + storage use), `GET|PUT|PATCH|DELETE /api/admin/videos/:id` (meta), `PUT|GET /api/admin/videos/:id/file` (mp4; GET is an attachment), `PUT|GET /api/admin/videos/:id/poster` (jpeg). Rules live in `tools/videos/video-core.cjs`. `tests/videos.test.js` covers them, including a planted fault that writes public footage straight into the index and checks that nothing serves it.
