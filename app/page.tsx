"use client";

import { useEffect, useRef, useState } from "react";
import { parsePdf, type ParseProgress } from "@/lib/parsePdf";
import { loadDictionary, repairLigatures } from "@/lib/repair";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";
import { toSql } from "@/lib/toSql";
import type { BookJson } from "@/lib/types";

const BATCH_SIZE = 40;
const MAX_FILES = 50;

type Status = "waiting" | "parsing" | "ready" | "sending" | "sent" | "skipped" | "error";

type Item = {
  id: string;
  file: File;
  language: LanguageCode;
  status: Status;
  progress: string;
  pct: number;
  inDb?: boolean;
  result?: BookJson;
  error?: string;
};

const STATUS_LABEL: Record<Status, string> = {
  waiting: "Bekliyor",
  parsing: "JSON'a çevriliyor",
  ready: "JSON hazır",
  sending: "Supabase'e gönderiliyor",
  sent: "Supabase'de",
  skipped: "Atlandı",
  error: "Hata",
};

type Confirm = { title: string; resolve: (replace: boolean) => void };

function progressText(p: ParseProgress) {
  if (p.stage === "ocr") return `OCR yapılıyor: sayfa ${p.done}/${p.total}`;
  if (p.stage === "repair") return "Bozuk kelimeler düzeltiliyor…";
  return `${p.done}/${p.total} sayfa okundu`;
}

function formatSize(bytes: number) {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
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
  const [running, setRunning] = useState(false);
  const [sending, setSending] = useState(false);
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const parsingRef = useRef(false);
  const itemsRef = useRef<Item[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  itemsRef.current = items;

  function update(id: string, patch: Partial<Item>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function remove(id: string) {
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const existing = new Set(itemsRef.current.map((i) => i.file.name));
    const files = Array.from(list).filter((f) => /\.(pdf|json)$/i.test(f.name) && !existing.has(f.name));
    const room = Math.max(MAX_FILES - itemsRef.current.length, 0);
    setNotice(files.length > room ? `En fazla ${MAX_FILES} dosya seçilebilir, ilk ${room} tanesi eklendi.` : "");
    const added: Item[] = files.slice(0, room).map((file) => ({
      id: crypto.randomUUID(),
      file,
      language,
      status: "waiting",
      progress: "",
      pct: 0,
    }));
    setItems((prev) => [...prev, ...added]);

    const pdfNames = added.filter((a) => /\.pdf$/i.test(a.file.name)).map((a) => a.file.name);
    if (pdfNames.length) {
      post({ action: "check", file_names: pdfNames })
        .then(({ existing }: { existing: string[] }) => {
          const found = new Set(existing);
          setItems((prev) => prev.map((it) => (found.has(it.file.name) ? { ...it, inDb: true } : it)));
        })
        .catch(() => {});
    }
  }

  function askReplace(title: string) {
    return new Promise<boolean>((resolve) => setConfirm({ title, resolve }));
  }

  useEffect(() => {
    if (!running || parsingRef.current) return;
    const next = items.find((it) => it.status === "waiting");
    if (!next) {
      setRunning(false);
      return;
    }
    parsingRef.current = true;
    update(next.id, { status: "parsing", progress: "Başlıyor…", pct: 0 });

    const job = next.file.name.toLowerCase().endsWith(".json")
      ? readJson(next.file, next.language)
      : parsePdf(next.file, {
          language: next.language,
          ocr,
          onProgress: (p) =>
            update(next.id, { progress: progressText(p), pct: p.stage === "repair" ? 99 : (p.done / p.total) * 98 }),
        });

    job
      .then(({ fixedWords, ...result }) =>
        update(next.id, {
          status: "ready",
          result,
          pct: 100,
          progress:
            `${result.pages.length} sayfa metin` + (fixedWords ? ` · ${fixedWords} bozuk kelime düzeltildi` : ""),
        })
      )
      .catch((e) => update(next.id, { status: "error", error: e.message, progress: "", pct: 0 }))
      .finally(() => {
        parsingRef.current = false;
        setItems((prev) => [...prev]);
      });
  }, [items, running, ocr]);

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
        update(it.id, { status: "sending", progress: "Kitap kaydı oluşturuluyor…", error: undefined, pct: 0 });
        try {
          let { id, existed } = await post({ action: "create_book", book });
          let replaced = false;
          if (existed) {
            update(it.id, { progress: "Zaten Supabase'de, onay bekleniyor…" });
            if (!(await askReplace(book.title))) {
              update(it.id, { status: "skipped", progress: "Zaten Supabase'de, değiştirilmedi", pct: 0 });
              continue;
            }
            ({ id } = await post({ action: "create_book", book, replace: true }));
            replaced = true;
          }
          for (let i = 0; i < pages.length; i += BATCH_SIZE) {
            await post({ action: "insert_pages", book_id: id, pages: pages.slice(i, i + BATCH_SIZE) });
            const done = Math.min(i + BATCH_SIZE, pages.length);
            update(it.id, { progress: `${done}/${pages.length} sayfa gönderildi`, pct: (done / pages.length) * 100 });
          }
          update(it.id, {
            status: "sent",
            pct: 100,
            inDb: true,
            progress: replaced ? `Eski kayıt değiştirildi · ${pages.length} sayfa` : `${pages.length} sayfa kaydedildi`,
          });
        } catch (e: any) {
          update(it.id, { status: "error", error: e.message, progress: "", pct: 0 });
          if (e.message === "Giriş gerekli") break;
        }
      }
    } finally {
      setSending(false);
    }
  }

  const count = (s: Status) => items.filter((i) => i.status === s).length;
  const waiting = count("waiting");
  const ready = count("ready");
  const sent = count("sent");
  const busy = running || sending;
  const editable = (s: Status) => !busy && (s === "waiting" || s === "ready" || s === "error");

  return (
    <main className="container">
      <header className="header">
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <div className="logo">PJ</div>
          <div>
            <h1>PDF → JSON → Supabase</h1>
            <p>Kitapları seç, JSON'a çevir, tek tuşla Supabase'e gönder.</p>
          </div>
        </div>
      </header>

      <section className="card">
        <div
          className={`dropzone${drag ? " drag" : ""}`}
          onClick={() => !busy && inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (!busy) addFiles(e.dataTransfer.files);
          }}
        >
          <div className="icon">📚</div>
          <strong>PDF dosyalarını buraya sürükle ya da tıklayıp seç</strong>
          <span>En fazla {MAX_FILES} dosya · Daha önce indirilmiş JSON dosyaları da eklenebilir</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept="application/pdf,application/json,.pdf,.json"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        <div className="settings">
          <label>
            Kitap dili
            <select value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as LanguageCode)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={ocr} disabled={busy} onChange={(e) => setOcr(e.target.checked)} />
            Taranmış (resim) sayfalara OCR uygula
          </label>
        </div>
        {notice && <div className="notice">{notice}</div>}
      </section>

      <section className="card">
        <div className="toolbar">
          <div className="summary">
            {items.length
              ? `${items.length} kitap · ${waiting} bekliyor · ${ready} hazır · ${sent} Supabase'de`
              : "Henüz kitap seçilmedi"}
          </div>
          <div className="actions">
            <button className="btn ghost" disabled={busy || !items.length} onClick={() => setItems([])}>
              Listeyi temizle
            </button>
            <button className="btn" disabled={busy || !waiting} onClick={() => setRunning(true)}>
              {running ? (
                <><span className="spinner" />Çevriliyor…</>
              ) : (
                `▶ Başlat${waiting ? ` (${waiting})` : ""}`
              )}
            </button>
            <button className="btn success" disabled={busy || !ready} onClick={sendAll}>
              {sending ? (
                <><span className="spinner" />Gönderiliyor…</>
              ) : (
                `☁ Supabase'e gönder${ready ? ` (${ready})` : ""}`
              )}
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="empty">Yukarıdan kitap ekle, sonra “Başlat”a bas.</div>
        ) : (
          <div className="list">
            {items.map((it) => {
              const isJson = it.file.name.toLowerCase().endsWith(".json");
              const active = it.status === "parsing" || it.status === "sending";
              return (
                <div className="item" key={it.id}>
                  <div className={`badge${isJson ? " json" : ""}`}>{isJson ? "JSON" : "PDF"}</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="title" title={it.file.name}>{it.result?.book.title ?? it.file.name}</div>
                    <div className="meta">
                      <span className={`status ${it.status}`}>
                        {active && <span className="spinner" />}
                        {STATUS_LABEL[it.status]}
                      </span>
                      <span>{it.error ?? it.progress}</span>
                      <span>· {formatSize(it.file.size)}</span>
                      {it.inDb && it.status !== "sent" && <span className="tag">Supabase'de zaten var</span>}
                    </div>
                    {(active || it.pct > 0) && (
                      <div className={`bar${it.pct >= 100 ? " done" : ""}`}>
                        <div style={{ width: `${it.pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="right">
                    <select
                      value={it.language}
                      disabled={!editable(it.status)}
                      title="Kitap dili"
                      onChange={(e) =>
                        update(it.id, {
                          language: e.target.value as LanguageCode,
                          status: "waiting",
                          result: undefined,
                          error: undefined,
                          progress: "",
                          pct: 0,
                        })
                      }
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>{l.label}</option>
                      ))}
                    </select>
                    {it.result && (
                      <>
                        <button className="btn ghost sm" onClick={() => download(it.result!, "json")}>JSON</button>
                        <button className="btn ghost sm" onClick={() => download(it.result!, "sql")}>SQL</button>
                      </>
                    )}
                    {(it.status === "error" || it.status === "skipped") && !busy && (
                      <button
                        className="btn ghost sm"
                        onClick={() => update(it.id, { status: it.result ? "ready" : "waiting", error: undefined })}
                      >
                        Tekrar dene
                      </button>
                    )}
                    {!busy && (
                      <button className="remove" title="Listeden çıkar" onClick={() => remove(it.id)}>
                        ×
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {confirm && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true">
            <h2>Bu kitap zaten Supabase'de</h2>
            <p>
              <b>{confirm.title}</b> daha önce eklenmiş. Değiştirmek istiyor musunuz? Eski kayıt ve sayfaları silinip
              yenisi yazılacak.
            </p>
            <div className="modal-actions">
              <button
                className="btn ghost"
                onClick={() => {
                  confirm.resolve(false);
                  setConfirm(null);
                }}
              >
                Hayır, atla
              </button>
              <button
                className="btn"
                autoFocus
                onClick={() => {
                  confirm.resolve(true);
                  setConfirm(null);
                }}
              >
                Evet, değiştir
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
