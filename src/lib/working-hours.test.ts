import { describe, expect, it } from "vitest";
import { hoursIn, istToUtc, parseTime } from "./working-hours";

describe("parseTime", () => {
  it("reads 24-hour HH:MM", () => {
    expect(parseTime("10:00")).toBe(600);
    expect(parseTime("19:30")).toBe(1170);
    expect(parseTime("00:00")).toBe(0);
  });
  it("rejects anything else", () => {
    for (const bad of ["", "7:00", "24:00", "10:60", "10am", "10.00"]) expect(parseTime(bad)).toBeNull();
  });
});

describe("istToUtc", () => {
  it("is 5:30 behind IST", () => {
    // 10:00 IST on 15 Jan 2027 is 04:30 UTC the same day
    expect(istToUtc(600, new Date("2027-01-15T06:00:00Z")).toISOString()).toBe("2027-01-15T04:30:00.000Z");
  });
  it("uses the IST calendar day, which starts 5:30 before UTC midnight", () => {
    // 20:00 UTC on 14 Jan is already 01:30 on 15 Jan in India
    expect(istToUtc(600, new Date("2027-01-14T20:00:00Z")).toISOString()).toBe("2027-01-15T04:30:00.000Z");
  });
});

describe("hoursIn", () => {
  const winter = new Date("2027-01-15T06:00:00Z"); // no daylight saving in the US or Europe
  const summer = new Date("2027-07-15T06:00:00Z"); // daylight saving in the US and Europe

  it("converts 10:00–19:00 IST in winter", () => {
    const rows = hoursIn("10:00", "19:00", winter)!;
    const by = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(by["UK"]).toMatchObject({ start: "04:30", end: "13:30", dayShift: 0 });
    expect(by["Central Europe"]).toMatchObject({ start: "05:30", end: "14:30", dayShift: 0 });
    expect(by["US Eastern"]).toMatchObject({ start: "23:30", end: "08:30", dayShift: -1 });
    expect(by["US Pacific"]).toMatchObject({ start: "20:30", end: "05:30", dayShift: -1 });
  });

  it("follows daylight saving in summer", () => {
    const by = Object.fromEntries(hoursIn("10:00", "19:00", summer)!.map((r) => [r.label, r]));
    expect(by["UK"]).toMatchObject({ start: "05:30", end: "14:30" });
    expect(by["Central Europe"]).toMatchObject({ start: "06:30", end: "15:30" });
    expect(by["US Eastern"]).toMatchObject({ start: "00:30", end: "09:30", dayShift: 0 });
  });

  it("returns null for invalid or reversed hours", () => {
    expect(hoursIn("", "19:00", winter)).toBeNull();
    expect(hoursIn("19:00", "10:00", winter)).toBeNull();
    expect(hoursIn("10:00", "10:00", winter)).toBeNull();
  });
});
