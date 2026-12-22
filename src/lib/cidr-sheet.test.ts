import { describe, expect, it } from "vitest";
import { sheetRow, sheetRows } from "./cidr-sheet";

describe("CIDR cheat sheet", () => {
  it("lists /32 down to /8, each twice the size of the one before", () => {
    const rows = sheetRows();
    expect(rows.map((r) => r.prefix)).toEqual(Array.from({ length: 25 }, (_, i) => 32 - i));
    for (let i = 1; i < rows.length; i++) expect(rows[i].total).toBe(rows[i - 1].total * 2);
  });

  it("gets the common sizes right", () => {
    expect(sheetRow(24)).toMatchObject({ netmask: "255.255.255.0", wildcard: "0.0.0.255", total: 256, usable: 254, aws: 251, in24s: "1 × /24" });
    expect(sheetRow(27)).toMatchObject({ netmask: "255.255.255.224", wildcard: "0.0.0.31", total: 32, usable: 30, aws: 27, in24s: "1/8 of a /24" });
    expect(sheetRow(16)).toMatchObject({ netmask: "255.255.0.0", total: 65536, usable: 65534, aws: 65531, in24s: "256 × /24" });
  });

  it("handles /31 and /32, and leaves out AWS figures for sizes AWS does not allow", () => {
    expect(sheetRow(31)).toMatchObject({ total: 2, usable: 2, aws: null });
    expect(sheetRow(32)).toMatchObject({ total: 1, usable: 1, aws: null });
    expect(sheetRow(28).aws).toBe(11);
    expect(sheetRow(15).aws).toBeNull();
  });
});
