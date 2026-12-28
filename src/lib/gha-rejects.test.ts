import { describe, expect, it } from "vitest";
import { applyFixes, planFixes } from "./fixes";
import { WORKFLOW_FIXES, workflowFindingIds } from "./gha-fix";
import { checkWorkflow, type Finding } from "./gha-workflow";

const find = (text: string, id: string): Finding[] => {
  const r = checkWorkflow(text);
  if ("error" in r) throw new Error(r.error);
  return r.findings.filter((f) => f.id === id);
};
const titles = (text: string, id: string) => find(text, id).map((f) => f.title);
const fixed = (text: string, id: string) => applyFixes(text, WORKFLOW_FIXES, workflowFindingIds, new Set([id]));

/** A workflow with one job, "build", and these lines under it. */
const job = (body: string, more = "") => `on: push
jobs:
  build:
    runs-on: ubuntu-latest
${body}${more}`;
const steps = (body: string, more = "") => job(`    steps:\n${body}`, more);

describe("structure", () => {
  it("wants needs: to name a job, and suggests one", () => {
    const text = steps("      - run: make\n", "  deploy:\n    runs-on: ubuntu-latest\n    needs: builds\n    steps:\n      - run: ./deploy.sh\n");
    expect(find(text, "needs").map((f) => [f.line, f.fix])).toEqual([[9, "Write needs: build."]]);
    expect(find(text.replace("needs: builds", "needs:\n      [\n        build,\n      ]"), "needs")).toEqual([]);
  });

  it("wants each step to have one of uses and run, and leaves newer kinds of step alone", () => {
    expect(titles(steps("      - uses: actions/checkout@v7\n        run: make\n"), "structure")).toEqual(["A step cannot have both uses and run"]);
    expect(titles(steps("      - name: Build\n      - run: make\n"), "structure")).toEqual(["This step has no uses and no run"]);
    expect(find(steps("      - name: Wait\n        wait: setup\n"), "structure")).toEqual([]);
  });

  it("finds a missing runner, a missing on: and duplicate keys and ids", () => {
    expect(titles("on: push\njobs:\n  a:\n    steps:\n      - run: x\n", "structure")).toEqual(['Job "a" has no runs-on']);
    expect(titles("jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: x\n", "structure")).toEqual(["No on: block"]);
    expect(titles(job("    env: {A: 1}\n    steps:\n      - id: x\n        run: a\n      - id: x\n        run: b\n    env: {B: 1}\n"), "structure").sort()).toEqual(["Two steps have the id x", "env is written twice in the same block"]);
  });
});

describe("conditions", () => {
  it("knows which contexts an if: can read", () => {
    expect(titles(steps("      - if: ${{ secrets.TOKEN != '' }}\n        run: x\n"), "context")).toEqual(["secrets is not available in a step's if:"]);
    expect(titles(job("    if: env.DEPLOY == 'true'\n    steps:\n      - run: x\n"), "context")).toEqual(["env is not available in a job's if:"]);
    expect(find(steps("      - if: env.DEPLOY == 'secrets.x' && github.event.inputs.env\n        run: x\n"), "context")).toEqual([]);
  });

  it("finds an if: that is always true", () => {
    const text = steps("      - if: ${{ github.ref == 'refs/heads/main' }} && ${{ github.actor != 'bot' }}\n        run: x\n");
    expect(titles(text, "if-always")).toEqual(["This if: is always true"]);
    expect(fixed(text, "if-always")).toContain("- if: ${{ github.ref == 'refs/heads/main' && github.actor != 'bot' }}\n");
    expect(find(steps("      - if: ${{ always() }}\n        run: x\n"), "if-always")).toEqual([]);
  });

  it("finds a branch comparison that never matches", () => {
    const text = steps("      - if: github.ref == 'main' # deploy\n        run: x\n      - if: github.base_ref == 'refs/heads/main'\n        run: y\n      - if: github.ref_name == 'main' || github.ref == 'refs/tags/v1'\n        run: z\n");
    expect(find(text, "ref-compare").map((f) => f.line)).toEqual([6, 8]);
    expect(fixed(text, "ref-compare")).toContain("github.ref == 'refs/heads/main' # deploy\n");
    expect(fixed(text, "ref-compare")).toContain("github.base_ref == 'main'\n");
  });
});

describe("outputs", () => {
  it("finds outputs that nothing sets", () => {
    const text = steps("      - id: meta\n        run: echo v=1 >> $GITHUB_OUTPUT\n      - run: echo ${{ steps.meta.outputs.v }} ${{ steps.metadata.outputs.v }}\n", "  deploy:\n    runs-on: ubuntu-latest\n    needs: build\n    steps:\n      - run: echo ${{ needs.build.outputs.v }}\n  notify:\n    runs-on: ubuntu-latest\n    needs: deploy\n    steps:\n      - run: echo ${{ needs.build.result }}\n");
    expect(titles(text, "output-missing")).toEqual([
      'No step in "build" has the id metadata',
      'Job "build" has no output called v',
      'needs.build is empty: "notify" does not list it under needs',
    ]);
  });
});

describe("versions, runners and schedules", () => {
  it("finds a version that loses its zero, in steps and in a matrix", () => {
    const text = job("    strategy:\n      matrix:\n        python-version: [3.9, 3.10, '3.20', 3.12]\n    steps:\n      - uses: actions/setup-go@v7\n        with:\n          go-version: 1.20 # old\n      - uses: actions/setup-node@v7\n        with:\n          node-version: 20\n");
    expect(titles(text, "version-number")).toEqual(["python-version: 3.10 means 3.1", "go-version: 1.20 means 1.2"]);
    expect(fixed(text, "version-number")).toContain(`[3.9, "3.10", '3.20', 3.12]`);
    expect(fixed(text, "version-number")).toContain('go-version: "1.20" # old');
  });

  it("finds runner images that are gone, also through a matrix", () => {
    const text = steps("      - run: x\n").replace("ubuntu-latest", "ubuntu-20.04");
    expect(titles(text, "runner")).toEqual(["GitHub no longer has a ubuntu-20.04 runner"]);
    expect(fixed(text, "runner")).toContain("runs-on: ubuntu-24.04");
    const matrix = job("    strategy:\n      matrix:\n        os: [ubuntu-24.04, macos-13]\n    steps:\n      - run: x\n").replace("runs-on: ubuntu-latest", "runs-on: ${{ matrix.os }}");
    expect(titles(matrix, "runner")).toEqual(["GitHub no longer has a macos-13 runner"]);
    expect(find(steps("      - run: x\n").replace("ubuntu-latest", "[self-hosted, ubuntu-20.04]"), "runner")).toEqual([]);
  });

  it("reads schedules", () => {
    const cron = (c: string) => steps("      - run: x\n").replace("on: push", `on:\n  schedule:\n    - cron: "${c}"`);
    expect(titles(cron("*/2 * * * *"), "cron")).toEqual(["GitHub runs a schedule every 5 minutes at most"]);
    expect(titles(cron("0 0 3 * * *"), "cron")).toEqual(["The schedule has 6 fields instead of 5"]);
    expect(find(cron("*/15 * * * *"), "cron")).toEqual([]);
  });
});

describe("actions", () => {
  it("wants id-token: write for a sign-in with no stored key", () => {
    const text = steps("      - uses: aws-actions/configure-aws-credentials@v6\n        with:\n          role-to-assume: arn:aws:iam::123456789012:role/deploy\n          aws-region: ap-south-1\n");
    expect(titles(text, "id-token")).toEqual(["Signing in to AWS needs id-token: write"]);
    expect(find(text.replace("on: push", "on: push\npermissions:\n  id-token: write"), "id-token")).toEqual([]);
    // A job's own block replaces the one at the top
    expect(find(text.replace("on: push", "on: push\npermissions:\n  id-token: write").replace("    steps:", "    permissions:\n      contents: read\n    steps:"), "id-token")).toHaveLength(1);
  });

  it("finds artifacts that collide across a matrix", () => {
    const text = job("    strategy:\n      matrix:\n        os: [a, b]\n    steps:\n      - uses: actions/upload-artifact@v7\n        with:\n          name: dist\n          path: dist\n");
    expect(find(text, "artifact-name").map((f) => f.line)).toEqual([11]);
    expect(find(text.replace("name: dist", "name: dist-${{ matrix.os }}"), "artifact-name")).toEqual([]);
  });
});

it("plans its corrections on a workflow with several mistakes", () => {
  const text = job("    strategy:\n      matrix:\n        python-version: [3.10]\n    steps:\n      - if: github.ref == 'main'\n        run: x\n").replace("ubuntu-latest", "windows-2019");
  expect(planFixes(text, WORKFLOW_FIXES, workflowFindingIds).map((o) => o.id)).toEqual(expect.arrayContaining(["version-number", "ref-compare", "runner"]));
});
