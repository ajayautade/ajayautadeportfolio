import { describe, expect, it } from "vitest";
import { actionsCost, decodeJob, encodeJob, getRunner, plans, runners, type ActionsInput, type Job } from "./actions-cost";

const job = (over: Partial<Job> = {}): Job => ({ name: "Build", runner: "linux", minutes: 10, perRun: 1, runs: 100, ...over });
const input = (over: Partial<ActionsInput> = {}): ActionsInput => ({ plan: "free", visibility: "private", jobs: [job()], artifactGb: 0, cacheOverGb: 0, ...over });

describe("actions cost", () => {
  it("matches GitHub's own examples", () => {
    // "10 minutes on a standard Linux runner ... $0.06 USD is deducted"
    expect(actionsCost(input({ jobs: [job({ runs: 1 })] })).grossUsd).toBe(0.06);
    // "3,000 Linux and 2,000 Windows minutes = $38 ($18 + $20)" once the included amount is gone
    const team = actionsCost(input({ plan: "team", jobs: [job({ runs: 300 }), job({ runner: "windows", runs: 200 })] }));
    expect(team.grossUsd).toBe(38);
    expect(team.includedUsedUsd).toBe(18);
    expect(team.computeUsd).toBe(20);
    // "$300 USD covers 50,000 minutes on a standard Linux runner"
    expect(actionsCost(input({ plan: "enterprise" })).includedLinuxMinutes).toBe(50_000);
    expect(actionsCost(input()).includedLinuxMinutes).toBe(2_000);
    expect(actionsCost(input({ plan: "pro" })).includedLinuxMinutes).toBe(3_000);
  });

  it("rounds each job up to a whole minute, not the total", () => {
    const r = actionsCost(input({ jobs: [job({ minutes: 0.4, perRun: 5, runs: 100 })] }));
    expect(r.usedMinutes).toBe(200);
    expect(r.billedMinutes).toBe(500);
    expect(r.grossUsd).toBe(3);
    expect(r.savings.find((s) => s.title === "Merge short jobs")?.usd).toBe(1.8);
  });

  it("does not round a whole number up because of floating-point noise", () => {
    expect(actionsCost(input({ jobs: [job({ minutes: 0.1 + 0.2 + 2.7 })] })).billedMinutes).toBe(300);
    expect(actionsCost(input({ jobs: [job({ minutes: 0 })] })).totalUsd).toBe(0);
  });

  it("charges only what is past the included amount", () => {
    expect(actionsCost(input({ jobs: [job({ runs: 200 })] })).totalUsd).toBe(0);
    expect(actionsCost(input({ jobs: [job({ runs: 201 })] })).totalUsd).toBe(0.06);
  });

  it("makes standard runners free in public repositories, but not larger ones", () => {
    const r = actionsCost(input({ plan: "team", visibility: "public", jobs: [job({ runs: 9999 }), job({ runner: "linux_8_core", minutes: 1, runs: 10_000 })] }));
    expect(r.jobs[0].free).toBe(true);
    expect(r.grossUsd).toBe(220);
    expect(r.computeUsd).toBe(202);
    expect(r.warnings.join()).toMatch(/billed in public/);
  });

  it("does not let larger runners use the included amount on Free and Pro, and says they need another plan", () => {
    const r = actionsCost(input({ jobs: [job({ runner: "linux_4_core", runs: 10 })] }));
    expect(r.includedUsedUsd).toBe(0);
    expect(r.computeUsd).toBe(1.2);
    expect(r.warnings.join()).toMatch(/Team or Enterprise/);
  });

  it("counts self-hosted runners as free", () => {
    const r = actionsCost(input({ jobs: [job({ runner: "self_hosted", runs: 100_000 })] }));
    expect(r.totalUsd).toBe(0);
    expect(r.savings).toEqual([]);
  });

  it("adds storage past the allowance, for private repositories only", () => {
    const r = actionsCost(input({ plan: "team", jobs: [], artifactGb: 12, cacheOverGb: 10 }));
    expect(r.artifactUsd).toBe(2.5);
    expect(r.cacheUsd).toBe(0.7);
    expect(r.totalUsd).toBe(3.2);
    expect(actionsCost(input({ visibility: "public", jobs: [], artifactGb: 12, cacheOverGb: 10 })).totalUsd).toBe(0);
  });

  it("suggests cheaper runners, biggest saving first", () => {
    const r = actionsCost(input({ jobs: [job({ minutes: 2, runs: 5000 }), job({ name: "iOS", runner: "macos", runs: 100 })] }));
    expect(r.savings.map((s) => s.usd)).toEqual([...r.savings.map((s) => s.usd)].sort((a, b) => b - a));
    expect(r.savings.find((s) => s.title.includes("arm64"))?.usd).toBe(10);
    expect(r.savings.find((s) => s.title.includes("ubuntu-slim"))?.usd).toBe(40);
    expect(r.savings.find((s) => s.title.includes("macOS"))?.usd).toBe(56);
  });

  it("warns when a job would hit ubuntu-slim's 15-minute limit", () => {
    expect(actionsCost(input({ jobs: [job({ runner: "linux_slim", minutes: 15 })] })).warnings).toEqual([]);
    expect(actionsCost(input({ jobs: [job({ runner: "linux_slim", minutes: 16 })] })).warnings.join()).toMatch(/15 minutes/);
  });

  it("has unique runner and plan ids", () => {
    expect(new Set(runners.map((r) => r.id)).size).toBe(runners.length);
    expect(new Set(plans.map((p) => p.id)).size).toBe(plans.length);
    expect(getRunner("nope")).toBeUndefined();
  });
});

describe("share link values", () => {
  it("round-trips a job, even with the separator in its name", () => {
    const j = job({ name: "a~b & c", minutes: 2.5, perRun: 4 });
    expect(decodeJob(encodeJob(j))).toEqual(j);
  });

  it("refuses anything out of range or malformed", () => {
    for (const bad of ["", "linux", "nope~1~1~1~x", "linux~-1~1~1~x", "linux~1e9~1~1~x", "linux~5000~1~1~x", "linux~1~999~1~x", "linux~1~1.5~1~x"]) expect(decodeJob(bad), bad).toBeNull();
    expect(decodeJob(`linux~1~1~1~${"x".repeat(200)}`)?.name).toHaveLength(60);
  });
});
