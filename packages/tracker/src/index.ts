export interface TrackerConfig {
  endpoint: string;
  cookieDomain?: string;
}

export interface UtmContext {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  ref?: string;
  landing_url?: string;
  referrer?: string;
}

export interface TrackPayload {
  visitorId: string;
  sessionId: string;
  eventName: 'page_view' | 'search' | 'product_view' | 'add_to_cart' | 'begin_checkout';
  ts: string;
  pageUrl: string;
  modelId?: string;
  props?: Record<string, unknown>;
  utm?: UtmContext;
  consentGranted: boolean;
}

const VISITOR_COOKIE = 'tc_vid';
const SESSION_COOKIE = 'tc_sid';
const UTM_COOKIE = 'tc_utm';
const CONSENT_COOKIE = 'tc_consent';

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function setCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`;
}

export function getCookieConsent(): boolean {
  return getCookie(CONSENT_COOKIE) !== 'denied';
}

export function setCookieConsent(granted: boolean): void {
  setCookie(CONSENT_COOKIE, granted ? 'granted' : 'denied', 365 * 86400);
}

export function extractUtmFromUrl(): UtmContext {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const utm: UtmContext = {};
  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref'] as const;
  for (const key of keys) {
    const val = params.get(key);
    if (val) utm[key] = val.trim().slice(0, 120);
  }
  if (Object.keys(utm).length > 0) {
    utm.landing_url = window.location.pathname;
    utm.referrer = document.referrer || undefined;
    setCookie(UTM_COOKIE, JSON.stringify(utm), 30 * 86400);
    return utm;
  }
  const saved = getCookie(UTM_COOKIE);
  if (saved) {
    try {
      return JSON.parse(saved) as UtmContext;
    } catch {
      return {};
    }
  }
  return {
    landing_url: window.location.pathname,
    referrer: document.referrer || undefined,
  };
}

export class RentalTracker {
  private queue: TrackPayload[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private endpoint: string;

  constructor(config: TrackerConfig) {
    this.endpoint = config.endpoint;
  }

  getVisitorId(): string {
    if (!getCookieConsent()) return 'anonymous';
    let vid = getCookie(VISITOR_COOKIE);
    if (!vid) {
      vid = randomId();
      setCookie(VISITOR_COOKIE, vid, 365 * 86400);
    }
    return vid;
  }

  getSessionId(): string {
    let sid = getCookie(SESSION_COOKIE);
    if (!sid) {
      sid = randomId();
    }
    // Sliding 30-minute window
    setCookie(SESSION_COOKIE, sid, 30 * 60);
    return sid;
  }

  track(
    eventName: TrackPayload['eventName'],
    options?: { modelId?: string; props?: Record<string, unknown> },
  ): void {
    if (typeof window === 'undefined') return;
    const consentGranted = getCookieConsent();
    const utm = extractUtmFromUrl();
    const payload: TrackPayload = {
      visitorId: this.getVisitorId(),
      sessionId: this.getSessionId(),
      eventName,
      ts: new Date().toISOString(),
      pageUrl: window.location.pathname + window.location.search,
      modelId: options?.modelId,
      props: options?.props,
      utm: consentGranted ? utm : undefined,
      consentGranted,
    };
    this.queue.push(payload);
    if (this.queue.length >= 5) {
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), 1500);
    }
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.queue.length || typeof window === 'undefined') return;
    const batch = this.queue.splice(0, 20);
    const body = JSON.stringify({ events: batch });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      const ok = navigator.sendBeacon(this.endpoint, blob);
      if (ok) return;
    }
    fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  }
}
