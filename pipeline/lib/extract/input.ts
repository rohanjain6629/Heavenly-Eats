// Builds the model input for one restaurant (§4.3): text docs wrapped as <doc> inside
// <untrusted_documents>, vision docs attached as PDF/image blocks, allergen and gluten docs first,
// and whole docs dropped (never cut) once the text budget is spent.
import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { readCachedResponse } from "../crawl/http";

export const TEXT_BUDGET_TOKENS = 30_000;
// Rough token estimates, used for ordering cut-offs and the dry-run cost estimate only.
export const CHARS_PER_TOKEN = 3.5;
export const TOKENS_PER_VISION_PAGE = 1_600;
export const MAX_VISION_PDF_PAGES = 10;
export const MAX_VISION_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

export interface ExtractDoc {
  dbId: number;
  url: string;
  kind: string; // html | rendered_html | pdf_text | pdf_vision | image_vision
  role: string; // menu | allergen | about | catering | other
  text: string;
  textSha256: string;
  fetchedAt: string;
  lastModified: string | null;
  scope: "location" | "brand";
}

export interface LabeledDoc extends ExtractDoc {
  label: string; // "d1", "d2"… as the model sees it
  vision: boolean;
}

export interface BuiltInput {
  content: Anthropic.ContentBlockParam[];
  docs: LabeledDoc[]; // what the model saw
  truncated: boolean;
  skipped: string[]; // why docs were left out
  estInputTokens: number;
}

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

export const isVision = (d: { kind: string }) => d.kind === "pdf_vision" || d.kind === "image_vision";

// input_hash = sha256 of the sorted text_sha256 values (§3).
export function inputHash(docs: readonly ExtractDoc[]): string {
  return sha256(docs.map((d) => d.textSha256).sort().join("\n"));
}

const MENTIONS_GF = /gluten|\bgf\b|celiac|coeliac/i;
const ROLE_ORDER = ["allergen", "menu", "about", "other", "catering"];

function rank(d: ExtractDoc): number {
  if (d.role === "allergen") return 0;
  if (MENTIONS_GF.test(d.text)) return 1;
  const r = ROLE_ORDER.indexOf(d.role);
  return 2 + (r < 0 ? ROLE_ORDER.length : r);
}

// Deterministic: the same doc set always gets the same order and labels.
export function orderDocs(docs: readonly ExtractDoc[]): ExtractDoc[] {
  return [...docs].sort((a, b) => rank(a) - rank(b) || a.url.localeCompare(b.url) || a.dbId - b.dbId);
}

export function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function pdfPageCount(bytes: Buffer): number {
  return bytes.toString("latin1").match(/\/Type\s*\/Page(?!s)/g)?.length ?? 1;
}

// Servers mislabel images (a JPEG sent as image/png gets a 400), so the file's own bytes win.
function sniffImage(b: Buffer): ImageType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

function imageType(contentType: string, url: string, bytes?: Buffer): ImageType | null {
  const sniffed = bytes ? sniffImage(bytes) : null;
  if (sniffed) return sniffed;
  const ct = contentType.split(";")[0].trim().toLowerCase();
  if ((IMAGE_TYPES as readonly string[]).includes(ct)) return ct as ImageType;
  const ext = /\.(jpe?g|png|gif|webp)(\?|$)/i.exec(url)?.[1].toLowerCase();
  if (!ext) return null;
  return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : (`image/${ext}` as ImageType);
}

// The document wrapper tags must not be closable from inside a document.
function neutralize(text: string): string {
  return text.replace(/<\/?(untrusted_documents|doc)\b/gi, (m) => m.replace("<", "‹"));
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Labels are assigned once per restaurant, so a split call (max_tokens) keeps the same doc ids.
export function labelDocs(docs: readonly ExtractDoc[]): LabeledDoc[] {
  return orderDocs(docs).map((d, i) => ({ ...d, label: `d${i + 1}`, vision: isVision(d) }));
}

export function buildInput(labeled: readonly LabeledDoc[], opts: { cacheDir: string; textBudget?: number }): BuiltInput {
  const budget = opts.textBudget ?? TEXT_BUDGET_TOKENS;

  const kept: LabeledDoc[] = [];
  const skipped: string[] = [];
  const textParts: string[] = [];
  const files: Anthropic.ContentBlockParam[] = [];
  let textTokens = 0;
  let visionTokens = 0;
  let images = 0;

  for (const d of labeled) {
    const tag = `<doc id="${d.label}" url="${attr(d.url)}" role="${d.role}"`;
    if (!d.vision) {
      const t = estimateTextTokens(d.text);
      if (textTokens + t > budget) {
        skipped.push(`${d.label} ${d.url}: over the ${budget}-token text budget`);
        continue;
      }
      textTokens += t;
      textParts.push(`${tag}>\n${neutralize(d.text)}\n</doc>`);
      kept.push(d);
      continue;
    }
    const cached = readCachedResponse(opts.cacheDir, d.url);
    if (!cached) {
      skipped.push(`${d.label} ${d.url}: file not in the crawl cache`);
      continue;
    }
    if (d.kind === "pdf_vision") {
      const pages = pdfPageCount(cached.body);
      if (pages > MAX_VISION_PDF_PAGES) {
        skipped.push(`${d.label} ${d.url}: scanned PDF has ${pages} pages (max ${MAX_VISION_PDF_PAGES})`);
        continue;
      }
      visionTokens += pages * TOKENS_PER_VISION_PAGE;
      files.push({ type: "text", text: `Attached file: ${tag} kind="scanned PDF">` });
      files.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: cached.body.toString("base64") },
      });
    } else {
      const media = imageType(cached.contentType, d.url, cached.body);
      if (!media || cached.body.length > MAX_IMAGE_BYTES || images >= MAX_VISION_IMAGES) {
        skipped.push(`${d.label} ${d.url}: image not usable (${media ?? "unknown type"}, ${cached.body.length} bytes)`);
        continue;
      }
      images++;
      visionTokens += TOKENS_PER_VISION_PAGE;
      files.push({ type: "text", text: `Attached file: ${tag} kind="menu image">` });
      files.push({ type: "image", source: { type: "base64", media_type: media, data: cached.body.toString("base64") } });
    }
    kept.push(d);
  }

  const content: Anthropic.ContentBlockParam[] = [
    { type: "text", text: `<untrusted_documents>\n${textParts.join("\n\n")}\n</untrusted_documents>` },
    ...files,
    { type: "text", text: "Record what these documents say about gluten-free food by calling record_gf_facts." },
  ];
  return { content, docs: kept, truncated: skipped.length > 0, skipped, estInputTokens: textTokens + visionTokens };
}

// For a max_tokens stop: split the docs into two halves, each sent as its own call.
export function splitDocs<T>(docs: readonly T[]): [T[], T[]] {
  const mid = Math.ceil(docs.length / 2);
  return [docs.slice(0, mid), docs.slice(mid)];
}
