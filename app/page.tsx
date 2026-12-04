"use client";

import { useEffect, useRef, useState } from "react";
import { parsePdf, type ParseProgress } from "@/lib/parsePdf";
import { loadDictionary, repairLigatures } from "@/lib/repair";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";
import { toSql } from "@/lib/toSql";
import type { BookJson } from "@/lib/types";

const BATCH_SIZE = 40;
const MAX_FILES = 50;

type Status = "waiting" | "parsing" | "ready" | "sending" | "sent" | "error";

type Item = {
  id: string;
  file: File;
  language: LanguageCode;
  status: Status;
  progress: string;
  result?: BookJson;
  error?: string;
};

const STATUS_LABEL: Record<Status, string> = {
  waiting: "Sırada",
  parsing: "Çevriliyor",
  ready: "Hazır",
  sending: "Gönderiliyor",
  sent: "Supabase'de",
  error: "Hata",
};

const STATUS_COLOR: Record<Status, string> = {
  waiting: "#888",
  parsing: "#2563eb",
  ready: "#16a34a",
  sending: "#2563eb",
  sent: "#15803d",
  error: "#dc2626",
};

const btn: React.CSSProperties = {
  padding: "10px 16px",
  border: 0,
  borderRadius: 8,
  background: "#111",
  color: "#fff",
  cursor: "pointer",
};

const smallBtn: React.CSSProperties = { ...btn, padding: "4px 10px", fontSize: 12 };

function progressText(p: ParseProgress) {
  if (p.stage === "ocr") return `OCR: sayfa ${p.done}/${p.total}`;
  if (p.stage === "repair") return "Kelimeler düzeltiliyor…";
  return `${p.done}/${p.total} sayfa`;
}

function download(data: BookJson, format: "json" | "sql") {
  const text = format === "json" ? JSON.stringify(data, null, 2) : toSql(data);
  const blob = new Blob([text], { type: format === "json" ? "application/json" : "application/sql" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = data.book.file_name.replace(/\.(pdf|json)$/i, "") + "." + format;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function readJson(file: File, language: LanguageCode): Promise<BookJson & { fixedWords: number }> {
  const json = JSON.parse(await file.text()) as BookJson;
  if (!json.book || !Array.isArray(json.pages)) throw new Error("Bu JSON bu sitenin formatında değil.");
  const repaired = repairLigatures(json.pages.map((p) => p.content), await loadDictionary(language));
  json.pages.forEach((p, i) => {
    p.content = repaired.texts[i];
    p.char_count = repaired.texts[i].length;
  });
  json.book.language = json.book.language ?? language;
  return { ...json, fixedWords: repaired.fixed };
}

export default function Home() {
  const [items, setItems] = useState<Item[]>([]);
  const [language, setLanguage] = useState<LanguageCode>("en");
  const [ocr, setOcr] = useState(true);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const parsingRef = useRef(false);
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;

  function update(id: string, patch: Partial<Item>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const room = MAX_FILES - itemsRef.current.length;
    const files = Array.from(list).filter((f) => /\.(pdf|json)$/i.test(f.name));
    if (files.length > room) setNotice(`En fazla ${MAX_FILES} dosya. İlk ${Math.max(room, 0)} tanesi eklendi.`);
    else setNotice("");
    const added: Item[] = files.slice(0, Math.max(room, 0)).map((file) => ({
      id: crypto.randomUUID(),
      file,
      language,
      status: "waiting",
      progress: "",
    }));
    setItems((prev) => [...prev, ...added]);
  }

  useEffect(() => {
    if (parsingRef.current) return;
    const next = items.find((it) => it.status === "waiting");
    if (!next) return;
    parsingRef.current = true;
    update(next.id, { status: "parsing", progress: "Başlıyor…" });

    const job = next.file.name.toLowerCase().endsWith(".json")
      ? readJson(next.file, next.language)
      : parsePdf(next.file, {
          language: next.language,
          ocr,
          onProgress: (p) => update(next.id, { progress: progressText(p) }),
        });

    job
      .then(({ fixedWords, ...result }) =>
        update(next.id, {
          status: "ready",
          result,
          progress: `${result.pages.length} sayfa metin` + (fixedWords ? `, ${fixedWords} bozuk kelime düzeltildi` : ""),
        })
      )
      .catch((e) => update(next.id, { status: "error", error: e.message, progress: "" }))
      .finally(() => {
        parsingRef.current = false;
        setItems((prev) => [...prev]);
      });
  }, [items, ocr]);

  async function post(body: unknown) {
    const res = await fetch("/api/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      window.location.href = "/login";
      throw new Error("Giriş gerekli");
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? res.statusText);
    return data;
  }

  async function sendAll() {
    setSending(true);
    try {
      for (const it of itemsRef.current.filter((i) => i.status === "ready" && i.result)) {
        const { book, pages } = it.result!;
        update(it.id, { status: "sending", progress: "Kitap kaydı…", error: undefined });
        try {
          const { id, existed } = await post({ action: "create_book", book });
          for (let i = 0; i < pages.length; i += BATCH_SIZE) {
            await post({ action: "insert_pages", book_id: id, pages: pages.slice(i, i + BATCH_SIZE) });
            update(it.id, { progress: `${Math.min(i + BATCH_SIZE, pages.length)}/${pages.length} sayfa gönderildi` });
          }
          update(it.id, { status: "sent", progress: existed ? "Zaten vardı, sayfalar güncellendi" : "Tamamlandı" });
        } catch (e: any) {
          update(it.id, { status: "error", error: e.message, progress: "" });
          if (e.message === "Giriş gerekli") break;
        }
      }
    } finally {
      setSending(false);
    }
  }

  const readyCount = items.filter((i) => i.status === "ready").length;
  const parsingActive = items.some((i) => i.status === "waiting" || i.status === "parsing");

  return (
    <main style={{ maxWidth: 980, margin: "40px auto", padding: 24, background: "#fff", borderRadius: 12 }}>
      <h1 style={{ marginTop: 0 }}>PDF → JSON → Supabase</h1>

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 16 }}>
        <label>
          Dil:{" "}
          <select value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} style={{ padding: 6 }}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} /> Taranmış sayfalara OCR
        </label>
        <input
          type="file"
          multiple
          accept="application/pdf,application/json,.pdf,.json"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <p style={{ color: "#666", fontSize: 13, marginTop: 0 }}>
        En fazla {MAX_FILES} PDF/JSON. Seçilen dil, yeni eklenen dosyalara uygulanır. Dosyalar sırayla çevrilir.
      </p>
      {notice && <p style={{ color: "#b45309" }}>{notice}</p>}

      {items.length > 0 && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "16px 0" }}>
            <button style={btn} onClick={sendAll} disabled={sending || readyCount === 0}>
              {sending ? "Gönderiliyor…" : `Hazır olanları Supabase'e gönder (${readyCount})`}
            </button>
            <button
              style={{ ...btn, background: "#666" }}
              disabled={sending || parsingActive}
              onClick={() => setItems((prev) => prev.filter((i) => i.status !== "sent"))}
            >
              Gönderilenleri listeden kaldır
            </button>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "2px solid #eee" }}>
                <th style={{ padding: 8 }}>Dosya</th>
                <th style={{ padding: 8 }}>Dil</th>
                <th style={{ padding: 8 }}>Durum</th>
                <th style={{ padding: 8 }}></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} style={{ borderBottom: "1px solid #f0f0f0" }}>
                  <td style={{ padding: 8, maxWidth: 380 }}>
                    <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {it.result?.book.title ?? it.file.name}
                    </div>
                    <div style={{ color: "#888", fontSize: 12 }}>{it.file.name}</div>
                  </td>
                  <td style={{ padding: 8 }}>
                    <select
                      value={it.language}
                      disabled={it.status !== "waiting" && it.status !== "ready" && it.status !== "error"}
                      onChange={(e) =>
                        update(it.id, {
                          language: e.target.value as LanguageCode,
                          status: "waiting",
                          result: undefined,
                          error: undefined,
                          progress: "",
                        })
                      }
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>{l.label}</option>
                      ))}
                    </select>
                  </td>
                  <td style={{ padding: 8 }}>
                    <span style={{ color: STATUS_COLOR[it.status], fontWeight: 600 }}>
                      {(it.status === "parsing" || it.status === "sending") && "⏳ "}
                      {STATUS_LABEL[it.status]}
                    </span>
                    <div style={{ color: "#666", fontSize: 12 }}>{it.error ?? it.progress}</div>
                  </td>
                  <td style={{ padding: 8, whiteSpace: "nowrap" }}>
                    {it.result && (
                      <>
                        <button style={smallBtn} onClick={() => download(it.result!, "json")}>JSON</button>{" "}
                        <button style={smallBtn} onClick={() => download(it.result!, "sql")}>SQL</button>{" "}
                      </>
                    )}
                    {it.status === "error" && (
                      <button style={smallBtn} onClick={() => update(it.id, { status: it.result ? "ready" : "waiting", error: undefined })}>
                        Tekrar dene
                      </button>
                    )}
                    {(it.status === "waiting" || it.status === "ready" || it.status === "error") && (
                      <button
                        style={{ ...smallBtn, background: "#999" }}
                        onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
