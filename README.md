# SKYBRINK

**Musical Sky-Shrine Platform Fighter & Guitar Pedalboard Roguelite** — built for [Sandy Music Lab](https://sandymusiclab.com/).

SKYBRINK fuses high-skill mechanics from timeless classics into a 60Hz deterministic browser action game:
- **Super Smash Bros.:** Percentage-based **Fracture %** launch physics, directional influence (DI), tipper sweet-spots, hitstop freeze-frames, ledge grabs, and blast-zone ring-outs.
- **The Legend of Zelda:** Zero-menu **Relic Tools** (Hookshot grapple chain, remote-detonated & kickable Rune Bombs with bomb-jump recovery, Aegis Shield) and **Ocarina-style 3-Note Relic Chords** (`I–V Blast`, `♭III Rift` Flurry-Rush slow-mo, `Sus4 Gale` bridge repair & cleanse).
- **Hi-Fi RUSH × Sekiro:** Live look-ahead Web Audio backing track with **On-Beat Resonance Crits** and ascending harmonic **Rhythm Parries** that shatter enemy Tempo Guard.
- **Devil May Cry × Tetris Effect:** Dynamic multi-track audio (`D → SSS ENCORE`) that layers bass, drums, clean guitar arpeggios, overdriven power chords, and lead melody as your Flow Rank climbs.
- **Balatro × Hades:** 6-slot **Guitar Pedalboard Signal Chain** where slot order (`Dynamics → Drive → Mod → Time`) multiplies downstream Delay Echo, Reverb Nova, and Chorus Twin synergies.
- **Hollow Knight × Celeste:** Down-Air **Fret Pogo** meteor spikes, coyote time, jump buffering, and full Keyboard/Mouse, Gamepad API, and Mobile Touch controls.

---

## Local Development

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # Vitest unit tests
npm run build    # Production bundle -> dist/
```

---

## Connecting GitHub to `sandymusiclab.com` (WPX + Ezoic)

This repository includes `.github/workflows/deploy.yml` so **every push to `main`** builds, runs tests, and updates your live game automatically:

### Option A — WordPress Page Embed (Fastest, Native Ezoic Support)
1. Enable **GitHub Pages** (`Settings → Pages → Source: GitHub Actions`).
2. Create a WordPress page at `https://sandymusiclab.com/skybrink/`.
3. Paste [`wordpress/sandymusiclab-skybrink-embed.html`](wordpress/sandymusiclab-skybrink-embed.html) into a **Custom HTML** block (includes `?challenge=` URL forwarding and a below-fold Ezoic placeholder).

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
  3. Add the URLs to GitHub Secrets (`VITE_STRIPE_LINK_FOUNDER`, etc.). For full server-side Firestore verification, deploy [`api/stripe-webhook.ts`](api/stripe-webhook.ts).
