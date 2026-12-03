// PDF menus (CLAUDE.md §4.2 step 8): text PDFs via pdf-parse; <100 chars/page = scanned → vision.
// pdf-parse 1.x is pinned; import the lib file directly (its index runs a debug self-test).
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { collapseText } from "./clean";

export const SCANNED_CHARS_PER_PAGE = 100;
export const MAX_VISION_PDF_PAGES = 10;

export interface PdfResult {
  scanned: boolean;
  pages: number;
  text: string;
}

export async function readPdf(bytes: Buffer): Promise<PdfResult> {
  // pdf.js 1.10 reads the Buffer's underlying ArrayBuffer and ignores its byteOffset. Small Buffers
  // share Node's pool, so it would parse the wrong bytes ("bad XRef entry"); hand it its own copy.
  const parsed = await pdfParse(new Uint8Array(bytes) as unknown as Buffer);
  const text = collapseText(parsed.text ?? "");
  const pages = Math.max(1, parsed.numpages ?? 1);
  return { scanned: text.length / pages < SCANNED_CHARS_PER_PAGE, pages, text };
}

export function isPdf(contentType: string, url: string, body: Buffer): boolean {
  return contentType.includes("application/pdf") || /\.pdf(\?|$)/i.test(url) || body.subarray(0, 5).toString("latin1") === "%PDF-";
}
