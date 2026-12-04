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
    <main className="login">
      <div className="card">
        <div className="logo">PJ</div>
        <h1>PDF → JSON → Supabase</h1>
        <p>Devam etmek için şifreyi gir.</p>
        <form onSubmit={submit}>
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder="Şifre"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button className="btn" type="submit" disabled={busy || !password}>
            {busy ? "Kontrol ediliyor…" : "Giriş yap"}
          </button>
          {error && <div className="error">{error}</div>}
        </form>
      </div>
    </main>
  );
}
