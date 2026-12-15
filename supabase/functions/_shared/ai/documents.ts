// Knowledge documents: validation, text extraction, chunking and embeddings.
// Embeddings run inside the Supabase edge runtime (gte-small, 384-d), so no
// school content is sent to a third party for indexing.
import { unzipSync } from "npm:fflate@0.8.2";
import { AiError } from "./http.ts";

export const ALLOWED_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export type Page = { page: number | null; text: string };

export function extensionOf(fileName: string): string {
  const m = /\.([a-z0-9]{2,5})$/i.exec(fileName);
  return m ? m[1].toLowerCase() : "";
}

/** Checks the file's real bytes, not just its name. */
export function validateFile(fileName: string, bytes: Uint8Array, maxBytes: number): string {
  const ext = extensionOf(fileName);
  const mime = ALLOWED_TYPES[ext];
  if (!mime) throw new AiError("document_invalid", "Only PDF, DOCX, TXT, MD and CSV files can be added to the knowledge base.");
  if (bytes.length === 0) throw new AiError("document_invalid", "The file is empty.");
  if (bytes.length > maxBytes) throw new AiError("document_invalid", `The file is larger than ${(maxBytes / 1048576).toFixed(0)} MB.`);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
  if (ext === "pdf" && !head.startsWith("%PDF-")) throw new AiError("document_invalid", "This file is not a valid PDF.");
  if (ext === "docx" && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new AiError("document_invalid", "This file is not a valid DOCX document.");
  if (["txt", "md", "csv"].includes(ext)) {
    // Reject binaries renamed as text (executables, archives, images).
    const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
    let control = 0;
    for (const b of sample) if (b === 0 || (b < 9) || (b > 13 && b < 32)) control++;
    if (control > sample.length * 0.02) throw new AiError("document_invalid", "This file does not look like a text document.");
  }
  return mime;
}

export async function extractText(fileName: string, bytes: Uint8Array): Promise<Page[]> {
  const ext = extensionOf(fileName);
  if (ext === "pdf") {
    const { getDocumentProxy, extractText: pdfText } = await import("npm:unpdf@1.0.6");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await pdfText(pdf, { mergePages: false });
    return (text as string[]).map((t, i) => ({ page: i + 1, text: normalise(t) })).filter((p) => p.text);
  }
  if (ext === "docx") {
    const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
    const xml = files["word/document.xml"];
    if (!xml) throw new AiError("document_invalid", "The DOCX file has no document body.");
    const body = new TextDecoder().decode(xml)
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    return [{ page: null, text: normalise(body) }].filter((p) => p.text);
  }
  return [{ page: null, text: normalise(new TextDecoder("utf-8", { fatal: false }).decode(bytes)) }].filter((p) => p.text);
}

function normalise(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export type Chunk = { index: number; page: number | null; content: string };

/** ~1,100 character chunks on paragraph/sentence boundaries with ~150 characters of overlap. */
export function chunkPages(pages: Page[], target = 1100, overlap = 150): Chunk[] {
  const chunks: Chunk[] = [];
  for (const page of pages) {
    const paragraphs = page.text.split(/\n{2,}|\n(?=[-•*\d]+[.)]?\s)/).map((p) => p.trim()).filter(Boolean);
    let current = "";
    const push = () => {
      const content = current.trim();
      if (content.length >= 20) chunks.push({ index: chunks.length, page: page.page, content });
      current = content.length > overlap ? content.slice(-overlap).replace(/^\S*\s/, "") : "";
    };
    for (const para of paragraphs) {
      const pieces = para.length > target ? para.split(/(?<=[.!?])\s+/) : [para];
      for (const piece of pieces) {
        if (piece.length > target) {
          for (let i = 0; i < piece.length; i += target - overlap) {
            current += (current ? " " : "") + piece.slice(i, i + target - overlap);
            if (current.length >= target) push();
          }
          continue;
        }
        if (current.length + piece.length + 1 > target && current.length > overlap) push();
        current += (current ? "\n" : "") + piece;
      }
    }
    if (current.trim().length >= 20) chunks.push({ index: chunks.length, page: page.page, content: current.trim() });
  }
  return chunks;
}

// deno-lint-ignore no-explicit-any
declare const Supabase: any;
// deno-lint-ignore no-explicit-any
let session: any = null;

export function embeddingsAvailable(): boolean {
  return typeof Supabase !== "undefined" && !!Supabase?.ai?.Session;
}

export async function embed(text: string): Promise<number[]> {
  if (!embeddingsAvailable()) throw new AiError("service_unavailable", "The embedding runtime is not available in this AI service deployment.", 503);
  session ??= new Supabase.ai.Session("gte-small");
  const output = await session.run(text.slice(0, 2000), { mean_pool: true, normalize: true });
  return Array.from(output as ArrayLike<number>);
}

export function toVectorLiteral(v: number[]): string {
  return "[" + v.map((x) => Number.isFinite(x) ? x.toFixed(6) : "0").join(",") + "]";
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice());
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Number of pages in a PDF (used to keep scanned-PDF reading within model limits). */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const { getDocumentProxy } = await import("npm:unpdf@1.0.6");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  return pdf.numPages;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Splits a model transcription ("<<<PAGE n>>>" markers) into pages. Text before the first marker is page 1. */
export function parseTranscript(transcript: string, pageMarker: RegExp): Page[] {
  const pages: Page[] = [];
  let current: { page: number; lines: string[] } = { page: 1, lines: [] };
  for (const line of transcript.split(/\r?\n/)) {
    const m = pageMarker.exec(line.trim());
    if (m) {
      if (current.lines.length) pages.push({ page: current.page, text: normalise(current.lines.join("\n")) });
      current = { page: Number(m[1]), lines: [] };
    } else current.lines.push(line);
  }
  if (current.lines.length) pages.push({ page: current.page, text: normalise(current.lines.join("\n")) });
  return pages.filter((p) => p.text && !/^\[illegible\]$/i.test(p.text));
}
