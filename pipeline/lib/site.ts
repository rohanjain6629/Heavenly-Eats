// Website URL helpers: normalization and the site_key used to share crawls across chain locations.
import { getDomain, parse } from "tldts";

// Social and aggregator hosts (§4.2 step 1). Never fetched. citysearch, groupon and hub.biz are
// directories Overture sometimes lists as a restaurant's website (added 2026-12-02, see DECISIONS.md).
export const SOCIAL_OR_AGGREGATOR =
  /(^|\.)(facebook\.com|instagram\.com|linktr\.ee|yelp\.[a-z.]+|doordash\.com|ubereats\.com|grubhub\.com|postmates\.com|tiktok\.com|citysearch\.com|groupon\.com|hub\.biz|findmeglutenfree\.com|reddit\.com)$/i;

// Hosts that serve many unrelated businesses. Their registrable domain is not a brand, so the
// site_key keeps the subdomain and first path segment instead.
const MULTI_TENANT =
  /(^|\.)(singleplatform\.com|square\.site|squareup\.com|toasttab\.com|clover\.com|snackpass\.co|chownow\.com|wixsite\.com|godaddysites\.com|business\.site|order\.online|popmenu\.com|slicelife\.com|kwickmenu\.com|bentoboxsite\.com|github\.io|sites\.google\.com)$/i;

export function normalizeWebsite(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s.replace(/^\/+/, "")}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function isSocialOrAggregator(url: string): boolean {
  const u = new URL(url);
  if (u.hostname.endsWith("google.com") && u.pathname.startsWith("/maps")) return true;
  return SOCIAL_OR_AGGREGATOR.test(u.hostname);
}

// Registrable domain for ordinary sites (all Chipotle locations share "chipotle.com"); host + full
// path for social/aggregator links ("yelp.com/biz/<name>"); host + first path segment for
// multi-tenant hosts. Unrelated businesses never share a key.
export function siteKey(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  // University sites host many separate eateries (dining.berkeley.edu/campus-restaurants/browns/),
  // each with its own menu pages, so the page path identifies the place.
  if (isSocialOrAggregator(url) || host.endsWith(".edu")) {
    const path = u.pathname.toLowerCase().replace(/\/+$/, "");
    return `${host}${path}`;
  }
  if (MULTI_TENANT.test(host)) {
    const first = u.pathname.split("/").filter(Boolean)[0];
    return first ? `${host}/${first.toLowerCase()}` : host;
  }
  const info = parse(host);
  if (info.isIp) return host;
  return getDomain(host) ?? host;
}
