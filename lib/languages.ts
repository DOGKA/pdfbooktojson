export type LanguageCode = "en" | "de" | "fr" | "tr" | "other";

export const LANGUAGES: { code: LanguageCode; label: string; ocr: string | null }[] = [
  { code: "en", label: "English", ocr: "eng" },
  { code: "de", label: "Deutsch", ocr: "deu" },
  { code: "fr", label: "Français", ocr: "fra" },
  { code: "tr", label: "Türkçe", ocr: "tur" },
  { code: "other", label: "Diğer", ocr: null },
];
