"use client";

import { useEffect, useState } from "react";
import { parsePdf } from "@/lib/parsePdf";
import { toSql } from "@/lib/toSql";
import type { BookJson } from "@/lib/types";

const BATCH_SIZE = 40;

const btn: React.CSSProperties = {
  padding: "10px 16px",
  border: 0,
  borderRadius: 8,
  background: "#111",
  color: "#fff",
  cursor: "pointer",
};

export default function Home() {
  const [result, setResult] = useState<BookJson | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [authorized, setAuthorized] = useState(true);

  useEffect(() => {
    fetch("/api/import")
      .then((r) => r.json())
      .then((d) => setAuthorized(!!d.authorized))
      .catch(() => {});
  }, []);

  async function handleFile(file: File) {
    setBusy(true);
    setResult(null);
    try {
      if (file.name.toLowerCase().endsWith(".json")) {
        const json = JSON.parse(await file.text()) as BookJson;
        if (!json.book || !Array.isArray(json.pages)) throw new Error("Bu JSON bu sitenin formatında değil.");
        setResult(json);
        setStatus(`JSON yüklendi: ${json.pages.length} sayfa.`);
        return;
      }
      const json = await parsePdf(file, (d, t) => setStatus(`Okunuyor: ${d}/${t} sayfa`));
      setResult(json);
      setStatus(`Hazır: ${json.pages.length} sayfa metin çıkarıldı.`);
    } catch (e: any) {
      setStatus(`Hata: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  function download(data: BookJson, format: "json" | "sql") {
    const text = format === "json" ? JSON.stringify(data, null, 2) : toSql(data);
    const blob = new Blob([text], { type: format === "json" ? "application/json" : "application/sql" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = data.book.file_name.replace(/\.pdf$/i, "") + "." + format;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function post(body: unknown) {
    const res = await fetch("/api/import", {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-password": password },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (res.status === 401) setAuthorized(false);
    if (!res.ok) throw new Error(data.error ?? res.statusText);
    setAuthorized(true);
    return data;
  }

  async function sendToSupabase() {
    if (!result) return;
    setBusy(true);
    try {
      const { id } = await post({ action: "create_book", book: result.book });
      for (let i = 0; i < result.pages.length; i += BATCH_SIZE) {
        await post({ action: "insert_pages", book_id: id, pages: result.pages.slice(i, i + BATCH_SIZE) });
        setStatus(`Supabase'e yazılıyor: ${Math.min(i + BATCH_SIZE, result.pages.length)}/${result.pages.length}`);
      }
      setStatus(`Tamamlandı. book_id: ${id}`);
    } catch (e: any) {
      setStatus(`Hata: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 820, margin: "40px auto", padding: 24, background: "#fff", borderRadius: 12 }}>
      <h1 style={{ marginTop: 0 }}>PDF → JSON → Supabase</h1>

      <input
        type="file"
        accept="application/pdf,application/json,.json"
        disabled={busy}
        onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
      />

      <p style={{ color: "#555" }}>{status}</p>

      {result && (
        <>
          <p>
            <b>{result.book.title}</b>
            {result.book.author && ` — ${result.book.author}`} · {result.book.page_count} sayfa
          </p>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            <button style={btn} onClick={() => download(result, "json")} disabled={busy}>JSON indir</button>
            <button style={btn} onClick={() => download(result, "sql")} disabled={busy}>SQL indir</button>
            {!authorized && (
              <input
                type="password"
                placeholder="Yükleme şifresi"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ padding: 8, borderRadius: 8, border: "1px solid #ccc" }}
              />
            )}
            <button style={btn} onClick={sendToSupabase} disabled={busy}>Supabase'e gönder</button>
          </div>

          <pre style={{ background: "#0f172a", color: "#e2e8f0", padding: 16, borderRadius: 8, maxHeight: 420, overflow: "auto", fontSize: 12 }}>
            {JSON.stringify({ book: result.book, pages: result.pages.slice(0, 3) }, null, 2)}
            {result.pages.length > 3 && `\n... +${result.pages.length - 3} sayfa daha`}
          </pre>
        </>
      )}
    </main>
  );
}
