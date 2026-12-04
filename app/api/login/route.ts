import { AUTH_COOKIE, AUTH_MAX_AGE, authToken } from "@/lib/auth";

export async function POST(req: Request) {
  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  const expected = process.env.UPLOAD_PASSWORD;

  if (expected && password !== expected) {
    await new Promise((r) => setTimeout(r, 1000));
    return Response.json({ error: "Şifre hatalı" }, { status: 401 });
  }

  const res = Response.json({ ok: true });
  if (expected) {
    res.headers.set(
      "set-cookie",
      `${AUTH_COOKIE}=${await authToken(expected)}; Path=/; Max-Age=${AUTH_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`
    );
  }
  return res;
}
