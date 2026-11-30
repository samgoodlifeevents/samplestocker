# Sampling Tracker (Worker version)

1. Put these files in your GitHub repo (delete the old `functions` folder and old root `index.html` first).
2. In Cloudflare, connect the repo as a Worker. Deploy command: `npx wrangler deploy`.
3. Worker > Settings > Variables and Secrets > add a Secret:  TEAM_PASSWORD = your password.
4. Open the Worker's workers.dev link. Username can be anything, password = TEAM_PASSWORD.

Edit products/timings in `public/index.html` (look for EDIT THIS).
If the build says the Worker name doesn't match, change "name" in wrangler.jsonc to the name shown in Cloudflare.
