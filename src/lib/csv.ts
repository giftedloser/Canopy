import { dateFromAd } from "@/lib/utils";

export type CsvRow = Record<string, unknown>;

const pad = (n: number) => String(n).padStart(2, "0");

function cellText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(cellText).join("; ");
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string" && value.startsWith("/Date(")) {
    const date = dateFromAd(value);
    if (!date) return "";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return String(value);
}

function escapeCell(text: string): string {
  // Excel runs a cell that starts with one of these as a formula, and anyone who
  // can edit an AD description could plant one. A leading quote keeps it as text.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Rows can have different fields (the mixed reports do), so read them all. */
export function columnsOf(rows: CsvRow[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) seen.add(key);
  return [...seen];
}

export function toCsv(rows: CsvRow[]): string {
  const columns = columnsOf(rows);
  return [columns, ...rows.map((row) => columns.map((key) => cellText(row[key])))]
    .map((cells) => cells.map(escapeCell).join(","))
    .join("\r\n");
}

export function downloadCsv(rows: CsvRow[], name: string) {
  const day = new Date();
  const stamp = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  // The mark at the start makes Excel read accents correctly.
  const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}-${stamp}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
