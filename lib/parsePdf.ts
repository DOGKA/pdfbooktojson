import type { BookJson, BookPage } from "./types";
import { LANGUAGES, type LanguageCode } from "./languages";
import { loadDictionary, repairLigatures } from "./repair";

type OutlineEntry = { title: string; depth: number; pageIndex: number };

export type ParseProgress = { stage: "text" | "ocr" | "repair"; done: number; total: number };

const OCR_MIN_CHARS = 20;

export function cleanText(raw: string): string {
  return raw
    .replace(/[\uFB00-\uFB06]/g, (c) => c.normalize("NFKC"))
    .replace(/\u00ad/g, "")
    .replace(/(\p{L})\s?-\s*\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/\s*\n\s*/g, " ")
    .replace(/[ \t\u00a0]+/g, " ")
    .trim();
}

async function flattenOutline(pdf: any): Promise<OutlineEntry[]> {
  const outline = await pdf.getOutline();
  if (!outline) return [];
  const result: OutlineEntry[] = [];

  async function walk(items: any[], depth: number) {
    for (const item of items) {
      try {
        const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
        if (dest?.[0]) {
          const pageIndex = typeof dest[0] === "number" ? dest[0] : await pdf.getPageIndex(dest[0]);
          result.push({ title: item.title.replace(/\s+/g, " ").trim(), depth, pageIndex });
        }
      } catch {}
      if (item.items?.length) await walk(item.items, depth + 1);
    }
  }

  await walk(outline, 0);
  return result.sort((a, b) => a.pageIndex - b.pageIndex);
}

async function ocrPage(page: any, worker: any): Promise<string> {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvas, viewport }).promise;
  const { data } = await worker.recognize(canvas);
  canvas.width = canvas.height = 0;
  return data.text ?? "";
}

export async function parsePdf(
  file: File,
  opts: { language: LanguageCode; ocr: boolean; onProgress?: (p: ParseProgress) => void }
): Promise<BookJson & { fixedWords: number }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();

  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const meta: any = (await pdf.getMetadata().catch(() => null))?.info ?? {};
  const outline = await flattenOutline(pdf);
  const ocrLang = opts.ocr ? LANGUAGES.find((l) => l.code === opts.language)?.ocr : null;
  let ocrWorker: any = null;

  const pages: BookPage[] = [];
  const stack: string[] = [];
  let outlineCursor = 0;

  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      while (outlineCursor < outline.length && outline[outlineCursor].pageIndex <= i - 1) {
        const { title, depth } = outline[outlineCursor++];
        stack.length = depth;
        stack[depth] = title;
      }

      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let content = cleanText(
        tc.items.map((it: any) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("")
      );

      if (content.length < OCR_MIN_CHARS && ocrLang) {
        opts.onProgress?.({ stage: "ocr", done: i, total: pdf.numPages });
        if (!ocrWorker) {
          const { createWorker } = await import("tesseract.js");
          ocrWorker = await createWorker(ocrLang);
        }
        const ocrText = cleanText(await ocrPage(page, ocrWorker));
        if (ocrText.length > content.length) content = ocrText;
      }

      if (content) {
        pages.push({
          page_number: i,
          chapter: stack.length ? stack.filter(Boolean).join(" > ") : null,
          content,
          char_count: content.length,
        });
      }
      page.cleanup();
      opts.onProgress?.({ stage: "text", done: i, total: pdf.numPages });
    }
  } finally {
    await ocrWorker?.terminate();
    await loadingTask.destroy();
  }

  opts.onProgress?.({ stage: "repair", done: 0, total: 1 });
  const repaired = repairLigatures(
    pages.map((p) => p.content),
    await loadDictionary(opts.language)
  );
  repaired.texts.forEach((content, i) => {
    pages[i].content = content;
    pages[i].char_count = content.length;
  });

  return {
    fixedWords: repaired.fixed,
    book: {
      title: (meta.Title as string)?.trim() || file.name.replace(/\.pdf$/i, ""),
      author: (meta.Author as string)?.trim() || null,
      file_name: file.name,
      page_count: pageCount,
      language: opts.language,
    },
    pages,
  };
}
