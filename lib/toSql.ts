import type { BookJson } from "./types";

function lit(v: string | number | null): string {
  if (v === null) return "null";
  if (typeof v === "number") return String(v);
  return "'" + v.replace(/\u0000/g, "").replace(/'/g, "''") + "'";
}

export function toSql({ book, pages }: BookJson): string {
  const values = pages
    .map((p) => `  (${lit(p.page_number)}, ${lit(p.chapter)}, ${lit(p.content)}, ${lit(p.char_count)})`)
    .join(",\n");

  return `with b as (
  insert into books (title, author, file_name, page_count)
  values (${lit(book.title)}, ${lit(book.author)}, ${lit(book.file_name)}, ${lit(book.page_count)})
  returning id
)
insert into book_pages (book_id, page_number, chapter, content, char_count)
select b.id, v.page_number, v.chapter, v.content, v.char_count
from b, (values
${values}
) as v(page_number, chapter, content, char_count);
`;
}
