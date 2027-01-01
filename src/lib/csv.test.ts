import { describe, expect, it } from "vitest";
import { columnsOf, toCsv } from "./csv";

describe("CSV export", () => {
  it("quotes commas, quotes and new lines", () => {
    expect(toCsv([{ a: 'x, "y"', b: "1\n2" }])).toBe('a,b\r\n"x, ""y""","1\n2"');
  });
  it("stops Excel running a planted formula, but leaves numbers alone", () => {
    expect(toCsv([{ a: "=HYPERLINK(1)", b: "@x", c: -5, d: "+1 555" }])).toBe("a,b,c,d\r\n'=HYPERLINK(1),'@x,-5,'+1 555");
  });
  it("keeps every column when rows differ", () => {
    expect(columnsOf([{ a: 1 }, { a: 1, b: 2 }])).toEqual(["a", "b"]);
    expect(toCsv([{ a: 1 }, { b: 2 }])).toBe("a,b\r\n1,\r\n,2");
  });
  it("writes AD dates as plain dates", () => {
    const at = new Date(2026, 0, 5, 9, 7).getTime();
    expect(toCsv([{ d: `/Date(${at})/` }])).toBe("d\r\n2026-01-05 09:07");
  });
});
