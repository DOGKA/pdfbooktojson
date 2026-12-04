import { createClient } from "@supabase/supabase-js";
import type { BookMeta, BookPage } from "@/lib/types";

export const runtime = "nodejs";

function db() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

type Body =
  | { action: "create_book"; book: BookMeta }
  | { action: "insert_pages"; book_id: string; pages: BookPage[] };

export async function POST(req: Request) {
  const password = process.env.UPLOAD_PASSWORD;
  if (password && req.headers.get("x-upload-password") !== password) {
    return Response.json({ error: "Yetkisiz" }, { status: 401 });
  }

  const body = (await req.json()) as Body;
  const supabase = db();

  if (body.action === "create_book") {
    const { data, error } = await supabase.from("books").insert(body.book).select("id").single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ id: data.id });
  }

  if (body.action === "insert_pages") {
    const rows = body.pages.map((p) => ({ ...p, book_id: body.book_id }));
    const { error } = await supabase
      .from("book_pages")
      .upsert(rows, { onConflict: "book_id,page_number" });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ inserted: rows.length });
  }

  return Response.json({ error: "Geçersiz istek" }, { status: 400 });
}
