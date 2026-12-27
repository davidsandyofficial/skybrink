import { getSiteConfig, isStripeConfigured } from '../config/siteConfig';
import type { CosmeticId, PlayerProfile } from '../engine/types';
import { grantCosmeticLocally, loadProfile, saveProfile } from './storage';

export interface StoreItem {
  id: CosmeticId;
  name: string;
  priceLabel: string;
  featured?: boolean;
  description: string;
  stripeUrl: string;
}

export function getStoreCatalog(): StoreItem[] {
  const cfg = getSiteConfig();
  return [
    {
      id: 'founder_pass',
      name: "Skybrink Founder's Pass",
      priceLabel: '$4.99',
      featured: true,
      description:
        'Permanently hides Ezoic/AdSense lobby banners, adds a PRO crest badge, and supports Sandy Music Lab.',
      stripeUrl: cfg.stripe.founderPassUrl,
    },
    {
      id: 'skin_solar',
      name: 'Solar Sovereign Armor',
      priceLabel: '$2.99',
      description:
        'Sun-forged gold armor, crimson cloak physics, and luminous ember blade trails. Purely cosmetic.',
      stripeUrl: cfg.stripe.solarBladePackUrl,
    },
    {
      id: 'skin_cobalt',
      name: 'Cobalt Synth Armor',
      priceLabel: '$2.99',
      description:
        'Signature Sandy Music Lab electric-cobalt knight rig with crystalline ice-blue blade smears.',
      stripeUrl: cfg.stripe.cobaltSynthPackUrl,
    },
    {
      id: 'chime_celestial',
      name: 'Celestial Harmonic Chimes',
      priceLabel: '$1.99',
      description:
        'Unlocks shimmering triple-octave harmonic bell overtones on Perfect Parries and On-Beat Crits.',
      stripeUrl: cfg.stripe.celestialChimePackUrl,
    },
  ];
}

/**
 * Checks URL params after a Stripe Payment Link redirect (?purchased=<sku>)
 * and unlocks the purchased cosmetic cleanly.
 */
export function processCheckoutReturnUrl(): CosmeticId | null {
  const url = new URL(window.location.href);
  const purchased = url.searchParams.get('purchased') as CosmeticId | null;
  const valid: CosmeticId[] = ['founder_pass', 'skin_solar', 'skin_cobalt', 'chime_celestial'];
  if (purchased && valid.includes(purchased)) {
    grantCosmeticLocally(purchased);
    url.searchParams.delete('purchased');
    window.history.replaceState({}, '', url.toString());
    return purchased;
  }
  return null;
}

export function initiatePurchase(item: StoreItem): { mode: 'stripe' | 'sandbox'; profile: PlayerProfile } {
  if (item.stripeUrl) {
    // Live Stripe Payment Link checkout
    window.open(item.stripeUrl, '_blank', 'noopener,noreferrer');
    return { mode: 'stripe', profile: loadProfile() };
  }
  // Sandbox test unlock so site owner can preview every cosmetic & ad-free state before plugging live Stripe keys
  const profile = grantCosmeticLocally(item.id);
  return { mode: 'sandbox', profile };
}

export function equipCosmetic(id: CosmeticId): PlayerProfile {
  const profile = loadProfile();
  if (!profile.unlockedCosmetics.includes(id)) return profile;
  if (id === 'skin_solar' || id === 'skin_cobalt') {
    profile.equippedSkin = profile.equippedSkin === id ? 'default' : id;
  } else if (id === 'chime_celestial') {
    profile.equippedChime = profile.equippedChime === id ? 'default' : id;
  }
  saveProfile(profile);
  return profile;
}

/**
 * Mounts Ezoic Standalone placeholder (primary for sandymusiclab.com) or AdSense
 * inside the non-intrusive lobby banner slot. Automatically hides for Founder Pass holders.
 */
export function mountLobbyAdSlot(container: HTMLElement, profile: PlayerProfile): void {
  if (profile.founderPass) {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  const cfg = getSiteConfig();

  if (cfg.ezoic.enabled && typeof window.ezstandalone !== 'undefined') {
    const ezId = cfg.ezoic.lobbyPlaceholderId;
    container.innerHTML = `<div id="ezoic-pub-ad-placeholder-${ezId}"></div>`;
    window.ezstandalone.cmd = window.ezstandalone.cmd || [];
    window.ezstandalone.cmd.push(() => {
      window.ezstandalone?.define?.(ezId);
      window.ezstandalone?.enable?.();
      window.ezstandalone?.display?.();
    });
    return;
  }

  if (cfg.adsense.clientId && cfg.adsense.lobbySlotId) {
    container.innerHTML = `
      <ins class="adsbygoogle"
        style="display:block;min-height:60px"
        data-ad-client="${cfg.adsense.clientId}"
        data-ad-slot="${cfg.adsense.lobbySlotId}"
        data-ad-format="horizontal"
        data-full-width-responsive="true"></ins>`;
    return;
  }

  container.innerHTML = `
    <div class="ad-slot-inner">
      <span class="ad-slot-kicker">EZOIC / ADSENSE READY · LOBBY SLOT</span>
      <span class="ad-slot-copy">Connects automatically to <strong>sandymusiclab.com</strong> Ezoic placeholder #${cfg.ezoic.lobbyPlaceholderId} (hidden for Founder's Pass holders &amp; never shown mid-match).</span>
    </div>`;
}

export function isStoreInLiveStripeMode(): boolean {
  return isStripeConfigured(getSiteConfig());
}
