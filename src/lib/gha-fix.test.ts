import { describe, expect, it } from "vitest";
import { lookUpPins, MAX_LOOKUPS } from "./action-pins";
import { applyFixes, planFixes } from "./fixes";
import { correctWorkflow, pinActions, unpinnedRefs, WORKFLOW_FIXES, workflowFindingIds } from "./gha-fix";

const correct = (text: string, ids: string[]) => applyFixes(text, WORKFLOW_FIXES, workflowFindingIds, new Set(ids));
const plan = (text: string) => planFixes(text, WORKFLOW_FIXES, workflowFindingIds).map((o) => o.id);
const job = (steps: string, runner = "ubuntu-latest") => `on: issues
permissions:
  contents: read
jobs:
  a:
    runs-on: ${runner}
    timeout-minutes: 5
    steps:
${steps}`;

describe("event text in scripts", () => {
  it("moves it to env and keeps the quoting right", () => {
    expect(
      correct(job('      - name: Say\n        run: |\n          echo "New: ${{ github.event.issue.title }}"\n          ./log ${{ github.event.issue.body }}'), ["injection"]),
    ).toBe(
      job(
        '      - name: Say\n        env:\n          TITLE: ${{ github.event.issue.title }}\n          BODY: ${{ github.event.issue.body }}\n        run: |\n          echo "New: ${TITLE}"\n          ./log "${BODY}"',
      ),
    );
  });

  it("adds to an env block that is there, and picks a free name", () => {
    const out = correct(job('      - env:\n          TITLE: fixed\n        run: echo "${{ github.event.issue.title }}"'), ["injection"]);
    expect(out).toContain('- env:\n          TITLE_2: ${{ github.event.issue.title }}\n          TITLE: fixed\n        run: echo "${TITLE_2}"');
  });

  it("puts env below the script when run comes first", () => {
    expect(correct(job('      - run: echo "${{ github.head_ref }}"\n        shell: bash'), ["injection"])).toContain(
      '- run: echo "${HEAD_REF}"\n        shell: bash\n        env:\n          HEAD_REF: ${{ github.head_ref }}',
    );
  });

  it("is not fooled by an apostrophe in a comment", () => {
    expect(correct(job('      - run: |\n          # don\'t stop\n          echo "${{ github.event.issue.title }}"'), ["injection"])).toContain('echo "${TITLE}"');
  });

  it("leaves scripts where a variable would be no safer or would not work", () => {
    const steps = [
      "      - run: echo '${{ github.event.issue.title }}'",
      '      - run: bash -c "echo ${{ github.event.issue.title }}"',
      "      - run: |\n          cat <<EOF\n          ${{ github.event.issue.title }}\n          EOF",
      '      - run: Write-Host "${{ github.event.issue.title }}"\n        shell: pwsh',
      "      - uses: actions/github-script@v8\n        with:\n          script: |\n            console.log(`${{ github.event.issue.title }}`)",
    ];
    for (const step of steps) expect(plan(job(step)), step).not.toContain("injection");
    expect(plan(job('      - run: echo "${{ github.event.issue.title }}"', "windows-latest"))).not.toContain("injection");
  });
});

describe("old workflow commands", () => {
  it("writes to the files that replaced them", () => {
    const line = (l: string) => correct(job(`      - run: |\n          ${l}`), ["old-command"]).split("\n").pop()!.trim();
    expect(line('echo "::set-output name=tag::$(git describe)"')).toBe('echo "tag=$(git describe)" >> "$GITHUB_OUTPUT"');
    expect(line("echo ::set-env name=A::b")).toBe('echo A=b >> "$GITHUB_ENV"');
    expect(line("echo '::add-path::/opt/bin'")).toBe(`echo '/opt/bin' >> "$GITHUB_PATH"`);
    expect(line('echo "::save-state name=pid::$!"')).toBe('echo "pid=$!" >> "$GITHUB_STATE"');
  });

  it("leaves values with an encoded line break", () => {
    expect(plan(job('      - run: echo "::set-output name=x::a%0Ab"'))).not.toContain("old-command");
  });
});

describe("blocks and versions", () => {
  const bare = `name: Deploy\non: push\n\n# the only job\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4 # code\n`;

  it("adds permissions, a timeout and concurrency, and moves old actions", () => {
    expect(correct(bare, ["permissions", "timeout", "concurrency", "outdated-action"])).toBe(
      `name: Deploy\non: push\n\npermissions:\n  contents: read\n\nconcurrency:\n  group: \${{ github.workflow }}-\${{ github.ref }}\n  cancel-in-progress: false\n\n# the only job\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    timeout-minutes: 30\n    steps:\n      - uses: actions/checkout@v7 # code\n`,
    );
  });

  it("does not take write access away from a workflow that shows it needs it", () => {
    for (const step of ["- run: git push", "- uses: peaceiris/actions-gh-pages@v4", "- run: gh release create v1"])
      expect(plan(`${bare}      ${step}\n`), step).not.toContain("permissions");
  });
});

describe("pinning", () => {
  const sha = "a".repeat(40);
  const text = `jobs:\n  a:\n    uses: Org/shared/.github/workflows/x.yml@v2\n  b:\n    steps:\n      - uses: "actions/cache/save@v5" # keep\n      - uses: ./local\n      - uses: docker://alpine:3\n      - uses: a/b@${sha} # v1\n      - uses: actions/cache@v5`;

  it("lists each action once", () => {
    expect(unpinnedRefs(text)).toEqual([
      { repo: "Org/shared", ref: "v2" },
      { repo: "actions/cache", ref: "v5" },
    ]);
  });

  it("writes the commit and keeps the tag as a comment", () => {
    const out = pinActions(text, { "org/shared@v2": sha, "actions/cache@v5": sha });
    expect(out).toContain(`uses: Org/shared/.github/workflows/x.yml@${sha} # v2`);
    expect(out).toContain(`uses: "actions/cache/save@${sha}" # v5 keep`);
    expect(out).toContain("uses: ./local");
    expect(unpinnedRefs(out)).toEqual([]);
    expect(pinActions(text, { "actions/cache@v5": "not a commit" })).toBe(text);
  });

  it("pins the version the other fixes moved to", () => {
    const out = correctWorkflow("on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4", new Set(["outdated-action"]), { "actions/checkout@v7": sha });
    expect(out).toContain(`actions/checkout@${sha} # v7`);
  });

  it("asks GitHub once per action and sends only its name and tag", async () => {
    const asked: string[] = [];
    const result = await lookUpPins([{ repo: "actions/cache", ref: "v5" }, { repo: "o/private", ref: "release/v1" }], async (url) => {
      asked.push(url);
      return url.includes("private") ? new Response("", { status: 404 }) : new Response(`${sha}\n`);
    });
    expect(asked).toEqual(["https://api.github.com/repos/actions/cache/commits/v5", "https://api.github.com/repos/o/private/commits/release%2Fv1"]);
    expect(result).toEqual({ pins: { "actions/cache@v5": sha }, missing: ["o/private@release/v1"] });
  });

  it("stops at GitHub's limit and when offline, and says so", async () => {
    const refs = Array.from({ length: MAX_LOOKUPS + 5 }, (_, i) => ({ repo: `o/r${i}`, ref: "v1" }));
    let calls = 0;
    const limited = await lookUpPins(refs, async () => (calls++, new Response("", { status: 403 })));
    expect(calls).toBeLessThanOrEqual(4);
    expect(limited.problem).toContain("60");
    expect((await lookUpPins(refs, async () => Promise.reject(new Error("offline")))).problem).toContain("could not be reached");
    const cut = await lookUpPins(refs, async () => new Response(sha));
    expect(Object.keys(cut.pins)).toHaveLength(MAX_LOOKUPS);
    expect(cut.problem).toContain("first 30");
  });
});
