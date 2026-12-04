import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { BookMeta, BookPage } from "@/lib/types";

export const runtime = "nodejs";

const COOKIE = "upload_auth";
const ONE_YEAR = 60 * 60 * 24 * 365;

function db() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

function token(password: string) {
  return createHash("sha256").update(`pdf-to-json:${password}`).digest("hex");
}

function readCookie(req: Request, name: string) {
  const match = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match?.[1];
}

function hasValidCookie(req: Request) {
  const password = process.env.UPLOAD_PASSWORD;
  return !password || readCookie(req, COOKIE) === token(password);
}

function authCookieHeader() {
  return `${COOKIE}=${token(process.env.UPLOAD_PASSWORD!)}; Path=/; Max-Age=${ONE_YEAR}; HttpOnly; Secure; SameSite=Lax`;
}

type Body =
  | { action: "create_book"; book: BookMeta }
  | { action: "insert_pages"; book_id: string; pages: BookPage[] };

export async function GET(req: Request) {
  return Response.json({ authorized: hasValidCookie(req) });
}

export async function POST(req: Request) {
  const password = process.env.UPLOAD_PASSWORD;
  const viaHeader = !!password && req.headers.get("x-upload-password") === password;
  if (!hasValidCookie(req) && !viaHeader) {
    return Response.json({ error: "Şifre hatalı" }, { status: 401 });
  }
  const headers: HeadersInit = viaHeader ? { "set-cookie": authCookieHeader() } : {};

  const body = (await req.json()) as Body;
  const supabase = db();

  if (body.action === "create_book") {
    const { data, error } = await supabase.from("books").insert(body.book).select("id").single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ id: data.id }, { headers });
  }

  if (body.action === "insert_pages") {
    const rows = body.pages.map((p) => ({ ...p, book_id: body.book_id }));
    const { error } = await supabase
      .from("book_pages")
      .upsert(rows, { onConflict: "book_id,page_number" });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ inserted: rows.length }, { headers });
  }

  return Response.json({ error: "Geçersiz istek" }, { status: 400 });
}
