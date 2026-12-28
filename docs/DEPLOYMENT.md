# SKYBRINK Deployment and Monetization

[← Back to SKYBRINK](../README.md)

## Connecting GitHub to `sandymusiclab.com` (WPX + Ezoic)

This repository includes `.github/workflows/deploy.yml` so **every push to `main`** builds, runs tests, and updates your live game automatically:

### Option A — WordPress Page Embed (Fastest, Native Ezoic Support)
1. Enable **GitHub Pages** (`Settings → Pages → Source: GitHub Actions`).
2. Create a WordPress page at `https://sandymusiclab.com/skybrink/` (this page is not currently live; the game is playable at https://davidsandyofficial.github.io/skybrink/).
3. Paste [`wordpress/sandymusiclab-skybrink-embed.html`](../wordpress/sandymusiclab-skybrink-embed.html) into a **Custom HTML** block (includes `?challenge=` URL forwarding and a below-fold Ezoic placeholder).

### Option B — Direct WPX Hosting Auto-Sync (Zero Iframe)
1. In GitHub **Repository Variables**, set `WPX_DEPLOY_ENABLED = true`.
2. In GitHub **Repository Secrets**, add `WPX_FTP_HOST`, `WPX_FTP_USER`, and `WPX_FTP_PASSWORD`.
3. Every push to `main` mirrors `dist/` straight to `/public_html/skybrink/` on WPX.

### Option C — Custom Subdomain (`skybrink.sandymusiclab.com`)
Add a `CNAME` record in WPX DNS Zone Editor (or Cloudflare) pointing `skybrink` → `davidsandyofficial.github.io`, then set `skybrink.sandymusiclab.com` under GitHub Pages Custom Domain.

---

## Monetization Setup (Ezoic + Stripe IAP)

- **Ezoic:** Already wired via `VITE_EZOIC_ENABLED=true` and placeholder IDs (`VITE_EZOIC_LOBBY_ID`, `VITE_EZOIC_SUMMARY_ID`). Ads never appear during active gameplay or ranked Daily Setlists, and automatically hide for **Founder's Pass** holders.
- **Stripe In-App Purchases (Cosmetic-Only, Zero Pay-to-Win):**
  1. Create Stripe Payment Links for the 4 Armory SKUs (`founder_pass`, `skin_solar`, `skin_cobalt`, `chime_celestial`).
  2. Set each link's redirect URL to `https://sandymusiclab.com/skybrink/?purchased=<sku>`.
  3. Add the URLs to GitHub Secrets (`VITE_STRIPE_LINK_FOUNDER`, etc.). For full server-side Firestore verification, deploy [`api/stripe-webhook.ts`](../api/stripe-webhook.ts).
