/**
 * Distinguished names. A comma inside a name is escaped (`CN=Doe\, Jane`), so a
 * plain split on commas cuts names and folders in the wrong place.
 */
export function splitDn(dn: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < dn.length; i++) {
    const char = dn[i];
    if (char === "\\" && i + 1 < dn.length) {
      current += char + dn[++i];
    } else if (char === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function readable(part: string): string {
  const value = part.slice(part.indexOf("=") + 1);
  return value
    .replace(/(?:\\[0-9a-fA-F]{2})+/g, (bytes) =>
      new TextDecoder().decode(Uint8Array.from(bytes.slice(1).split("\\"), (byte) => parseInt(byte, 16)))
    )
    .replace(/\\(.)/g, "$1");
}

/** The object's own name: `CN=Doe\, Jane,OU=Staff` gives `Doe, Jane`. */
export function dnName(dn: string | null | undefined): string {
  if (!dn) return "";
  const first = splitDn(dn)[0] ?? dn;
  return first.includes("=") ? readable(first) : first;
}

/** Everything after the object's own part, or null at the top. */
export function parentDn(dn: string | null | undefined): string | null {
  if (!dn) return null;
  const parts = splitDn(dn);
  return parts.length > 1 ? parts.slice(1).join(",") : null;
}

const isFolder = (part: string) => /^(OU|CN)=/i.test(part);

/** The folder an object sits in, outermost first: `Staff / Sales`. */
export function folderPath(dn: string | null | undefined): string {
  if (!dn) return "";
  const folders = splitDn(dn).slice(1).filter(isFolder).map(readable).reverse();
  return folders.join(" / ") || "Top of the domain";
}

/** The path of a folder itself, outermost first. */
export function ownPath(dn: string | null | undefined): string {
  if (!dn) return "";
  return splitDn(dn).filter(isFolder).map(readable).reverse().join(" / ") || "Top of the domain";
}

/** True when `dn` is `base` or sits anywhere below it. */
export function isWithin(dn: string, base: string): boolean {
  const child = dn.toLowerCase();
  const parent = base.toLowerCase();
  return child === parent || child.endsWith(`,${parent}`);
}
