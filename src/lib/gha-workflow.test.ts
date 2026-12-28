import { describe, expect, it } from "vitest";
import { checkWorkflow, findJobs, parseLines, type CheckResult, type Finding } from "./gha-workflow";

const SHA = "8e5e7e5ab8b370d6c329ec480221332ada57f0ab";

/** Joins lines so the line numbers in each test are easy to read off. */
const yaml = (...lines: string[]) => lines.join("\n");

function ok(text: string): CheckResult {
  const result = checkWorkflow(text);
  if ("error" in result) throw new Error(`unexpected error: ${result.error}`);
  return result;
}

const byId = (r: CheckResult, id: string): Finding[] => r.findings.filter((f) => f.id === id);
const ids = (r: CheckResult) => [...new Set(r.findings.map((f) => f.id))].sort();

/** A workflow that passes every check. */
const CLEAN = yaml(
  "name: CI", // 1
  "on:", // 2
  "  push:", // 3
  "    branches: [main]", // 4
  "permissions:", // 5
  "  contents: read", // 6
  "concurrency:", // 7
  "  group: ci-${{ github.ref }}", // 8
  "  cancel-in-progress: true", // 9
  "jobs:", // 10
  "  test:", // 11
  "    runs-on: ubuntu-latest", // 12
  "    timeout-minutes: 10", // 13
  "    steps:", // 14
  `      - uses: actions/checkout@${SHA} # v7`, // 15
  "      - uses: ./.github/actions/setup", // 16
  "      - uses: docker://alpine:3.19", // 17
  "      - name: Test", // 18
  "        run: |", // 19
  "          npm ci", // 20
  "          npm test", // 21
);

describe("checkWorkflow: errors", () => {
  it("asks for input when the text is empty or whitespace", () => {
    expect(checkWorkflow("")).toEqual({ error: "Paste a workflow file." });
    expect(checkWorkflow("  \n\t\n")).toEqual({ error: "Paste a workflow file." });
  });

  it("reports a missing top-level jobs: key", () => {
    const r = checkWorkflow(yaml("name: CI", "on: push", "steps:", "  - run: echo hi"));
    expect(r).toHaveProperty("error");
    expect((r as { error: string }).error).toMatch(/^No jobs: key found/);
  });

  it("does not treat an indented jobs: key as the top-level block", () => {
    const r = checkWorkflow(yaml("on: push", "x:", "  jobs:", "    build:", "      runs-on: ubuntu-latest"));
    expect((r as { error: string }).error).toMatch(/^No jobs: key found/);
  });

  it("reports an empty jobs: block", () => {
    expect(checkWorkflow(yaml("on: push", "jobs:", "", "# nothing yet"))).toEqual({
      error: "The jobs: block is empty. Add at least one job.",
    });
  });
});

describe("checkWorkflow: a clean workflow", () => {
  it("has no findings and passes every check", () => {
    const r = ok(CLEAN);
    expect(r.findings).toEqual([]);
    expect(r.jobs).toBe(1);
    // Local actions and docker:// images are not counted as actions.
    expect(r.actions).toBe(1);
    expect(r.passed).toEqual([
      "Every action is pinned to a commit SHA",
      "GITHUB_TOKEN permissions are set explicitly",
      "No untrusted event data pasted into run scripts",
      "No deprecated workflow commands",
      "No long-lived AWS keys from secrets",
      "Every job has a timeout",
      "Runs are grouped with concurrency",
      "Jobs, steps, conditions and outputs refer to things that exist",
    ]);
  });

  it("handles CRLF line endings", () => {
    expect(ok(CLEAN.replace(/\n/g, "\r\n")).findings).toEqual([]);
  });
});

describe("checkWorkflow: unpinned actions", () => {
  const text = yaml(
    "on: push", // 1
    "permissions:", // 2
    "  contents: read", // 3
    "jobs:", // 4
    "  build:", // 5
    "    runs-on: ubuntu-latest", // 6
    "    timeout-minutes: 5", // 7
    "    steps:", // 8
    "      - uses: actions/checkout@v4", // 9
    "      - uses: some-org/some-action@main", // 10
    '      - uses: "other/action@v1.2.3" # quoted', // 11
    "      - uses: ./.github/actions/local", // 12
    "      - uses: docker://alpine:3", // 13
    `      - uses: pinned/action@${SHA}`, // 14
    "      - uses: github/codeql-action/init@v3", // 15
  );

  it("flags third-party tags as high and actions/* or github/* as low, with line numbers", () => {
    const r = ok(text);
    const found = byId(r, "unpinned").map((f) => [f.line, f.severity, f.title]);
    expect(found).toEqual([
      [10, "high", "some-org/some-action@main is not pinned to a commit"],
      [11, "high", "other/action@v1.2.3 is not pinned to a commit"],
      [9, "low", "actions/checkout@v4 is not pinned to a commit"],
      [15, "low", "github/codeql-action/init@v3 is not pinned to a commit"],
    ]);
    expect(r.actions).toBe(5);
    expect(r.passed).not.toContain("Every action is pinned to a commit SHA");
  });

  it("suggests the pinned form, keeping the version in a comment", () => {
    const f = byId(ok(text), "unpinned").find((x) => x.line === 10)!;
    expect(f.snippet).toBe("uses: some-org/some-action@<40-character commit SHA> # main");
  });

  it("exempts local actions, docker:// images and SHA-pinned refs", () => {
    const lines = byId(ok(text), "unpinned").map((f) => f.line);
    expect(lines).not.toContain(12);
    expect(lines).not.toContain(13);
    expect(lines).not.toContain(14);
  });

  it("checks a job-level reusable workflow call too", () => {
    const r = ok(
      yaml("on: push", "permissions: {}", "jobs:", "  call:", "    uses: org/repo/.github/workflows/deploy.yml@main"),
    );
    expect(byId(r, "unpinned").map((f) => [f.line, f.severity])).toEqual([[5, "high"]]);
  });
});

describe("checkWorkflow: permissions", () => {
  const twoJobs = (aPerms: boolean) =>
    yaml(
      "on: push", // 1
      "jobs:", // 2
      "  a:", // 3
      "    runs-on: ubuntu-latest", // 4
      "    timeout-minutes: 5", // 5
      ...(aPerms ? ["    permissions:", "      contents: read"] : []),
      "    steps:",
      "      - run: echo a",
      "  b:",
      "    runs-on: ubuntu-latest",
      "    timeout-minutes: 5",
      "    steps:",
      "      - run: echo b",
    );

  it("reports one file-level finding when no job and no top level sets permissions", () => {
    const r = ok(twoJobs(false));
    const p = byId(r, "permissions");
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ severity: "medium", title: "No permissions block" });
    expect(p[0].line).toBeUndefined();
    expect(r.passed).not.toContain("GITHUB_TOKEN permissions are set explicitly");
  });

  it("names each job that is missing permissions when some jobs set them", () => {
    const text = twoJobs(true);
    const p = byId(ok(text), "permissions");
    expect(p).toHaveLength(1);
    expect(p[0].title).toBe('Job "b" has no permissions block');
    expect(p[0].line).toBe(text.split("\n").indexOf("  b:") + 1);
  });

  it("flags permissions: write-all at the top and in a job", () => {
    const r = ok(
      yaml(
        "on: push", // 1
        "permissions: write-all", // 2
        "jobs:", // 3
        "  a:", // 4
        "    runs-on: ubuntu-latest", // 5
        "    timeout-minutes: 5", // 6
        '    permissions: "write-all"', // 7
        "    steps:", // 8
        "      - run: echo a", // 9
      ),
    );
    expect(byId(r, "write-all").map((f) => [f.line, f.severity])).toEqual([
      [2, "high"],
      [7, "high"],
    ]);
    expect(byId(r, "permissions")).toEqual([]);
    expect(r.passed).not.toContain("GITHUB_TOKEN permissions are set explicitly");
  });
});

describe("checkWorkflow: script injection", () => {
  const text = yaml(
    "on: issues", // 1
    "permissions: {}", // 2
    "jobs:", // 3
    "  triage:", // 4
    "    runs-on: ubuntu-latest", // 5
    "    timeout-minutes: 5", // 6
    "    steps:", // 7
    '      - run: echo "${{ github.event.issue.title }}"', // 8
    "      - run: |", // 9
    '          echo "${{ github.event.pull_request.body }}"', // 10
    '          echo "${{ github.head_ref }}"', // 11
    '          echo "${{ github.event.issue.number }}"', // 12
    `      - uses: actions/github-script@${SHA}`, // 13
    "        with:", // 14
    "          script: |", // 15
    '            console.log("${{ github.event.comment.body }}")', // 16
    "      - name: Safe", // 17
    "        env:", // 18
    "          TITLE: ${{ github.event.issue.title }}", // 19
    '        run: echo "$TITLE"', // 20
  );

  it("flags title, body and head_ref expressions inside run: and script: blocks", () => {
    const r = ok(text);
    expect(byId(r, "injection").map((f) => f.line)).toEqual([8, 10, 11, 16]);
    expect(byId(r, "injection").every((f) => f.severity === "high")).toBe(true);
    expect(r.passed).not.toContain("No untrusted event data pasted into run scripts");
  });

  it("ignores trusted fields and untrusted fields passed through env:", () => {
    const lines = byId(ok(text), "injection").map((f) => f.line);
    expect(lines).not.toContain(12); // issue.number is a number
    expect(lines).not.toContain(19); // env: is the fix
  });

  it("suggests an env variable for run: and process.env for script:", () => {
    const r = ok(text);
    const run = byId(r, "injection").find((f) => f.line === 8)!;
    expect(run.title).toBe("${{ github.event.issue.title }} inside a run block");
    expect(run.snippet).toBe('env:\n  TITLE: ${{ github.event.issue.title }}\nrun: echo "$TITLE"');
    const script = byId(r, "injection").find((f) => f.line === 16)!;
    expect(script.title).toBe("${{ github.event.comment.body }} inside a script block");
    expect(script.snippet).toContain("process.env.BODY");
  });

  it("stops a run: block at the next key at or above its indent", () => {
    const r = ok(
      yaml(
        "on: push",
        "permissions: {}",
        "jobs:",
        "  a:",
        "    runs-on: ubuntu-latest",
        "    timeout-minutes: 5",
        "    steps:",
        "      - run: |",
        "          echo ok",
        "        env:",
        "          T: ${{ github.event.head_commit.message }}",
      ),
    );
    expect(byId(r, "injection")).toEqual([]);
  });
});

describe("checkWorkflow: pull_request_target", () => {
  const prt = (trigger: string, ref: string) =>
    yaml(
      "on:", // 1
      `  ${trigger}:`, // 2
      "    types: [opened]", // 3
      "permissions:", // 4
      "  contents: read", // 5
      "jobs:", // 6
      "  build:", // 7
      "    runs-on: ubuntu-latest", // 8
      "    timeout-minutes: 5", // 9
      "    steps:", // 10
      `      - uses: actions/checkout@${SHA}`, // 11
      "        with:", // 12
      `          ref: ${ref}`, // 13
      "      - run: npm test", // 14
    );

  it("flags a checkout of the PR head under pull_request_target", () => {
    for (const ref of ["${{ github.event.pull_request.head.sha }}", "${{ github.event.pull_request.head.ref }}", "${{ github.head_ref }}"]) {
      const f = byId(ok(prt("pull_request_target", ref)), "prt-checkout");
      expect(f.map((x) => [x.line, x.severity])).toEqual([[13, "high"]]);
    }
  });

  it("does not flag the same checkout under pull_request", () => {
    expect(byId(ok(prt("pull_request", "${{ github.event.pull_request.head.sha }}")), "prt-checkout")).toEqual([]);
  });

  it("does not flag pull_request_target without a head checkout", () => {
    expect(byId(ok(prt("pull_request_target", "main")), "prt-checkout")).toEqual([]);
  });

  // Regression tests, fixed 2026-12-09. Was: only head.sha, head.ref and github.head_ref were recognised, so a checkout of the merge
  // ref or merge commit (the same untrusted code) under pull_request_target passed, and a safe pull_request_target got no note at all.
  it("flags checkouts of the merge ref, merge commit or the fork's repository", () => {
    for (const ref of [
      "refs/pull/${{ github.event.number }}/merge",
      "refs/pull/${{ github.event.pull_request.number }}/head",
      "${{ github.event.pull_request.merge_commit_sha }}",
      "${{ format('refs/pull/{0}/merge', github.event.pull_request.number) }}",
    ]) {
      const f = byId(ok(prt("pull_request_target", ref)), "prt-checkout");
      expect(f.map((x) => [x.line, x.severity])).toEqual([[13, "high"]]);
    }
    const repo = prt("pull_request_target", "main").replace("ref: main", "repository: ${{ github.event.pull_request.head.repo.full_name }}");
    expect(byId(ok(repo), "prt-checkout").map((x) => [x.line, x.severity])).toEqual([[13, "high"]]);
  });

  it("flags fetching the PR in a run step", () => {
    const text = prt("pull_request_target", "main").replace("      - run: npm test", "      - run: gh pr checkout ${{ github.event.number }}\n      - run: make test");
    expect(byId(ok(text), "prt-checkout").map((x) => [x.line, x.severity])).toEqual([[14, "high"]]);
  });

  it("is medium, not high, when nothing runs after the checkout", () => {
    const text = prt("pull_request_target", "${{ github.event.pull_request.head.sha }}").replace("      - run: npm test", `      - uses: actions/upload-artifact@${SHA}`);
    expect(byId(ok(text), "prt-checkout").map((x) => [x.line, x.severity])).toEqual([[13, "medium"]]);
  });

  it("explains the fix: pull_request, a workflow_run split, or no checkout of the PR", () => {
    const [f] = byId(ok(prt("pull_request_target", "${{ github.event.pull_request.head.sha }}")), "prt-checkout");
    expect(f.fix).toMatch(/pull_request\b/);
    expect(f.fix).toMatch(/workflow_run/);
  });

  it("gives pull_request_target without a PR checkout a low note only", () => {
    const r = ok(prt("pull_request_target", "main"));
    expect(byId(r, "prt-trigger").map((x) => [x.line, x.severity])).toEqual([[2, "low"]]);
    expect(r.findings.filter((f) => f.severity === "high")).toEqual([]);
    expect(byId(ok(prt("pull_request_target", "${{ github.head_ref }}")), "prt-trigger")).toEqual([]);
    expect(byId(ok(prt("pull_request", "main")), "prt-trigger")).toEqual([]);
  });

  it("reads the trigger from the flow form on: [..]", () => {
    const text = prt("pull_request_target", "${{ github.event.pull_request.head.sha }}").replace(
      "on:\n  pull_request_target:\n    types: [opened]",
      "on: [pull_request_target]",
    );
    expect(byId(ok(text), "prt-checkout").map((f) => f.line)).toEqual([11]);
  });
});

describe("checkWorkflow: long-lived AWS keys", () => {
  const base = (...steps: string[]) =>
    yaml(
      "on: push", // 1
      "permissions:", // 2
      "  contents: read", // 3
      "jobs:", // 4
      "  deploy-app:", // 5
      "    runs-on: ubuntu-latest", // 6
      "    timeout-minutes: 5", // 7
      "    concurrency: prod", // 8
      "    steps:", // 9
      ...steps, // 10...
    );

  it("flags an access key pair once, at the key id line", () => {
    const r = ok(
      base(
        `      - uses: aws-actions/configure-aws-credentials@${SHA}`, // 10
        "        with:", // 11
        "          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}", // 12
        "          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}", // 13
        "          aws-region: eu-west-1", // 14
      ),
    );
    const f = byId(r, "aws-keys");
    expect(f.map((x) => [x.line, x.severity])).toEqual([[12, "medium"]]);
    expect(f[0].links?.map((l) => l.href)).toContain("/tools/github-oidc-trust-policy");
    expect(r.passed).not.toContain("No long-lived AWS keys from secrets");
  });

  it("flags env-style AWS_SECRET_ACCESS_KEY on its own", () => {
    const r = ok(
      base(
        "      - run: aws s3 ls", // 10
        "        env:", // 11
        "          AWS_SECRET_ACCESS_KEY: ${{ secrets.KEY }}", // 12
      ),
    );
    expect(byId(r, "aws-keys").map((f) => f.line)).toEqual([12]);
  });

  it("does not flag OIDC role assumption or keys that are not from secrets", () => {
    const r = ok(
      base(
        `      - uses: aws-actions/configure-aws-credentials@${SHA}`,
        "        with:",
        "          role-to-assume: arn:aws:iam::123456789012:role/deploy",
        "          aws-region: eu-west-1",
        "      - run: echo",
        "        env:",
        "          AWS_ACCESS_KEY_ID: ${{ vars.LOCALSTACK_KEY }}",
      ),
    );
    expect(byId(r, "aws-keys")).toEqual([]);
    expect(r.passed).toContain("No long-lived AWS keys from secrets");
  });
});

describe("checkWorkflow: timeout-minutes", () => {
  it("flags each job without timeout-minutes at the job's line", () => {
    const r = ok(
      yaml(
        "on: push", // 1
        "permissions: {}", // 2
        "jobs:", // 3
        "  lint:", // 4
        "    runs-on: ubuntu-latest", // 5
        "    steps:", // 6
        "      - run: npm run lint", // 7
        "  test:", // 8
        "    runs-on: ubuntu-latest", // 9
        "    timeout-minutes: 10", // 10
        "    steps:", // 11
        "      - run: npm test", // 12
        "  call:", // 13
        `    uses: org/repo/.github/workflows/x.yml@${SHA}`, // 14
      ),
    );
    const f = byId(r, "timeout");
    expect(f.map((x) => [x.line, x.severity, x.title])).toEqual([[4, "low", 'Job "lint" has no timeout-minutes']]);
    expect(f[0].snippet).toBe("lint:\n  timeout-minutes: 15");
    expect(r.jobs).toBe(3);
    expect(r.passed).not.toContain("Every job has a timeout");
  });

  it("does not count a step-level timeout-minutes as the job's", () => {
    const r = ok(
      yaml(
        "on: push",
        "permissions: {}",
        "jobs:",
        "  a:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: npm test",
        "        timeout-minutes: 5",
      ),
    );
    expect(byId(r, "timeout").map((f) => f.line)).toEqual([4]);
  });
});

describe("checkWorkflow: hidden failures", () => {
  const text = yaml(
    "on: push", // 1
    "permissions: {}", // 2
    "jobs:", // 3
    "  a:", // 4
    "    runs-on: ubuntu-latest", // 5
    "    timeout-minutes: 5", // 6
    "    steps:", // 7
    "      - run: npm audit", // 8
    "        continue-on-error: true", // 9
    "      - run: npm run lint", // 10
    "        continue-on-error: false", // 11
    "      - run: npm outdated || true", // 12
    "      - run: |", // 13
    "          rm -rf build || true", // 14
    "          test -f x || true && echo done", // 15
    "          make", // 16
  );

  it("flags continue-on-error: true but not false", () => {
    expect(byId(ok(text), "continue-on-error").map((f) => [f.line, f.severity])).toEqual([[9, "medium"]]);
  });

  it("flags || true at the end of a run line, in one-liners and blocks", () => {
    expect(byId(ok(text), "or-true").map((f) => [f.line, f.severity])).toEqual([
      [12, "low"],
      [14, "low"],
    ]);
  });

  it("accepts a quoted 'true' for continue-on-error", () => {
    const r = ok(text.replace("continue-on-error: true", "continue-on-error: 'true'"));
    expect(byId(r, "continue-on-error").map((f) => f.line)).toEqual([9]);
  });
});

describe("checkWorkflow: deploy concurrency", () => {
  const wf = (opts: { name?: string; jobId?: string; jobName?: string; env?: string; topConcurrency?: boolean; jobConcurrency?: boolean }) =>
    yaml(
      ...(opts.name ? [`name: ${opts.name}`] : []),
      "on: push",
      "permissions: {}",
      ...(opts.topConcurrency ? ["concurrency: deploy"] : []),
      "jobs:",
      `  ${opts.jobId ?? "build"}:`,
      ...(opts.jobName ? [`    name: ${opts.jobName}`] : []),
      "    runs-on: ubuntu-latest",
      "    timeout-minutes: 5",
      ...(opts.env ? [`    environment: ${opts.env}`] : []),
      ...(opts.jobConcurrency ? ["    concurrency: deploy"] : []),
      "    steps:",
      "      - run: ./ship.sh",
    );
  const lineOf = (text: string, starts: string) => text.split("\n").findIndex((l) => l.startsWith(starts)) + 1;

  it("flags a workflow whose name says deploy, at the name line", () => {
    const text = wf({ name: "Deploy to production" });
    const f = byId(ok(text), "concurrency");
    expect(f.map((x) => [x.line, x.severity])).toEqual([[1, "medium"]]);
  });

  it("flags a job whose id, name or environment marks it as a deploy", () => {
    let text = wf({ jobId: "release" });
    expect(byId(ok(text), "concurrency").map((f) => f.line)).toEqual([lineOf(text, "  release:")]);
    text = wf({ jobName: "Ship to Production" });
    expect(byId(ok(text), "concurrency").map((f) => f.line)).toEqual([lineOf(text, "    name:")]);
    text = wf({ env: "staging" });
    expect(byId(ok(text), "concurrency").map((f) => f.line)).toEqual([lineOf(text, "    environment:")]);
  });

  it("is satisfied by concurrency at the top or in a job", () => {
    for (const r of [ok(wf({ name: "Deploy", topConcurrency: true })), ok(wf({ name: "Deploy", jobConcurrency: true }))]) {
      expect(byId(r, "concurrency")).toEqual([]);
      expect(r.passed).toContain("Runs are grouped with concurrency");
    }
  });

  it("does not flag an ordinary CI workflow without concurrency", () => {
    const r = ok(wf({ name: "CI" }));
    expect(byId(r, "concurrency")).toEqual([]);
    expect(r.passed).not.toContain("Runs are grouped with concurrency");
  });
});

describe("checkWorkflow: overall", () => {
  it("fires every check on one bad workflow, sorted high → medium → low then by line", () => {
    const r = ok(
      yaml(
        "name: Deploy", // 1
        "on:", // 2
        "  pull_request_target:", // 3
        "jobs:", // 4
        "  deploy:", // 5
        "    runs-on: ubuntu-latest", // 6
        "    steps:", // 7
        "      - uses: actions/checkout@v4", // 8
        "        with:", // 9
        "          ref: ${{ github.event.pull_request.head.sha }}", // 10
        "      - uses: aws-actions/configure-aws-credentials@v4", // 11
        "        with:", // 12
        "          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}", // 13
        "      - run: echo ${{ github.event.pull_request.title }} || true", // 14
        "        continue-on-error: true", // 15
        "      - run: echo \"::set-output name=sha::abc\"", // 16
        "        if: github.ref == 'main'", // 17
      ),
    );
    expect(ids(r)).toEqual(
      [
        "aws-keys",
        "concurrency",
        "continue-on-error",
        "injection",
        "old-command",
        "or-true",
        "outdated-action",
        "permissions",
        "prt-checkout",
        "ref-compare",
        "timeout",
        "unpinned",
      ].sort(),
    );
    const order = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < r.findings.length; i++) {
      const a = r.findings[i - 1];
      const b = r.findings[i];
      expect(order[a.severity] < order[b.severity] || (a.severity === b.severity && (a.line ?? 0) <= (b.line ?? 0))).toBe(true);
    }
    expect(r.passed).toEqual([]);
  });
});

describe("parseLines and findJobs", () => {
  it("strips comments outside quotes and keeps 1-based line numbers", () => {
    const lines = parseLines("a: 1 # note\nb: '#not a comment'\n  c: x#y");
    expect(lines.map((l) => [l.n, l.indent, l.text])).toEqual([
      [1, 0, "a: 1"],
      [2, 0, "b: '#not a comment'"],
      [3, 2, "c: x#y"],
    ]);
  });

  it("finds jobs with their header lines and ends the block at the next top-level key", () => {
    const lines = parseLines(yaml("on: push", "jobs:", "  one:", "    runs-on: x", "  two:", "    runs-on: y", "env:", "  three: z"));
    const jobs = findJobs(lines)!;
    expect(jobs.map((j) => [j.id, j.line, j.childIndent])).toEqual([
      ["one", 3, 4],
      ["two", 5, 4],
    ]);
  });
});

/** A one-job workflow whose steps are the given lines; the first step line is line 9. */
const steps = (...rows: string[]) =>
  yaml("on: push", "permissions:", "  contents: read", "jobs:", "  build:", "    runs-on: ubuntu-latest", "    timeout-minutes: 5", "    steps:", ...rows);

describe("checkWorkflow: deprecated workflow commands", () => {
  it("flags ::set-output and ::save-state as medium, with the environment file to use", () => {
    const r = ok(steps('      - run: echo "::set-output name=version::1.2.3"', "      - run: |", '          echo "::save-state name=pid::$PID"'));
    const found = byId(r, "old-command");
    expect(found.map((f) => [f.line, f.severity, f.title])).toEqual([
      [9, "medium", "::set-output is deprecated"],
      [11, "medium", "::save-state is deprecated"],
    ]);
    expect(found[0].snippet).toBe('run: echo "version=1.2.3" >> "$GITHUB_OUTPUT"');
    expect(found[1].snippet).toBe('run: echo "pid=$PID" >> "$GITHUB_STATE"');
    expect(r.passed).not.toContain("No deprecated workflow commands");
  });

  it("flags ::set-env and ::add-path as high, because they fail", () => {
    const r = ok(steps("      - run: |", '          echo "::set-env name=FOO::bar"', '          echo "::add-path::/opt/tool/bin"'));
    const found = byId(r, "old-command");
    expect(found.map((f) => [f.line, f.severity, f.title])).toEqual([
      [10, "high", "::set-env is disabled"],
      [11, "high", "::add-path is disabled"],
    ]);
    expect(found[0].snippet).toBe('run: echo "FOO=bar" >> "$GITHUB_ENV"');
    expect(found[1].snippet).toBe('run: echo "/opt/tool/bin" >> "$GITHUB_PATH"');
  });

  it("does not flag the environment files, other workflow commands or text outside run blocks", () => {
    const r = ok(
      steps(
        '      - run: echo "version=1.2.3" >> "$GITHUB_OUTPUT"',
        '      - run: echo "::add-mask::$TOKEN" && echo "::group::Build"',
        "      - name: Explain ::set-output",
        "        uses: actions/github-script@" + SHA,
        "        with:",
        "          script: core.setOutput('a', 'b')",
      ),
    );
    expect(byId(r, "old-command")).toEqual([]);
    expect(r.passed).toContain("No deprecated workflow commands");
  });
});

describe("checkWorkflow: outdated action versions", () => {
  const outdated = (...uses: string[]) =>
    byId(ok(steps(...uses.map((u) => `      - uses: ${u}`))), "outdated-action").map((f) => [f.line, f.severity, f.title]);

  it("flags retired artifact and cache majors as high", () => {
    expect(outdated("actions/upload-artifact@v3", "actions/download-artifact@v2", "actions/cache@v2")).toEqual([
      [9, "high", "actions/upload-artifact@v3 no longer works"],
      [10, "high", "actions/download-artifact@v2 no longer works"],
      [11, "high", "actions/cache@v2 no longer works"],
    ]);
  });

  it("flags cache releases before v3.4.0 and v4.2.0, but not the major tags or later releases", () => {
    expect(outdated("actions/cache@v3.3.2", "actions/cache@v4.1", "actions/cache@v4.2.0", "actions/cache@v3.4.0")).toEqual([
      [9, "high", "actions/cache@v3.3.2 no longer works"],
      [10, "high", "actions/cache@v4.1 no longer works"],
      [11, "medium", "actions/cache@v4.2.0 is built for Node 20"],
      [12, "medium", "actions/cache@v3.4.0 is built for Node 16"],
    ]);
    expect(outdated("actions/cache@v4")).toEqual([[9, "medium", "actions/cache@v4 is built for Node 20"]]);
  });

  it("flags majors built for Node 12, 16 or 20 as medium", () => {
    expect(
      outdated(
        "actions/checkout@v4",
        "actions/setup-node@v3",
        "actions/setup-python@v4",
        "aws-actions/configure-aws-credentials@v2",
        "docker/build-push-action@v2",
        "github/codeql-action/init@v3",
        "docker/metadata-action@v3",
      ),
    ).toEqual([
      [9, "medium", "actions/checkout@v4 is built for Node 20"],
      [10, "medium", "actions/setup-node@v3 is built for Node 16"],
      [11, "medium", "actions/setup-python@v4 is built for Node 16"],
      [12, "medium", "aws-actions/configure-aws-credentials@v2 is built for Node 16"],
      [13, "medium", "docker/build-push-action@v2 is built for Node 12"],
      [14, "medium", "github/codeql-action/init@v3 is built for Node 20"],
      [15, "medium", "docker/metadata-action@v3 is built for Node 12"],
    ]);
  });

  it("flags older majors on Node 24 as low, and current majors not at all", () => {
    expect(outdated("actions/checkout@v5", "actions/checkout@v7", "docker/login-action@v4", "github/codeql-action/analyze@v4")).toEqual([
      [9, "low", "actions/checkout@v5 is behind the current v7"],
    ]);
  });

  it("skips SHA pins without a version comment, branches, unknown actions and majors newer than the table", () => {
    expect(
      outdated(`actions/checkout@${SHA}`, "actions/checkout@main", "some-org/some-action@v1", "actions/checkout@v9", "actions/checkout@releases/v2"),
    ).toEqual([]);
  });

  it("reads the version from the comment on a SHA pin", () => {
    expect(
      outdated(
        `actions/checkout@${SHA} # v4.2.2`,
        `actions/setup-node@${SHA} #v3`,
        `actions/upload-artifact@${SHA} # 3.1.0`,
        `actions/checkout@${SHA} # v7.0.1`,
        `actions/checkout@${SHA} # pinned for the release`,
      ),
    ).toEqual([
      [11, "high", "actions/upload-artifact pinned to 3.1.0 no longer works"],
      [9, "medium", "actions/checkout pinned to v4.2.2 is built for Node 20"],
      [10, "medium", "actions/setup-node pinned to v3 is built for Node 16"],
    ]);
  });

  it("suggests a SHA pin to the current major for a SHA-pinned action", () => {
    const [f] = byId(ok(steps(`      - uses: actions/checkout@${SHA} # v4.2.2`)), "outdated-action");
    expect(f.snippet).toBe("uses: actions/checkout@<v7 commit SHA> # v7");
    const r = ok(steps(`      - uses: actions/checkout@${SHA} # v4.2.2`));
    expect(byId(r, "unpinned")).toEqual([]);
  });

  it("gives the current major in the fix snippet", () => {
    const [f] = byId(ok(steps("      - uses: actions/upload-artifact@v3")), "outdated-action");
    expect(f.snippet).toBe("uses: actions/upload-artifact@v7");
    expect(f.fix).toContain("immutable");
  });
});
