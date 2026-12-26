// Checked on 26 December 2026 against Helm's own posts ("Helm 3 End of Life", 2 June 2026, and the security release of
// 7 December 2026), the Helm 4 overview, the version support pages for Helm 3 and 4, the post-renderer plugin tutorial,
// and the Helm source on main (flags.go, helpers.go, client.go, get_metadata.go) for the flag warnings, --wait and --server-side.
// The grep line was run against sample pipeline files. No Helm command was run: everything about Helm here is read, not tested.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "helm-3-end-of-life-helm-4",
  title: "Helm 3 stops getting security fixes on February 10. Your charts are the easy part",
  seoTitle: "Helm 3 end of life: dates and the move to Helm 4",
  description:
    "Helm 3 gets security fixes until February 10, 2027 and nothing after. What breaks in pipelines when you move to Helm 4, and an order to do it in.",
  date: "2026-12-26",
  tags: ["Helm", "Kubernetes", "CI/CD"],
  readingMinutes: 7,
  service: "docker-kubernetes",
  cta: "Not sure which of your pipelines still install Helm 3? I can find them, test your charts on Helm 4 and move the releases one environment at a time.",
  summary:
    "Helm 3 gets security fixes until February 10, 2027, three months later than first planned, and no releases of any kind after that. Your charts and existing releases carry over to Helm 4 without a conversion step. Pipelines need more care: post-renderers must become plugins, and --wait now needs watch permission.",
  faqs: [
    {
      q: "When does Helm 3 reach end of life?",
      a: "February 10, 2027. Bug fixes and new Kubernetes client libraries already ended with the 3.22 release in September 2026. Only security patches come out until February, and after that the project says there will be no Helm 3 releases of any kind.",
    },
    {
      q: "Do I have to change my charts for Helm 4?",
      a: "Most charts work as they are, because Helm 4 still reads chart API version v2. Render your own charts with both versions and compare the output before you trust that.",
    },
    {
      q: "Does Helm 4 switch my existing releases to server-side apply?",
      a: "No. A release that was created with client-side apply keeps using it on upgrades and rollbacks. Only releases installed fresh with Helm 4 start with server-side apply, unless you pass --server-side yourself.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "the-dates", title: "The dates, because there are two sets" },
  { id: "patch-first", title: "Patch Helm 3 today, whatever you decide" },
  { id: "find-helm-3", title: "Find every place that installs it" },
  { id: "what-breaks", title: "What breaks in a pipeline" },
  { id: "wait", title: "--wait is a different feature now" },
  { id: "server-side-apply", title: "Two clusters, two ways of applying" },
  { id: "order", title: "The order I'd do it in" },
];

const grep = `
grep -rnE 'get-helm-3|setup-helm|--post-renderer|--atomic|--no-update|helm version.*--client|registry login|--force( |$)|--dry-run( |$)' \\
  .github .gitlab-ci.yml ci scripts Dockerfile* 2>/dev/null
`;

const plugin = `
# plugin.yaml
apiVersion: v1
type: postrenderer/v1
name: kustomize-renderer
version: 0.1.0
runtime: subprocess
runtimeConfig:
  platformCommand:
    - command: \${HELM_PLUGIN_DIR}/kustomize.sh
`;

const install = `
helm plugin install ./helm-plugins/kustomize-renderer
helm upgrade --install app ./chart --post-renderer kustomize-renderer
`;

const metadata = `
helm get metadata app -n production
`;

const compare = `
for f in values-staging.yaml values-prod.yaml; do
  diff <(helm3 template app ./chart -f "$f") <(helm4 template app ./chart -f "$f") && echo "$f: same"
done
`;

export default function Article() {
  return (
    <Prose>
      <p>
        On December 6 the Helm project published seven security advisories, six of them in Helm 3. Under the original
        schedule, Helm 3 would already have been out of support for almost a month, and nobody would have owed you a fix.
      </p>
      <p>
        You got one because the maintainers <A href="https://helm.sh/blog/helm-v3-end-of-life">moved the date</A> back in June.
        They probably won&rsquo;t do it twice.
      </p>

      <H2 id="the-dates">The dates, because there are two sets</H2>
      <p>
        Plenty of pages still say November 11, 2026. That was the first plan, and the README in Helm&rsquo;s own repository
        hadn&rsquo;t caught up when I looked. These are the current ones:
      </p>
      <DataTable
        caption="What is left of Helm 3 support"
        head={["What", "Until"]}
        rows={[
          ["Bug fixes and new Kubernetes client libraries", "Ended September 9, 2026, with 3.22"],
          ["Security fixes", "February 10, 2027"],
          ["Anything at all", "Nothing after that date"],
        ]}
      />
      <p>
        The first row matters more than it looks. Helm 3.22 was built for Kubernetes 1.34 to 1.37, and no later Helm 3 will
        be built for anything newer. Kubernetes 1.38 came out ten days ago. An old Helm often works fine with a new cluster,
        but the project makes no promise about it, and from here on that gap only grows. Helm 4.3 stops at 1.37 as well
        today. The difference is that somebody is going to move that one.
      </p>

      <H2 id="patch-first">Patch Helm 3 today, whatever you decide</H2>
      <p>
        If you&rsquo;re on 3.x, go to 3.22.2 now, as its own change. Two of the fixes alter how Helm behaves, and you want to
        meet them before you also change the major version. Otherwise you&rsquo;ll have a red pipeline and two suspects.
      </p>
      <p>
        The first is about credentials. Until this release, <code>--username</code> and <code>--password</code> were sent to
        every OCI registry that a chart&rsquo;s dependencies named, including ones you&rsquo;d never heard of. Now they go only to
        the registry on the command line, so <code>helm dependency update --username ...</code> effectively ignores them and
        prints a warning. Use <code>helm registry login</code> for each registry instead. And if you ever ran that against a
        chart you don&rsquo;t control, change the password.
      </p>
      <p>
        The second hits charts whose <code>values.schema.json</code> points to a schema on another server. Install, upgrade,
        template and lint all stop with <code>external schema $ref resolution is not supported</code>. The fix is to copy the
        definitions into the chart. The <A href="https://helm.sh/blog/security-release-v4.3.3-v3.22.2">release post</A> has the full
        list, and the same changes are in Helm 4.3.3.
      </p>

      <H2 id="find-helm-3">Find every place that installs it</H2>
      <p>
        Your laptop is one place. The build server, the deploy image somebody made in 2023 and the runbook with a{" "}
        <code>curl | bash</code> in it are the others. This finds the installs, plus the flags that changed:
      </p>
      <CodeBlock lang="bash" code={grep} />
      <p>
        It won&rsquo;t see tools that carry their own copy of Helm. Argo CD, Flux and the Terraform Helm provider all do, so the
        version on your laptop makes no difference to them. Read their release notes and upgrade them separately.
      </p>

      <H2 id="what-breaks">What breaks in a pipeline</H2>
      <p>
        Charts are the calm part. Helm 4 reads the same chart format, and existing releases need no conversion. What can
        stop a deploy is the command line around them.
      </p>
      <p>
        <strong>Post-renderers.</strong> In Helm 3 you gave <code>--post-renderer</code> the path of a script. Helm 4 wants the name of an
        installed plugin, and a path fails. The script itself can stay as it is. It needs this file next to it, and an
        install step in the pipeline:
      </p>
      <CodeBlock lang="yaml" title="helm-plugins/kustomize-renderer/plugin.yaml" code={plugin} />
      <CodeBlock lang="bash" code={install} />
      <p>
        <strong>Registry logins with a path.</strong> <code>helm registry login ghcr.io/my-org</code> has to become{" "}
        <code>helm registry login ghcr.io</code>.
      </p>
      <p>
        <strong>Options that are gone.</strong> <code>helm version --client</code> and <code>helm repo add --no-update</code>{" "}
        were removed. An old script that still passes one of them stops right there.
      </p>
      <p>
        <strong>Options that only complain.</strong> <code>--atomic</code> is now <code>--rollback-on-failure</code> and{" "}
        <code>--force</code> is <code>--force-replace</code>. A bare <code>--dry-run</code> should say <code>client</code> or{" "}
        <code>server</code>. The old spellings still work and print a warning, so they can wait for a quiet afternoon.
      </p>

      <H2 id="wait">--wait is a different feature now</H2>
      <p>
        This is the one I&rsquo;d test hardest, because the flag looks unchanged. Helm 3 asked the cluster every few seconds
        whether things were ready yet. Helm 4 opens a watch and follows each object until it has settled, custom resources
        included.
      </p>
      <p>
        That needs a permission your deploy account may not have. The old way got by with <code>list</code> on the resources
        it polled. The new one needs <code>list</code> and <code>watch</code> on everything in the chart. If somebody wrote a
        careful, narrow role for your CI, that&rsquo;s the role that comes up short.{" "}
        <A href="/tools/kubernetes-rbac-generator">Read it back</A> before the first Helm 4 run. The same goes for{" "}
        <code>--rollback-on-failure</code>, which switches waiting on for you.
      </p>
      <p>
        It can also wait for longer. A custom resource that never reports ready was invisible to Helm 3. Now it can hold the
        release until the timeout. While you sort that out, <code>--wait=legacy</code> brings the old behaviour back.
      </p>

      <H2 id="server-side-apply">Two clusters, two ways of applying</H2>
      <p>
        Helm 4 installs new releases with server-side apply, where the cluster keeps track of who set which field. Releases
        that already exist keep the old method, upgrade after upgrade, until you say otherwise.
      </p>
      <p>
        It&rsquo;s a sensible default with an odd result. Say production was installed in 2023 and staging gets rebuilt every
        month. After you switch, staging is on server-side apply and production isn&rsquo;t. A conflict with a controller that
        also writes to your Deployment, or with someone&rsquo;s <code>kubectl edit</code>, shows up in one and not in the
        other. Ask each release which one it uses:
      </p>
      <CodeBlock lang="bash" code={metadata} />
      <p>
        There&rsquo;s an <code>APPLY_METHOD</code> line in the output. I&rsquo;d move staging and production to the same answer on
        purpose, with <code>--server-side=true</code> on one release at a time. If a conflict appears, find out who else is
        writing that field. <code>--force-conflicts</code> makes the message go away and leaves the argument running.
      </p>

      <H2 id="order">The order I&rsquo;d do it in</H2>
      <ol>
        <li>Patch to 3.22.2 everywhere and let a normal week of deploys go through.</li>
        <li>
          Install Helm 4 next to it under another name and compare what the two render:
          <CodeBlock lang="bash" code={compare} />
        </li>
        <li>Fix the post-renderers, logins and removed options. Do it in the same commit that changes the version.</li>
        <li>Switch staging. Deploy something, then roll it back, because rollback is the part nobody tests.</li>
        <li>Switch production, one release first.</li>
      </ol>
      <p>
        Once a release has been upgraded with Helm 4, keep using Helm 4 on it. I found no promise in the docs that Helm 3 can
        take it back, and a laptop with the old version is an easy way to find out by accident. So upgrade the
        laptops the same day.
      </p>
      <p>
        Six weeks is enough for this. It&rsquo;s a poor thing to discover in March, when the next advisory comes out and your
        version isn&rsquo;t on the list. If the chart itself needs attention too,{" "}
        <A href="/blog/helm-chart-dev-prod-values">these are the lines I check first</A>, and a cluster upgrade has{" "}
        <A href="/blog/kubernetes-1-38-upgrade">its own list</A>.
      </p>
    </Prose>
  );
}
