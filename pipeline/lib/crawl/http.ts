// Polite HTTP layer for the crawler (CLAUDE.md §4.2 steps 2, 3, 9, 10): robots.txt, manual redirects
// (≤5, robots re-checked on every hop), size limits, TLS/bot-challenge detection, a disk cache with
// conditional GETs, CRAWL_DELAY_MS per host and at most 4 requests in flight.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isAllowed, productToken, rulesFromResponse, type RobotsRules } from "./robots";

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 5;
export const MAX_HTML_BYTES = 3 * 1024 * 1024;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const CACHE_FRESH_DAYS = 14;
export const BLOCKED_RETRY_DAYS = 14;
export const MAX_IN_FLIGHT = 4;

const DAY_MS = 86_400_000;

export type FetchOutcome =
  | {
      kind: "ok";
      url: string; // final URL after redirects
      status: number;
      contentType: string;
      body: Buffer;
      lastModified: string | null;
      fetchedAt: string;
      cache: "network" | "304" | "run";
    }
  | { kind: "robots_disallowed" | "blocked" | "tls_error" | "http_error" | "error"; url: string; detail: string; status?: number };

interface Sidecar {
  url: string;
  final_url: string;
  fetched_at: string;
  status: number;
  content_type: string;
  etag: string | null;
  last_modified: string | null;
  blocked_at?: string;
}

export function normalizeUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  return u.toString();
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// A cached response's bytes and content type, without a Fetcher (the extractor reads vision docs this way).
export function readCachedResponse(cacheDir: string, url: string): { body: Buffer; contentType: string } | null {
  const key = sha256(normalizeUrl(url));
  const body = join(cacheDir, `${key}.body`);
  const meta = join(cacheDir, `${key}.json`);
  if (!existsSync(body)) return null;
  const sidecar = existsSync(meta) ? (JSON.parse(readFileSync(meta, "utf8")) as Sidecar) : null;
  return { body: readFileSync(body), contentType: sidecar?.content_type ?? "" };
}

class Semaphore {
  private waiting: (() => void)[] = [];
  constructor(private free: number) {}
  async acquire(): Promise<void> {
    if (this.free > 0) {
      this.free--;
      return;
    }
    await new Promise<void>((r) => this.waiting.push(r));
  }
  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free++;
  }
}

// One request at a time per host, CRAWL_DELAY_MS apart.
class HostScheduler {
  private tails = new Map<string, Promise<void>>();
  private last = new Map<string, number>();
  constructor(
    private delayMs: number,
    private sleep: (ms: number) => Promise<void>,
    private clock: () => number,
  ) {}

  async run<T>(host: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(host) ?? Promise.resolve();
    let release!: () => void;
    this.tails.set(host, new Promise<void>((r) => (release = r)));
    await prev;
    const wait = (this.last.get(host) ?? -Infinity) + this.delayMs - this.clock();
    if (wait > 0) await this.sleep(wait);
    try {
      return await fn();
    } finally {
      this.last.set(host, this.clock());
      release();
    }
  }
}

const TLS_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_NOT_YET_VALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "EPROTO",
]);

function errorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string; cause?: { code?: string } } };
  return e?.cause?.code ?? e?.cause?.cause?.code ?? e?.code;
}

export function isTlsError(err: unknown): boolean {
  const code = errorCode(err);
  if (code && TLS_CODES.has(code)) return true;
  const msg = String((err as { cause?: { message?: string } })?.cause?.message ?? (err as Error)?.message ?? "");
  return /certificate|ssl|tls/i.test(msg);
}

export function isBotChallenge(status: number, headers: Headers, body: string): boolean {
  if ((status === 403 || status === 503) && headers.has("cf-mitigated")) return true;
  return /<title>\s*Just a moment\.{0,3}\s*<\/title>/i.test(body) || (status >= 400 && /Just a moment\.\.\./.test(body));
}

async function readLimited(res: Response, maxBytes: number): Promise<Buffer | null> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export interface FetcherOptions {
  userAgent: string;
  cacheDir: string;
  delayMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}

export interface FetchStats {
  network: number;
  notModified: number;
  runCache: number;
  robotsFetches: number;
}

export class Fetcher {
  readonly stats: FetchStats = { network: 0, notModified: 0, runCache: 0, robotsFetches: 0 };
  private fetchImpl: typeof fetch;
  private clock: () => number;
  private hosts: HostScheduler;
  private inFlight = new Semaphore(MAX_IN_FLIGHT);
  private robots = new Map<string, Promise<RobotsRules>>();
  private runCache = new Map<string, FetchOutcome>();
  private token: string;

  constructor(private opts: FetcherOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.clock = opts.clock ?? Date.now;
    const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.hosts = new HostScheduler(opts.delayMs, sleep, this.clock);
    this.token = productToken(opts.userAgent);
    mkdirSync(opts.cacheDir, { recursive: true });
  }

  // Wraps any request to a host (fetch or a Playwright render) in the politeness rules.
  async polite<T>(url: string, fn: () => Promise<T>): Promise<T> {
    return this.hosts.run(new URL(url).host, async () => {
      await this.inFlight.acquire();
      try {
        return await fn();
      } finally {
        this.inFlight.release();
      }
    });
  }

  async allowed(url: string): Promise<boolean> {
    const u = new URL(url);
    let rules = this.robots.get(u.origin);
    if (!rules) {
      rules = this.fetchRobots(u.origin);
      this.robots.set(u.origin, rules);
    }
    return isAllowed(await rules, u.pathname + u.search);
  }

  private async fetchRobots(origin: string): Promise<RobotsRules> {
    this.stats.robotsFetches++;
    try {
      const res = await this.polite(origin, () =>
        this.fetchImpl(`${origin}/robots.txt`, {
          headers: { "User-Agent": this.opts.userAgent },
          redirect: "follow",
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        }),
      );
      const body = res.ok ? ((await readLimited(res, 512 * 1024))?.toString("utf8") ?? "") : "";
      return rulesFromResponse(res.status, body, this.token);
    } catch {
      return rulesFromResponse(null, "", this.token);
    }
  }

  private paths(url: string) {
    const key = sha256(normalizeUrl(url));
    return { body: join(this.opts.cacheDir, `${key}.body`), meta: join(this.opts.cacheDir, `${key}.json`) };
  }

  private readSidecar(url: string): Sidecar | null {
    const p = this.paths(url).meta;
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Sidecar) : null;
  }

  // Raw bytes of a cached response (for vision docs read in M4).
  cachedBody(url: string): Buffer | null {
    return readCachedResponse(this.opts.cacheDir, url)?.body ?? null;
  }

  async get(url: string, maxBytes = MAX_HTML_BYTES): Promise<FetchOutcome> {
    const key = normalizeUrl(url);
    const memo = this.runCache.get(key);
    if (memo) {
      this.stats.runCache++;
      return memo.kind === "ok" ? { ...memo, cache: "run" } : memo;
    }
    const outcome = await this.fetchFresh(key, maxBytes);
    this.runCache.set(key, outcome);
    if (outcome.kind === "ok") this.runCache.set(normalizeUrl(outcome.url), outcome);
    return outcome;
  }

  private async fetchFresh(startUrl: string, maxBytes: number): Promise<FetchOutcome> {
    const now = this.clock();
    const prior = this.readSidecar(startUrl);
    if (prior?.blocked_at && now - Date.parse(prior.blocked_at) < BLOCKED_RETRY_DAYS * DAY_MS) {
      return { kind: "blocked", url: startUrl, detail: `bot challenge on ${prior.blocked_at.slice(0, 10)}; retry after 14 days` };
    }
    const fresh = prior && !prior.blocked_at && now - Date.parse(prior.fetched_at) < CACHE_FRESH_DAYS * DAY_MS;
    const cachedBody = fresh ? this.cachedBody(startUrl) : null;

    let url = startUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await this.allowed(url))) return { kind: "robots_disallowed", url, detail: "robots.txt disallows this path" };

      const headers: Record<string, string> = { "User-Agent": this.opts.userAgent, Accept: "text/html,application/pdf,*/*;q=0.8" };
      if (hop === 0 && prior && cachedBody) {
        if (prior.etag) headers["If-None-Match"] = prior.etag;
        if (prior.last_modified) headers["If-Modified-Since"] = prior.last_modified;
      }

      let res: Response;
      try {
        res = await this.polite(url, () =>
          this.fetchImpl(url, { headers, redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
        );
      } catch (err) {
        if (isTlsError(err)) return { kind: "tls_error", url, detail: errorCode(err) ?? String((err as Error).message) };
        return { kind: "error", url, detail: errorCode(err) ?? String((err as Error).message) };
      }

      if (res.status === 304 && prior && cachedBody) {
        this.stats.notModified++;
        return {
          kind: "ok",
          url: prior.final_url,
          status: prior.status,
          contentType: prior.content_type,
          body: cachedBody,
          lastModified: prior.last_modified,
          fetchedAt: prior.fetched_at,
          cache: "304",
        };
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location) return { kind: "http_error", url, status: res.status, detail: "redirect without Location" };
        url = normalizeUrl(new URL(location, url).toString());
        continue;
      }

      const contentType = res.headers.get("content-type") ?? "";
      const body = await readLimited(res, maxBytes).catch(() => null);
      if (!body) return { kind: "error", url, status: res.status, detail: `body over ${maxBytes} bytes or unreadable` };
      const text = contentType.includes("pdf") ? "" : body.subarray(0, 200_000).toString("utf8");

      if (isBotChallenge(res.status, res.headers, text)) {
        this.writeCache(startUrl, url, res, contentType, null, new Date(now).toISOString());
        return { kind: "blocked", url, status: res.status, detail: "bot challenge (Cloudflare or similar)" };
      }
      if (!res.ok) return { kind: "http_error", url, status: res.status, detail: `HTTP ${res.status}` };

      this.stats.network++;
      const fetchedAt = new Date(now).toISOString();
      this.writeCache(startUrl, url, res, contentType, body, fetchedAt);
      return {
        kind: "ok",
        url,
        status: res.status,
        contentType,
        body,
        lastModified: res.headers.get("last-modified"),
        fetchedAt,
        cache: "network",
      };
    }
    return { kind: "http_error", url, detail: `more than ${MAX_REDIRECTS} redirects` };
  }

  private writeCache(startUrl: string, finalUrl: string, res: Response, contentType: string, body: Buffer | null, at: string) {
    const p = this.paths(startUrl);
    const sidecar: Sidecar = {
      url: startUrl,
      final_url: finalUrl,
      fetched_at: at,
      status: res.status,
      content_type: contentType,
      etag: res.headers.get("etag"),
      last_modified: res.headers.get("last-modified"),
      ...(body ? {} : { blocked_at: at }),
    };
    // Stored under the requested URL and, after a redirect, under the final URL too: evidence docs
    // record the final URL, and M4 reads vision bytes back by it.
    const targets = [p];
    if (normalizeUrl(finalUrl) !== normalizeUrl(startUrl)) targets.push(this.paths(finalUrl));
    for (const t of targets) {
      if (body) writeFileSync(t.body, body);
      writeFileSync(t.meta, JSON.stringify(sidecar));
    }
  }
}
