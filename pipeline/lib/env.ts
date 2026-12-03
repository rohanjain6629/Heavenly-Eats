import { config } from "dotenv";

export function loadEnv(): void {
  config({ path: [".env.local", ".env"], quiet: true });
}

// The pipeline refuses to run while the User-Agent still has <...> placeholders (§1).
export function requireUserAgent(): string {
  const ua = process.env.CRAWL_USER_AGENT?.trim();
  if (!ua || /<[^>]*>/.test(ua)) {
    throw new Error("Set CRAWL_USER_AGENT in .env.local (replace the <owner>/<repo> and <email> placeholders).");
  }
  return ua;
}

export function argValue(name: string, argv = process.argv.slice(2)): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.slice(name.length + 3);
}

export function hasFlag(name: string, argv = process.argv.slice(2)): boolean {
  return argv.includes(`--${name}`);
}
