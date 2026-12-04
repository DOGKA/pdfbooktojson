import type { BookJson, BookPage } from "./types";

type OutlineEntry = { title: string; depth: number; pageIndex: number };

function cleanText(raw: string): string {
  return raw
    .replace(/(\p{L})\s?-\s*\n\s*(\p{L})/gu, "$1$2")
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

export async function parsePdf(
  file: File,
  onProgress?: (done: number, total: number) => void
): Promise<BookJson> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();

  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const meta: any = (await pdf.getMetadata().catch(() => null))?.info ?? {};
  const outline = await flattenOutline(pdf);

  const pages: BookPage[] = [];
  const stack: string[] = [];
  let outlineCursor = 0;

  for (let i = 1; i <= pdf.numPages; i++) {
    while (outlineCursor < outline.length && outline[outlineCursor].pageIndex <= i - 1) {
      const { title, depth } = outline[outlineCursor++];
      stack.length = depth;
      stack[depth] = title;
    }

    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const raw = tc.items
      .map((it: any) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
      .join("");
    const content = cleanText(raw);

    if (content) {
      pages.push({
        page_number: i,
        chapter: stack.length ? stack.filter(Boolean).join(" > ") : null,
        content,
        char_count: content.length,
      });
    }
    page.cleanup();
    onProgress?.(i, pdf.numPages);
  }

  return {
    book: {
      title: (meta.Title as string)?.trim() || file.name.replace(/\.pdf$/i, ""),
      author: (meta.Author as string)?.trim() || null,
      file_name: file.name,
      page_count: pdf.numPages,
    },
    pages,
  };
}
