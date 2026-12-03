// pdf-parse 1.x is imported via its lib file (see pipeline/lib/crawl/pdf.ts); reuse the package's types.
declare module "pdf-parse/lib/pdf-parse.js" {
  import pdfParse from "pdf-parse";
  export default pdfParse;
}
