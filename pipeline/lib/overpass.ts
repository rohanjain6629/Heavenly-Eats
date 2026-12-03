// Overpass fetch with endpoint failover and backoff (CLAUDE.md §4.1).
import type { OverpassResponse } from "./osm";

export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const RETRYABLE = new Set([429, 502, 504]);
const TRIES_PER_ENDPOINT = 3;

export interface FetchOverpassOptions {
  userAgent: string;
  endpoints?: string[];
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  baseDelayMs?: number;
  log?: (msg: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function fetchOverpass(query: string, opts: FetchOverpassOptions): Promise<OverpassResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const baseDelay = opts.baseDelayMs ?? 2000;
  const log = opts.log ?? (() => {});
  const errors: string[] = [];

  for (const endpoint of opts.endpoints ?? OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < TRIES_PER_ENDPOINT; attempt++) {
      let retryable = true;
      try {
        const res = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "User-Agent": opts.userAgent, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: query }).toString(),
          signal: AbortSignal.timeout(180_000),
        });
        if (res.ok) {
          const json = (await res.json()) as OverpassResponse;
          // Overpass reports query timeouts and memory errors as a 200 with a remark.
          if (json.remark && /error|timed out|timeout/i.test(json.remark)) throw new Error(`remark: ${json.remark}`);
          return json;
        }
        retryable = RETRYABLE.has(res.status);
        throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        const msg = `${endpoint} try ${attempt + 1}: ${(err as Error).message}`;
        errors.push(msg);
        log(msg);
        if (!retryable) break;
        if (attempt < TRIES_PER_ENDPOINT - 1) await sleep(baseDelay * 2 ** attempt);
      }
    }
  }
  throw new Error(`All Overpass endpoints failed:\n${errors.join("\n")}`);
}
