export interface SiteConfig {
  siteName: string;
  siteUrl: string;
  gamePath: string;
  githubRepo: string;
  firebase: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
  };
  ezoic: {
    enabled: boolean;
    lobbyPlaceholderId: number;
    summaryPlaceholderId: number;
  };
  adsense: {
    clientId: string;
    lobbySlotId: string;
    rewardedEnabled: boolean;
  };
  stripe: {
    founderPassUrl: string;
    solarBladePackUrl: string;
    cobaltSynthPackUrl: string;
    celestialChimePackUrl: string;
  };
}

declare global {
  interface Window {
    SKYBRINK_CONFIG?: Partial<SiteConfig>;
    ezstandalone?: {
      cmd?: Array<() => void>;
      define?: (...ids: number[]) => void;
      enable?: () => void;
      display?: () => void;
      showAds?: (...ids: number[]) => void;
    };
  }
}

const env = import.meta.env;

export function getSiteConfig(): SiteConfig {
  const runtime = window.SKYBRINK_CONFIG ?? {};
  return {
    siteName: runtime.siteName ?? 'Sandy Music Lab',
    siteUrl: runtime.siteUrl ?? 'https://sandymusiclab.com',
    gamePath: runtime.gamePath ?? 'https://sandymusiclab.com/skybrink/',
    githubRepo: runtime.githubRepo ?? 'https://github.com/davidsandyofficial/skybrink',
    firebase: {
      apiKey: runtime.firebase?.apiKey ?? (env.VITE_FIREBASE_API_KEY || ''),
      authDomain: runtime.firebase?.authDomain ?? (env.VITE_FIREBASE_AUTH_DOMAIN || ''),
      projectId: runtime.firebase?.projectId ?? (env.VITE_FIREBASE_PROJECT_ID || ''),
      appId: runtime.firebase?.appId ?? (env.VITE_FIREBASE_APP_ID || ''),
    },
    ezoic: {
      enabled: runtime.ezoic?.enabled ?? (env.VITE_EZOIC_ENABLED !== 'false'),
      lobbyPlaceholderId:
        runtime.ezoic?.lobbyPlaceholderId ?? Number(env.VITE_EZOIC_LOBBY_ID || '101'),
      summaryPlaceholderId:
        runtime.ezoic?.summaryPlaceholderId ?? Number(env.VITE_EZOIC_SUMMARY_ID || '102'),
    },
    adsense: {
      clientId: runtime.adsense?.clientId ?? (env.VITE_ADSENSE_CLIENT_ID || ''),
      lobbySlotId: runtime.adsense?.lobbySlotId ?? (env.VITE_ADSENSE_LOBBY_SLOT || ''),
      rewardedEnabled: runtime.adsense?.rewardedEnabled ?? true,
    },
    stripe: {
      founderPassUrl: runtime.stripe?.founderPassUrl ?? (env.VITE_STRIPE_LINK_FOUNDER || ''),
      solarBladePackUrl: runtime.stripe?.solarBladePackUrl ?? (env.VITE_STRIPE_LINK_SOLAR || ''),
      cobaltSynthPackUrl: runtime.stripe?.cobaltSynthPackUrl ?? (env.VITE_STRIPE_LINK_COBALT || ''),
      celestialChimePackUrl: runtime.stripe?.celestialChimePackUrl ?? (env.VITE_STRIPE_LINK_CHIME || ''),
    },
  };
}

export function isFirebaseConfigured(cfg: SiteConfig = getSiteConfig()): boolean {
  return Boolean(cfg.firebase.apiKey && cfg.firebase.projectId && cfg.firebase.appId);
}

export function isStripeConfigured(cfg: SiteConfig = getSiteConfig()): boolean {
  return Boolean(
    cfg.stripe.founderPassUrl ||
      cfg.stripe.solarBladePackUrl ||
      cfg.stripe.cobaltSynthPackUrl ||
      cfg.stripe.celestialChimePackUrl,
  );
}
