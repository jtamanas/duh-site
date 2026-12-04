# duh website

A one-page static site. No build step: whatever is in this folder is the site.

## What's here
- `index.html` — the page (design, copy, signup form, settings block near the bottom).
- `shows.json` — upcoming shows. **This is the only file to touch when shows change.**
- `assets/` — fonts, logo, favicon, and `share.jpg` (the picture shown when the link is shared).
- `.github/workflows/show-email-draft.yml` + `scripts/kit_draft.py` — saves a newsletter *draft* in Kit for the next show. Never sends.

## Updating shows (agent or human)
Edit `shows.json`, commit, push to `main`. The host redeploys on its own in about a minute.
- `date` is `YYYY-MM-DD`. Shows before today (New York time) hide themselves.
- The first upcoming show gets the "Next up" badge and goes in the scrolling ticker.
- `"confirmed": false` keeps a show off the site until it's real.
- `tickets` must start with `https://`.

## Newsletter (Kit)
1. The site now shows Kit's own published form (JavaScript embed, `KIT_EMBED_SRC` and `KIT_EMBED_UID` in the SETTINGS block of `index.html`, form 941860c676).
2. To use the site's own styled form instead: in Kit, open the form, choose Embed > HTML, copy its `action="..."` address and paste it as `KIT_FORM_ACTION`. That wins when set.
3. For show-announcement drafts: in GitHub, Settings > Secrets and variables > Actions, add `KIT_API_KEY` (Kit > Settings > Developer > API keys, v4). Then run "Draft show email in Kit" from the Actions tab, or have an agent trigger it. Review and send the draft in Kit.

## Contact email
The site's contact address is grace@duhsketchcomedy.com. It's `CONTACT_EMAIL` in the SETTINGS block of `index.html`; set it to '' to hide the "Email us" button and email line (the booking card then points to Instagram DMs).

The newsletter sender is john@duhsketchcomedy.com: `SENDER_EMAIL` in `.github/workflows/show-email-draft.yml`. Kit only sends from an address it has confirmed, so add it in Kit > Settings > Email (sending address) and click the confirmation email. Until then the draft action falls back to Kit's default sender. For best inbox delivery, also add Kit's domain authentication records for duhsketchcomedy.com in Cloudflare DNS.

## Domain
`index.html` (og:url, og:image) and the workflow (`SITE_URL`) use `https://duhsketchcomedy.com`, the domain the group picked. If that ever changes, update those three spots.

## Still to drop in
- Group photo for the About section (4:3) and square headshots for the cast.

## Blog (hidden until the first post)

The blog is built but invisible. The Blog link in the homepage nav and the pages at `/blog/` only appear once `posts/posts.json` lists a live post; with none, `/blog/` sends visitors to the homepage.

To publish a post:

1. Add `posts/<slug>.md` in plain markdown (headings, **bold**, *italic*, links, images, lists, quotes).
2. Add an entry to `"posts"` in `posts/posts.json` with `slug`, `title`, `date` (YYYY-MM-DD) and optionally `dek`, `category`, `author`, `image`. See `_example` in that file.
3. Push. A future `date` stays hidden until that day; `"draft": true` keeps it hidden.

Blog name and intro line live in the SETTINGS block of `blog/index.html`. Styles are in `assets/blog.css`, the renderer in `assets/blog.js`.

## Search engines (SEO)

`scripts/build_seo.py` makes the files search engines read, from the data above. The "Build SEO files" action runs it on every push that touches `shows.json`, `posts/`, `index.html` or the script, plus once a day, and commits the result. Agents can also run `python3 scripts/build_seo.py` before pushing so the commit is complete.

It writes (never hand-edit these):
- `shows/<id>/index.html`: one page per confirmed show, with Google Event data. Google only lists events from pages about a single event. The homepage show titles link here. `<id>` is `date-venue` (e.g. `2026-12-16-caveat`), or the show's `"slug"` if set.
- `sitemap.xml`: homepage, show pages, and the blog once a post is live.
- The block between `seo:start` and `seo:end` in `index.html`: the group's name, socials and cast, read from the page.

Optional `shows.json` fields it uses: `city` (default New York; use Brooklyn for Brooklyn venues), `zip`, `price` (lowest ticket price in USD, e.g. "18.76"), `organizer` (`{"name": "...", "url": "https://..."}`), `image` (a site path like `/assets/x.jpg`), `slug`.

`robots.txt` points to the sitemap. `404.html` makes unknown addresses return a real "not found" (without it, Cloudflare Pages serves the homepage for every address).

## Flyer QR links and scan counts

Each printed flyer has its own short link, `duhsketchcomedy.com/f/<code>` (A1–A10 = "YOUR ANONYMOUS THIRD SPACE", B1–B10 = "DUH SKETCH COMEDY"). A scan is counted, then the phone goes straight to the ticket page of the next upcoming show in `shows.json` (the homepage when there's none). Link previews, bots and prefetches aren't counted; `?nocount` on a link skips counting (for testing). `/f/TEST` is a counted test link that isn't a flyer.

- Settings: `flyers.json` (design text, how many per design, where scans go, optional spot notes). Raising `per_design` is the one-line change to add flyers; then run `python3 scripts/make_flyers.py out.docx` for the Word file.
- Code: `worker/index.js` (a Cloudflare Worker in front of the static site; config in `wrangler.jsonc`). Scans are stored in a Durable Object: code, time, rough region, and a daily-rotating hash for telling repeat scans apart. No IP addresses.
- Stats: a private page at `/stats/<key>`. The key isn't in this repo (only its SHA-256 in `worker/index.js`); the group has it. The page shows totals per design, per spot and per flyer, by day, and the latest scans, and lets you type where each flyer went.
- `.assetsignore` keeps the Worker code, config and scripts from being served as files.
