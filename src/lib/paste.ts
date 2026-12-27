/**
 * What the paste-in tools do with text before they read it: tidy what copying from a chat, a README or
 * a web page adds, and work out what kind of file it is, so a file in the wrong tool can be sent on.
 */

/** Removes what is not part of the file: a Markdown code fence around it, odd spaces and line ends. */
export function cleanPaste(raw: string): string {
  let text = raw
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    // Web pages and chat apps indent with non-breaking spaces, which YAML and Docker do not accept.
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/[\u200b\u2060\ufeff]/g, "");
  // Only when the text is one fenced block; a file that merely contains a fence stays as it is.
  const fence = /^\s*(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n?[ \t]*\1\s*$/.exec(text);
  if (fence && !fence[2].includes(`\n${fence[1]}`)) text = fence[2];
  return text;
}

export interface Detected {
  /** The tool that reads it. */
  slug: string;
  /** What it is, with its article: "a Dockerfile". */
  what: string;
}

const found = (slug: string, what: string): Detected => ({ slug, what });

/** Enough to recognise a file, so that a large paste is not scanned over and over. */
const HEAD = 200_000;

const RBAC_KINDS = new Set(["Role", "ClusterRole", "RoleBinding", "ClusterRoleBinding"]);

/** The Kubernetes kinds in a YAML or JSON text, without the wrapping List. */
function kindsIn(text: string): Set<string> {
  const kinds = new Set<string>();
  for (const m of text.matchAll(/^(?:[ \t]{0,2}(?:- )?)kind:[ \t]*["']?([A-Z]\w+)|"kind"\s*:\s*"([A-Z]\w+)"/gm)) kinds.add(m[1] ?? m[2]);
  kinds.delete("List");
  return kinds;
}

const every = (kinds: Set<string>, test: (kind: string) => boolean) => kinds.size > 0 && [...kinds].every(test);

/** What a pasted text is and which tool reads it, or null when nothing fits well enough to say so. */
export function detectFile(input: string): Detected | null {
  const text = input.slice(0, HEAD).trim();
  if (text === "") return null;

  if (/\bdata\s+"aws_iam_policy_document"/.test(text) || (/^\s*["']?(?:AssumeRole)?PolicyDocument["']?\s*:/m.test(text) && /\bStatement\b/.test(text) && !/^[ \t]{0,2}apiVersion:/m.test(text)))
    return found("iam-policy-explainer", "an IAM policy");

  if (/-----BEGIN (?:TRUSTED |X509 )?CERTIFICATE-----/.test(text)) return found("ssl-certificate-decoder", "a certificate");
  if (/-----BEGIN (?:NEW )?CERTIFICATE REQUEST-----/.test(text)) return found("ssl-certificate-decoder", "a certificate request");

  if (/\bforbidden: User "[^"]+" cannot /.test(text) && !text.includes("\nName:")) return found("kubernetes-rbac-generator", "a Kubernetes “forbidden” error");

  const json = /^[{[]/.test(text);
  if (json) {
    if (/"mcpServers"\s*:/.test(text) || (/"servers"\s*:\s*\{/.test(text) && /"(?:command|url)"\s*:/.test(text))) return found("mcp-config-checker", "an MCP configuration");
    if (/"(?:resource_changes|planned_values|resource_drift)"\s*:/.test(text)) return found("terraform-plan-explainer", "a Terraform plan");
    if (/"Statement"\s*:/.test(text) && /"Effect"\s*:/.test(text)) return found("iam-policy-explainer", "an IAM policy");
  }

  if (json ? /"apiVersion"\s*:/.test(text) : /^[ \t]{0,2}(?:- )?apiVersion:/m.test(text)) {
    const kinds = kindsIn(text);
    if (every(kinds, (k) => k === "Secret")) return found("kubernetes-secret-decoder", "a Kubernetes Secret");
    if (every(kinds, (k) => k === "Ingress")) return found("ingress-to-gateway-api", "a Kubernetes Ingress");
    if (every(kinds, (k) => k === "PrometheusRule")) return found("prometheus-alert-rule-builder", "a PrometheusRule");
    if (every(kinds, (k) => RBAC_KINDS.has(k) || k === "ServiceAccount") && [...kinds].some((k) => RBAC_KINDS.has(k))) return found("kubernetes-rbac-generator", "Kubernetes RBAC YAML");
    if (every(kinds, (k) => k === "Pod") && /\bcontainerStatuses"?\s*:/.test(text)) return found("kubernetes-pod-troubleshooter", "a pod with its status");
    if (kinds.size > 0) return found("kubernetes-manifest-checker", "a Kubernetes manifest");
  }
  if (json) return null;

  if (/^\s*# \S.* (?:will be (?:created|destroyed|updated in-place|read during apply)|must be replaced)\s*$/m.test(text) || /(?:^|\s)Plan: (?:\d+ to import, )?\d+ to add, \d+ to change/.test(text))
    return found("terraform-plan-explainer", "a Terraform plan");

  if (/^[ \t]*(?:server|http|events|upstream[ \t]+[\w.-]+|location[ \t]+[^\n{]+)[ \t]*\{?[ \t]*$/m.test(text) && /^[ \t]*(?:listen|server_name|proxy_pass|fastcgi_pass|root|try_files|worker_connections|include|return|alias|server|location)[ \t][^\n:=]*[;{]/m.test(text) && !/^[ \t]{0,2}[\w.-]+:[ \t]*(?:[|>][+-]?)?$/m.test(text))
    return found("nginx-config-checker", "an nginx configuration");

  if (/^jobs:/m.test(text) && /^\s+(?:- )?(?:runs-on|uses|steps):/m.test(text)) return found("github-actions-workflow-checker", "a GitHub Actions workflow");
  if (/^services:/m.test(text) && /^\s+(?:image|build|ports|volumes|environment):/m.test(text)) return found("docker-compose-to-kubernetes", "a Compose file");
  if (/^groups:/m.test(text) && /^\s+(?:- )?(?:alert|record|expr):/m.test(text)) return found("prometheus-alert-rule-builder", "a Prometheus rule file");

  if (/^[ \t]*FROM[ \t]+\S+/m.test(text) && /^[ \t]*(?:RUN|CMD|COPY|ADD|ENTRYPOINT|WORKDIR|ENV|EXPOSE|USER|ARG|LABEL)[ \t]/m.test(text)) return found("dockerfile-checker", "a Dockerfile");

  if (
    (/^Name:[ \t]+\S/m.test(text) && /^(?:Containers|Events|Status|Node|Conditions):/m.test(text)) ||
    /^(?:NAMESPACE\s+)?NAME\s+READY\s+STATUS\s/m.test(text) ||
    /\b(?:CrashLoopBackOff|ImagePullBackOff|ErrImagePull|OOMKilled|FailedScheduling|CreateContainerConfigError)\b/.test(text) ||
    /\bexec format error\b|\bexec user process caused\b|^exec \/\S+: (?:no such file or directory|permission denied)/m.test(text)
  )
    return found("kubernetes-pod-troubleshooter", "kubectl output about a pod");

  return null;
}

/** Input for a tool that takes it as a link, such as a repository or a CIDR block. */
export interface DetectedLine extends Detected {
  params: Record<string, string>;
}

const CRON_FIELDS = /^[\d*/,\-?LW#A-Z]+$/i;

/** One line that a calculator reads, for the search box on the tools page. */
export function detectLine(input: string): DetectedLine | null {
  const text = input.trim();
  if (text === "" || text.includes("\n") || text.length > 300) return null;
  const repo = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(text);
  if (repo) return { ...found("github-repository-checkup", "a GitHub repository"), params: { repo: `${repo[1]}/${repo[2]}` } };
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2}|(?:\s*[-–/]\s*|\s+)(?:\d{1,3}\.){3}\d{1,3})$/.test(text) || /^(?=.*:)[0-9a-f:]+\/\d{1,3}$/i.test(text))
    return { ...found("cidr-subnet-calculator", "a block of addresses"), params: { cidr: text } };
  // A crontab entry: five fields, then a path. The tool separates the command from the schedule.
  if (/^(?:[\d*/,-]+\s+){4}[\d*/,\-A-Za-z]+\s+(?:[a-z_][\w-]*\s+)?\/\S/.test(text)) return { ...found("cron-expression-explainer", "a crontab line"), params: { cron: text } };
  const fields = text.split(/\s+/);
  const cron = /^(?:cron|rate)\(.+\)$/.test(text) || (fields.length >= 5 && fields.length <= 7 && /[*\d]/.test(text) && fields.every((f) => CRON_FIELDS.test(f)) && fields.filter((f) => /[*\d?]/.test(f)).length >= 3);
  return cron ? { ...found("cron-expression-explainer", "a cron expression"), params: { cron: text } } : null;
}
