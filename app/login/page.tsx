"use client";

import { useState } from "react";

export default function Login() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      window.location.href = "/";
      return;
    }
    setError((await res.json().catch(() => ({}))).error ?? "Giriş başarısız");
    setBusy(false);
  }

  return (
    <main style={{ maxWidth: 360, margin: "120px auto", padding: 24, background: "#fff", borderRadius: 12 }}>
      <h1 style={{ marginTop: 0, fontSize: 22 }}>PDF → JSON → Supabase</h1>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          placeholder="Şifre"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ padding: 10, borderRadius: 8, border: "1px solid #ccc" }}
        />
        <button
          type="submit"
          disabled={busy || !password}
          style={{ padding: "10px 16px", border: 0, borderRadius: 8, background: "#111", color: "#fff", cursor: "pointer" }}
        >
          {busy ? "Kontrol ediliyor…" : "Giriş"}
        </button>
        {error && <p style={{ color: "#dc2626", margin: 0 }}>{error}</p>}
      </form>
    </main>
  );
}
