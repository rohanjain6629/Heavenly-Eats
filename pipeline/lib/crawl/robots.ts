// robots.txt per RFC 9309: the group matching our product token (else "*"), longest match wins,
// ties go to allow, `*` wildcard and `$` end anchor.

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export const ALLOW_ALL: RobotsRules = { allow: [], disallow: [] };
export const DISALLOW_ALL: RobotsRules = { allow: [], disallow: ["/"] };

export function productToken(userAgent: string): string {
  return userAgent.split(/[/\s]/)[0];
}

export function parseRobots(txt: string, token: string): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let current: { agents: string[]; rules: RobotsRules } | null = null;
  let lastWasAgent = false;

  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === "allow" && value) current.rules.allow.push(value);
    if (field === "disallow" && value) current.rules.disallow.push(value);
  }

  const t = token.toLowerCase();
  const pick = (pred: (a: string) => boolean) => groups.filter((g) => g.agents.some(pred));
  const matched = pick((a) => a !== "*" && t.includes(a));
  const chosen = matched.length ? matched : pick((a) => a === "*");
  return {
    allow: chosen.flatMap((g) => g.rules.allow),
    disallow: chosen.flatMap((g) => g.rules.disallow),
  };
}

function patternToRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

function longestMatch(patterns: string[], path: string): number {
  let best = -1;
  for (const p of patterns) if (patternToRegex(p).test(path) && p.length > best) best = p.length;
  return best;
}

// `pathAndQuery` is the URL's path plus its query string, e.g. "/menu?lang=en".
export function isAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  if (pathAndQuery === "/robots.txt") return true;
  const allow = longestMatch(rules.allow, pathAndQuery);
  const disallow = longestMatch(rules.disallow, pathAndQuery);
  return disallow < 0 || allow >= disallow;
}

// 2xx → parse; 4xx (incl. 404) → allow all; 5xx, timeout or network error → disallow all.
export function rulesFromResponse(status: number | null, body: string, token: string): RobotsRules {
  if (status === null || status >= 500) return DISALLOW_ALL;
  if (status >= 400) return ALLOW_ALL;
  return parseRobots(body, token);
}
