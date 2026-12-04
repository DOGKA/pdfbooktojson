import { createClient } from "@supabase/supabase-js";
import { AUTH_COOKIE, isAuthorized } from "@/lib/auth";
import type { BookMeta, BookPage } from "@/lib/types";

export const runtime = "nodejs";

function db() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

function readCookie(req: Request, name: string) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
}

type Body =
  | { action: "check"; file_names: string[] }
  | { action: "create_book"; book: BookMeta; replace?: boolean }
  | { action: "insert_pages"; book_id: string; pages: BookPage[] };

export async function POST(req: Request) {
  if (!(await isAuthorized(readCookie(req, AUTH_COOKIE)))) {
    return Response.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  const body = (await req.json()) as Body;
  const supabase = db();

  if (body.action === "check") {
    const { data, error } = await supabase.from("books").select("file_name").in("file_name", body.file_names);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ existing: data.map((b) => b.file_name) });
  }

  if (body.action === "create_book") {
    const { data: existing } = await supabase
      .from("books")
      .select("id")
      .eq("file_name", body.book.file_name)
      .limit(1);
    if (existing?.length) {
      if (!body.replace) return Response.json({ existed: true });
      const { error } = await supabase.from("books").delete().eq("file_name", body.book.file_name);
      if (error) return Response.json({ error: error.message }, { status: 500 });
    }

    const { data, error } = await supabase.from("books").insert(body.book).select("id").single();
    if (error?.code === "23505") return Response.json({ existed: true });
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
