import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Reads an ISO date or the `/Date(1710000000000)/` form Windows PowerShell writes. */
export function dateFromAd(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const match = /^\/Date\((-?\d+)/.exec(value);
  const date = match ? new Date(Number(match[1])) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `undefined` means the value has not loaded yet, which is not the same as never. */
export function formatDate(value: unknown, empty = "Never"): string {
  if (value === undefined) return "";
  return (
    dateFromAd(value)?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) ?? empty
  );
}

export function formatDateTime(value: unknown, empty = "Never"): string {
  if (value === undefined) return "";
  return (
    dateFromAd(value)?.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }) ?? empty
  );
}

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/** `42 minutes ago`, `in 6 days`. */
export function relativeTime(value: unknown, now = Date.now()): string {
  const date = dateFromAd(value);
  if (!date) return "";
  const minutes = Math.round((date.getTime() - now) / 60_000);
  const size = Math.abs(minutes);
  if (size < 1) return "just now";
  const text =
    size < 60
      ? plural(size, "minute")
      : size < 48 * 60
        ? plural(Math.round(size / 60), "hour")
        : plural(Math.round(size / 1440), "day");
  return minutes < 0 ? `${text} ago` : `in ${text}`;
}

const WORDS = ["Nobody", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
/** "today", "tomorrow" or "in 6 days", by calendar day. */
export function daysLeft(value: unknown, now = new Date()): string {
  const date = dateFromAd(value);
  if (!date) return "";
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(date) - day(now)) / 86_400_000);
  return days < 0 ? "already out" : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

export function countWord(count: number): string {
  return WORDS[count] ?? count.toLocaleString();
}

/** Finds the JSON in PowerShell output that may have other text around it. */
function extractJson(raw: string): unknown {
  const text = raw.replace(/\0/g, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    // Look for the outermost object or array below.
  }
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((i) => i >= 0);
  if (starts.length) {
    const start = Math.min(...starts);
    const end = text.lastIndexOf(text[start] === "[" ? "]" : "}");
    if (end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // Fall through to the error.
      }
    }
  }
  throw new Error(`Active Directory sent a reply Canopy could not read: ${text.slice(0, 200)}`);
}

export function parseAdJson(raw: string): any {
  return extractJson(raw);
}

export function parseAdJsonArray(raw: string): any[] {
  const data = extractJson(raw);
  return Array.isArray(data) ? data : data ? [data] : [];
}

/** PowerShell writes a one-item list as the item and an empty one as null. */
export function asList<T = any>(value: unknown): T[] {
  return Array.isArray(value) ? value : value == null || value === "" ? [] : [value as T];
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function normalizePagedResult<T>(data: any, fallbackPageSize = 100): PagedResult<T> {
  const items = asList<T>(data?.items);
  const total = typeof data?.total === "number" ? data.total : items.length;
  const pageSize = Number(data?.page_size) > 0 ? Number(data.page_size) : fallbackPageSize;
  return {
    items,
    total,
    page: Number(data?.page) > 0 ? Number(data.page) : 1,
    pageSize,
    pageCount: typeof data?.page_count === "number" ? data.page_count : Math.ceil(total / pageSize),
  };
}

/** `LastLogonDate` to `Last logon date`, with AD short forms left alone. */
export function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_]+/);
  return words
    .map((word, i) => (/^[A-Z0-9]{2,}/.test(word) ? word : i === 0 ? word[0].toUpperCase() + word.slice(1) : word.toLowerCase()))
    .join(" ");
}
