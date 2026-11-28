# Setup prompt

Paste everything below the line into [Claude Code](https://claude.com/claude-code), started in an empty folder (for example `mkdir ~/balance && cd ~/balance && claude`). Claude will set up your own private copy of Balance and walk you through the rest.

---

I want to set up **Balance**, an open-source Hebrew household-finance app (Next.js + Neon Postgres + Vercel), for my own family. The code is public at https://github.com/eitan02581/balance. Set it up as **my own independent copy** and guide me through everything step by step. Ask me one question at a time, and explain each step in one line before you do it.

**Safety rules, before anything else:**
- **Never ask me for a bank or credit-card password, and if I start pasting one into this chat, stop me.** Bank logins go only into a GitHub Actions secret that I type myself in GitHub's web page. You can give me a template with placeholders.
- Never print secrets (database URLs, tokens, passwords) back into the chat. Read them from `.env.local` when you need them.
- Don't pay for anything or pick a paid plan without asking me.

**1. Make it mine.** Clone the repo into this folder, delete its `.git` folder, and start a fresh git history (`git init`, one commit). Check that I'm signed in to GitHub with `gh auth status` (help me run `gh auth login` if not), then create a **private** repo under my account and push to it (`gh repo create balance --private --source . --push`). My copy should have no link to the original repo: no fork, no remote pointing at it.

**2. Ask me:**
- What language should you talk to me in, Hebrew or English? (The app itself is Hebrew, right-to-left.)
- My name and my partner's name, as the app should show them.
- A shared login password for the two of us (at least 12 characters; a few random words is good).
- Which banks and credit cards each of us uses.
- Where bank data should come from: **israeli-bank-scrapers** (free; runs daily in GitHub Actions in my private repo using our bank website logins) or **Financy / Open Finance** (paid API; I'd need an account with API keys). Or a **demo** with fake data first.

**3. Then follow the repo's own checklist** in `.claude/commands/setup.md` (the same steps as its `/setup` command) for the path I chose:
- Install (`node -v` must be 20+, then `npm install`).
- Create a free Neon Postgres database (through the Neon CLI, or Neon from the Vercel Marketplace if I prefer), in Frankfurt. For the scraper path the database must be named `balance_scraper`.
- Write `.env.local` from `.env.example`: generate `SESSION_SECRET` and `CRON_SECRET` yourself, put in our names (`NEXT_PUBLIC_PARTNER_1_NAME`, `NEXT_PUBLIC_PARTNER_2_NAME`) and the password.
- Create the tables: `npm run db:push && npm run db:seed`.
- Data source:
  - Scraper path: build the `SCRAPER_LOGINS` JSON template for our banks and cards (field names from `node_modules/israeli-bank-scrapers/README.md`), with placeholders only. I fill it in myself in a text editor and paste it into GitHub → my repo → Settings → Secrets and variables → Actions as `SCRAPER_LOGINS`. You add `SCRAPER_DATABASE_URL` with `gh secret set`. Run the workflow once for a year back (`gh workflow run scrape.yml -f days=365`) and watch it. If a bank asks for a one-time code or fails, tell me which one and what to do.
  - Financy path: I paste the three Financy API values; run `npm run probe`, then `npm run sync -- --full`.
- Run it locally (`npm run dev`) and check that the home page loads with our data.
- Deploy to **my own** Vercel account (free Hobby plan): `npx vercel login`, link a new project, add every variable from `.env.local` to production without echoing values, deploy with `--prod`. If the site asks for a Vercel login, tell me how to turn off Vercel Authentication. For the scraper path, also help me make a fine-grained GitHub token (this repo only, "Actions: read and write") for the refresh button (`GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN`), which I paste myself.

**4. Verify it works:** `npm test` and `npm run typecheck` pass; the production URL shows the login page; after I log in, the home page shows this month's numbers and /accounts lists our accounts. Then help me set each account's owner (me, my partner or joint) on /accounts and the monthly plan and category ceilings on /settings.

**5. Wrap up:** summarize what was set up, my production URL, and what runs automatically each day, without printing any secret.
