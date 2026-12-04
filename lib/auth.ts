export const AUTH_COOKIE = "upload_auth";
export const AUTH_MAX_AGE = 60 * 60 * 24 * 365;

export async function authToken(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`pdf-to-json:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isAuthorized(cookieValue: string | undefined): Promise<boolean> {
  const password = process.env.UPLOAD_PASSWORD;
  if (!password) return true;
  return !!cookieValue && cookieValue === (await authToken(password));
}
