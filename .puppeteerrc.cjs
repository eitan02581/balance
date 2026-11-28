/** The scraper runs in GitHub Actions only; the Vercel build must not download Chrome. */
module.exports = { skipDownload: process.env.VERCEL === "1" }
