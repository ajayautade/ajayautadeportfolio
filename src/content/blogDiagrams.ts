import {
  Activity, ArrowRightLeft, Bell, Box, Boxes, Cable, ChartSpline,
  ClipboardList, Clock, Cloud, Container, Database, FileCode2, FileDiff,
  FileKey, Files, Fingerprint, FolderInput, FolderOpen, Gauge, GitBranch,
  Globe, History, KeyRound, Laptop, Layers, ListChecks, LockKeyhole,
  MessagesSquare, Network, Package, Receipt, RefreshCw, ScrollText, Search,
  Server, Settings, Download, HeartPulse, Pin, ShieldCheck, Target, TestTube, TriangleAlert, Undo2,
  User, UserCheck, Users, Workflow, Hourglass, Scale, Import, FileCode, HardDrive, Trash2,
  type LucideIcon,
} from "lucide-react";

type Node = [label: string, headingId: string, explanation: string];

export interface BlogDiagram {
  title: string;
  kind: "flow" | "branch" | "parts";
  icons: [LucideIcon, LucideIcon, LucideIcon];
  nodes: [Node, Node, Node];
}

// Heading IDs point to the existing article sections. Only the current diagram goes to the browser.
export const blogDiagrams: Record<string, BlogDiagram> = {
  "linux-confusedtcp-cve-2026-157840": {
    title: "What to do this week",
    kind: "flow",
    icons: [Search, ShieldCheck, RefreshCw],
    nodes: [
      ["Check for a fix", "fixed", "Debian has one. Ubuntu and Amazon Linux were still working on theirs on 2 January."],
      ["Add the rule", "rule", "One iptables rule drops the fake network error the attack needs."],
      ["Patch and reboot", "after", "Install the fixed kernel, reboot, then take the rule out again."],
    ],
  },
  "kubernetes-owner-reference-cve-2026-126533": {
    title: "How it works, and how to stop it",
    kind: "flow",
    icons: [User, ShieldCheck, RefreshCw],
    nodes: [
      ["A user creates an object", "what", "A specially written name in it sends the garbage collector to the user's own pod, token included."],
      ["Block it today", "policy", "A policy stops that request while you plan the upgrade."],
      ["Upgrade", "versions", "1.37.4, 1.36.8 and 1.35.12 stop it for good."],
    ],
  },
  "docker-localhost-registry-http-https-client": {
    title: "Is localhost still allowed to use HTTP?",
    kind: "branch",
    icons: [Settings, Laptop, Server],
    nodes: [
      ["Your daemon.json", "why", "Docker 29.10 looks at whether you set insecure-registries yourself."],
      ["Not set", "names", "Localhost and 127.0.0.1 both work over HTTP, as they always did."],
      ["Set for another registry", "fix", "Your list is the whole list. Add localhost:5000 to it and reload Docker."],
    ],
  },
  "ansible-ubuntu-26-04-become-timeout": {
    title: "Why Ansible waits for nothing",
    kind: "flow",
    icons: [Hourglass, Download, Undo2],
    nodes: [
      ["sudo asks in a new way", "cause", "Its question starts with other words, so Ansible misses it and waits until the time runs out."],
      ["Upgrade Ansible", "upgrade", "Versions from 2 November 2026 know both kinds of sudo."],
      ["Or use the old sudo", "workaround", "Ubuntu still has it as sudo.ws. One line per group of hosts switches back."],
    ],
  },
  "docker-exec-format-error-arm64-amd64": {
    title: "Three checks, in this order",
    kind: "flow",
    icons: [Scale, FileCode2, ScrollText],
    nodes: [
      ["Image and machine", "compare", "One ARM and one x86? Build the image for the machine you have, or for both."],
      ["The file inside", "label", "Docker's label can be wrong. The file command tells you what's really in there."],
      ["The start script", "script", "Without #!/bin/sh on the first line you get the same error."],
    ],
  },
  "openssh-10-7-ssh-keygen-default": {
    title: "What to do about the new default",
    kind: "flow",
    icons: [FileKey, Search, Server],
    nodes: [
      ["Name the key", "scripts", "Add -t ed25519 and -f to every call, so the type and the file name stay what your script expects."],
      ["Find the rest", "find", "One grep lists the ssh-keygen lines that don't say a type."],
      ["Test a server", "next-release", "Switch off the two older methods on a test server and see which clients can't connect."],
    ],
  },
  "linux-cve-2026-98432-reboot": {
    title: "From an installed fix to a running one",
    kind: "flow",
    icons: [Search, ListChecks, ShieldCheck],
    nodes: [
      ["Running kernel", "running", "uname -r shows the kernel in memory. The files in /boot show what an update left on disk."],
      ["Fixed version", "versions", "Compare it with the first fixed version for your distribution. If it's older, reboot."],
      ["Can't reboot yet", "firewall", "A small firewall rule drops the packets an attacker needs. Remove it after the reboot."],
    ],
  },
  "docker-hub-incorrect-username-or-password-github-actions": {
    title: "Where your images can come from",
    kind: "branch",
    icons: [Container, Globe, Package],
    nodes: [
      ["Docker Hub today", "find", "Any image name without a registry in front comes from there. So does BuildKit in setup-buildx."],
      ["Official images", "official", "Take them from public.ecr.aws/docker/library. No AWS account needed."],
      ["The others", "rest", "Use your own Docker Hub token, or keep a copy in your own registry."],
    ],
  },
  "github-app-token-without-private-key": {
    title: "Three steps to a workflow without the key",
    kind: "flow",
    icons: [UserCheck, Workflow, Trash2],
    nodes: [
      ["Trust", "policy", "The app gets a policy: this repository, this workflow file, this branch and only these events."],
      ["Use", "workflow", "The workflow asks for a token with a client ID and the few permissions it needs."],
      ["Delete", "delete", "Remove the secret and the key. Old copies work until the key is gone from the app."],
    ],
  },
  "github-cli-expiring-tokens": {
    title: "One login, and the copies of it",
    kind: "parts",
    icons: [Files, KeyRound, RefreshCw],
    nodes: [
      ["Copies", "copies", "A token in a shell profile, .npmrc or .env doesn't renew. It stops within hours."],
      ["gh auth token", "ask", "Renews the token if needed and prints it. Call it each time you need one."],
      ["Old logins", "switch", "They stay as they are until you sign out and in again. Signing out revokes the old token."],
    ],
  },
  "chrome-p-256-ca-certificates-march-2027": {
    title: "Which key in the chain counts",
    kind: "parts",
    icons: [Globe, FileKey, RefreshCw],
    nodes: [
      ["Your certificate", "not-affected", "A P-256 key here is fine. Chrome doesn't look at this one."],
      ["The CAs above it", "check-one", "One P-256 key among the intermediates or the root and Chrome shows a full-page warning from March 15."],
      ["A new certificate", "replace", "Get a new one now, then look at the chain again. It can come from the same intermediate."],
    ],
  },
  "hashicorp-breach-terraform-checklist": {
    title: "Three things to look at after the breach",
    kind: "branch",
    icons: [LockKeyhole, KeyRound, Database],
    nodes: [
      ["Lock file", "lock-file", "Keep it in git and make init read-only in CI, so a changed provider fails the job."],
      ["Tokens", "tokens", "Delete the ones nobody can explain. Give the rest an end date and one project."],
      ["State copy", "state-copy", "HCP Terraform was away for six days. A copy of the state lets you carry on somewhere else."],
    ],
  },
  "nodejs-json-parse-cve-2026-143945": {
    title: "From a version number to a safe server",
    kind: "flow",
    icons: [TestTube, Search, Container],
    nodes: [
      ["Check", "check", "One command in its own process. false 3 means broken, true 10001 means fine."],
      ["Find", "find-it", "Look in the code, in the images and in the running pods. Tags without a number can be Node 26 too."],
      ["Replace", "fix", "Upgrade to 26.15.1, rebuild with a fresh base image and restart every process."],
    ],
  },
  "kubernetes-cpu-pressure-psi": {
    title: "What a waiting pod tells you",
    kind: "branch",
    icons: [Gauge, Hourglass, ChartSpline],
    nodes: [
      ["Used or waiting", "same-usage", "Usage was 2.0 CPUs in both tests. Pressure was 0% in one and 99% in the other."],
      ["Limit or full node", "what-to-do", "Waiting on a quiet node points to the pod's own limit. Waiting on a full node means too much work."],
      ["Over time", "prometheus", "Graph it for a week before you pick a number for the alert."],
    ],
  },
  "kubectl-kuberc-confirm-delete": {
    title: "What the kuberc file changes",
    kind: "parts",
    icons: [Trash2, ShieldCheck, FileCode2],
    nodes: [
      ["Deletes", "delete", "kubectl shows what it will remove and waits for your answer."],
      ["Login plugins", "plugins", "Only the programs you list may start when a kubeconfig asks for one."],
      ["Scripts", "scripts", "Set KUBERC=off there. A script has nobody to answer the question."],
    ],
  },
  "alb-502-bad-gateway-keep-alive": {
    title: "What to check when a 502 shows up",
    kind: "branch",
    icons: [ScrollText, Hourglass, RefreshCw],
    nodes: [
      ["Access log", "who-sent-it", "Field 10 says who made the error. A dash means the load balancer never got an answer it could use."],
      ["Now and then", "the-race", "The app closed a quiet connection while a request was on its way. Make the app wait longer than the load balancer."],
      ["On a release", "deploys", "Old containers stopped with requests inside. Finish them first, and wait a little on Kubernetes."],
    ],
  },
  "docker-permission-denied-non-root-user": {
    title: "Where the write can fail",
    kind: "parts",
    icons: [FolderOpen, HardDrive, UserCheck],
    nodes: [
      ["Image", "the-folder", "WORKDIR made the folder as root. Create the ones the app writes to with its own user ID."],
      ["Volume", "volumes", "Files on a volume keep the owner they had, whatever the new image says. Change it once."],
      ["Pod", "kubernetes", "The kubelet can't check a user name, so give it a number. A group makes the volume writable."],
    ],
  },
  "npm-trusted-publishing-token-deadline": {
    title: "What the publish step does with an old token around",
    kind: "flow",
    icons: [Workflow, ArrowRightLeft, KeyRound],
    nodes: [
      ["Job", "setup", "The job asks GitHub for a short-lived identity token. It needs id-token: write for that."],
      ["Exchange", "when-it-fails", "npm checks the repository and workflow file name, then swaps the identity for a publish token."],
      ["Fallback", "the-fallback", "If the swap fails, npm uses any older token it can find. Remove that token before you test."],
    ],
  },
  "rds-postgresql-14-extended-support-cost": {
    title: "What can happen to a version 14 instance on March 1",
    kind: "branch",
    icons: [Receipt, Database, TriangleAlert],
    nodes: [
      ["Do nothing", "the-bill", "The default setting keeps the database running on 14 and starts the charge per vCPU-hour."],
      ["Upgrade first", "pre-checks", "Run the queries, rehearse on a restored snapshot, then go straight to a newer version."],
      ["Opt out", "opt-out", "RDS picks the moment for a forced upgrade. If its checks fail, you are billed anyway."],
    ],
  },
  "secrets-in-docker-image-layers": {
    title: "Where a deleted file goes",
    kind: "parts",
    icons: [Layers, Trash2, ShieldCheck],
    nodes: [
      ["COPY layer", "getting-it-back", "The key is stored here, and everyone who pulls the image downloads it."],
      ["rm layer", "the-dockerfile", "This one only holds a marker that hides the file. Nothing underneath is removed."],
      ["Secret mount", "keep-it-out", "The file exists during one command and is never written to any layer."],
    ],
  },
  "terraform-minimal-refresh": {
    title: "How a minimal plan treats each resource",
    kind: "flow",
    icons: [FileCode2, FileDiff, Cloud],
    nodes: [
      ["Compare", "how-it-decides", "Your code is compared with the saved state first, without asking the cloud."],
      ["Unchanged", "what-it-misses", "No difference means no refresh, so a manual change to this resource stays unseen."],
      ["Changed", "refresh-false", "Terraform reads this one for real and plans it again before showing it to you."],
    ],
  },
  "azure-storage-outage-december-2026-lessons": {
    title: "Three things to look at in your own setup",
    kind: "parts",
    icons: [Server, Hourglass, Bell],
    nodes: [
      ["Agents", "agents", "Anything that reaches every machine is a deployment. Try it on two or three nodes first."],
      ["Timeouts", "timeouts", "A dependency that accepts a request and never answers can hold it for minutes."],
      ["Alerts", "alerts", "Keep one check outside the provider, so the outage doesn't take your warning with it."],
    ],
  },
  "helm-3-end-of-life-helm-4": {
    title: "What each change can do to a deploy",
    kind: "parts",
    icons: [Workflow, Hourglass, Layers],
    nodes: [
      ["Command line", "what-breaks", "Post-renderers have to become plugins, and two options that old scripts use are gone."],
      ["Waiting", "wait", "--wait now watches every object in the chart, so the deploy account needs the watch permission."],
      ["Applying", "server-side-apply", "New releases use server-side apply. Releases that already exist keep the old way."],
    ],
  },
  "postgresql-19-repack-concurrently": {
    title: "What a concurrent repack does",
    kind: "flow",
    icons: [Files, History, ArrowRightLeft],
    nodes: [
      ["Copy", "repack", "Live rows go to a new file while the application keeps reading and writing the old one."],
      ["Catch up", "before-you-run-it", "Changes made meanwhile are applied to the copy. All of this needs free disk space."],
      ["Swap", "the-old-fix", "Everybody is locked out only here. VACUUM FULL holds that lock from start to finish."],
    ],
  },
  "dependabot-alerts-paused-inactive-repositories": {
    title: "What to do with a repository that went quiet",
    kind: "branch",
    icons: [Search, Server, ShieldCheck],
    nodes: [
      ["No push for a year", "what-changed", "GitHub switches the alerts off and archives the open ones. Nothing is deleted."],
      ["Still running", "sort-them", "Turn alerts back on today. The archived ones return and the year starts again."],
      ["Keep it on", "keep-it-on", "An enforced security configuration stops GitHub from switching alerts off again."],
    ],
  },
  "github-actions-secrets-in-logs": {
    title: "How a value reaches the log",
    kind: "flow",
    icons: [KeyRound, Search, ScrollText],
    nodes: [
      ["Secret", "exact-match", "The runner gets the value and works out a few encodings of it when the job starts."],
      ["Match", "what-gets-through", "Each line is searched for exactly those strings. One extra newline makes a different string."],
      ["New value", "add-mask", "Tokens your job creates are unknown to the runner until you register them."],
    ],
  },
  "ai-agent-kubernetes-read-only-access": {
    title: "Three limits, from the cluster outwards",
    kind: "parts",
    icons: [UserCheck, Clock, Box],
    nodes: [
      ["Account", "the-account", "A ServiceAccount with the view role, in the namespaces you choose and no others."],
      ["Token", "the-kubeconfig", "It runs out after an hour, and the agent runs where your own kubeconfig doesn't exist."],
      ["Changes", "changes", "The agent proposes them in a pull request. Your pipeline applies them."],
    ],
  },
  "github-actions-lockfile": {
    title: "From a movable tag to one fixed commit",
    kind: "flow",
    icons: [FileCode2, LockKeyhole, ShieldCheck],
    nodes: [
      ["Workflow", "create-it", "The workflow names a readable version. The extension narrows loose tags to an exact release."],
      ["actions.lock", "what-is-in-it", "The lockfile records the commit behind each version, including actions used inside other actions."],
      ["Run", "check-in-ci", "GitHub runs the locked commit. A check on pull requests catches a workflow and lockfile that no longer match."],
    ],
  },
  "github-actions-pull-request-target-blocked": {
    title: "Two workflows instead of one risky one",
    kind: "flow",
    icons: [TestTube, FileDiff, MessagesSquare],
    nodes: [
      ["Test", "choose-a-fix", "The pull_request workflow runs the contributor's code with a read-only token and no secrets."],
      ["Result", "split-the-workflow", "It leaves a small file behind. The second workflow treats that file as untrusted and checks every value."],
      ["Comment", "allow-it", "Only the second workflow can write to the pull request, and it never runs the contributor's code."],
    ],
  },
  "mcp-server-security-config": {
    title: "What a local MCP server gets from you",
    kind: "parts",
    icons: [KeyRound, Package, Container],
    nodes: [
      ["Tokens", "secrets", "Keep them out of the file and make each one small enough that losing it is an inconvenience."],
      ["Code", "pin-versions", "An exact version or an image digest decides what runs, instead of whatever was released last."],
      ["Reach", "containers", "A container with one read-only folder and no network limits the damage when the first two fail."],
    ],
  },
  "tls-certificate-lifetime-47-days": {
    title: "Three things to get right before lifetimes shrink",
    kind: "flow",
    icons: [Search, RefreshCw, Bell],
    nodes: [
      ["Find", "find-certificates", "List the certificates visitors really receive, who issued them and what renews them."],
      ["Renew", "fix-automation", "Renew at two thirds of the lifetime, not on a fixed number of days, and reload the server afterwards."],
      ["Alert", "fix-alerts", "Set the threshold below the days normally left at renewal, so an alert means a renewal failed."],
    ],
  },
  "kubernetes-1-38-upgrade": {
    title: "Where a 1.38 upgrade can go wrong",
    kind: "branch",
    icons: [ListChecks, Server, UserCheck],
    nodes: [
      ["Your cluster", "should-you-upgrade", "Check the version you are on first. Two kinds of problem need a look before you start."],
      ["Won't start", "stops-a-component", "Removed feature gates, one user namespace ID range and badly quoted env files stop a component or container."],
      ["Won't accept", "logins", "OIDC keys above 4096 bits are rejected at sign-in, and strict IP checks refuse some manifests."],
    ],
  },
  "managed-kubernetes-pricing-eks-gke-aks": {
    title: "What makes up the price of a cluster",
    kind: "parts",
    icons: [Receipt, Server, History],
    nodes: [
      ["Cluster fee", "cluster-fee", "A fixed amount per cluster for the control plane. Free tiers and credits only change this part."],
      ["Nodes", "same-cluster", "The machines your pods run on. On a working cluster this is the larger number."],
      ["Version age", "old-versions", "A cluster left on an old version can cost six times the normal fee, depending on the provider."],
    ],
  },
  "ecs-fargate-pricing": {
    title: "Where the money goes in a small Fargate service",
    kind: "parts",
    icons: [Container, Network, Clock],
    nodes: [
      ["Tasks", "task-prices", "Billed for the vCPU and memory you ask for, per second, whether or not the task is busy."],
      ["Around them", "whole-service", "A load balancer, public addresses and perhaps a NAT gateway. Together they can cost as much as the tasks."],
      ["Hours", "part-time", "A stopped task costs nothing, so jobs and test environments can be cheap. The load balancer keeps running."],
    ],
  },
  "outsourcing-devops-cost": {
    title: "What crosses the line, and what stays with you",
    kind: "flow",
    icons: [KeyRound, Workflow, Undo2],
    nodes: [
      ["Keep", "keep", "Accounts, root access, decisions about risk and the final yes to production stay in your company."],
      ["Hand over", "hand-over", "Work with a clear end: a pipeline, a backup with a restore test, an overdue upgrade."],
      ["Be able to leave", "leaving", "Code in your repositories, resources in your accounts, and access you can remove in one step."],
    ],
  },
  "devops-vs-cloud-vs-platform-engineer-vs-sre": {
    title: "Pick the engineer from the problem",
    kind: "branch",
    icons: [Search, GitBranch, Users],
    nodes: [
      ["Your problem", "start-from-the-problem", "Describe what goes wrong in one sentence before you choose a job title."],
      ["One product", "devops-engineer", "Slow releases point to a DevOps engineer. An unclear or expensive account points to a cloud engineer."],
      ["Many teams", "platform-engineer", "The same deployment problem in several teams points to a platform engineer. Missed uptime targets point to an SRE."],
    ],
  },
  "github-actions-web-identity-token-could-not-be-validated": {
    title: "What AWS checks before it reads your trust policy",
    kind: "flow",
    icons: [Fingerprint, Search, ShieldCheck],
    nodes: [
      ["Token", "compare-the-two-sides", "GitHub signs a token with an issuer, an audience and a subject. Print those three claims first."],
      ["Provider", "issuer", "AWS looks for a provider with exactly that issuer in the role's account, and for the audience on its list."],
      ["Trust policy", "what-it-means", "Only a valid token gets this far. A mismatch here gives the other error, Not authorized."],
    ],
  },
  "kubernetes-forbidden-rbac-error": {
    title: "From a Forbidden message to a rule that works",
    kind: "flow",
    icons: [Search, UserCheck, ShieldCheck],
    nodes: [
      ["Message", "read-the-message", "The error names the user, verb, resource, API group and namespace. Those are the five values the rule needs."],
      ["can-i", "confirm", "Ask the API server the same question with --as. It should say no now, and yes after the fix."],
      ["Role and binding", "fix", "Grant that one request in that one namespace, and bind it to the user from the message."],
    ],
  },
  "kubernetes-cross-az-traffic-cost": {
    title: "Where cross-zone traffic comes from",
    kind: "branch",
    icons: [ArrowRightLeft, Boxes, Network],
    nodes: [
      ["Services", "traffic-distribution", "A Service spreads traffic over every zone by default. trafficDistribution keeps it near the caller."],
      ["Pod placement", "spread-the-pods", "Traffic can only stay in a zone that has enough pods of the service it calls."],
      ["Edges", "load-balancers-and-nat", "Load balancers in instance mode and a shared NAT gateway add crossings of their own."],
    ],
  },
  "eks-auto-mode-pricing": {
    title: "What an Auto Mode node costs",
    kind: "parts",
    icons: [Server, Receipt, Scale],
    nodes: [
      ["EC2 price", "discounts", "The instance is billed by EC2 as usual. Savings Plans, Reserved Instances and Spot lower this part."],
      ["Management fee", "fee-by-instance", "A fee per instance-hour that depends on the type. No discount applies to it."],
      ["Break-even", "break-even", "The fee pays for itself with fewer nodes, or with less time spent looking after them."],
    ],
  },
  "ingress-nginx-retirement-gateway-api-migration": {
    title: "Move traffic without a gap",
    kind: "flow",
    icons: [Search, ArrowRightLeft, Globe],
    nodes: [
      ["Take stock", "do-you-run-it", "Find the controller, then list which annotations your Ingresses really use."],
      ["Run both", "migration-order", "The new Gateway gets its own address, so you can test it while ingress-nginx still serves users."],
      ["Move DNS", "move-dns", "Switch one host at a time. Going back is the same DNS change in reverse."],
    ],
  },
  "aws-accessdenied-not-authorized-to-perform": {
    title: "Which policy refused the call?",
    kind: "branch",
    icons: [ScrollText, KeyRound, ShieldCheck],
    nodes: [
      ["Message ending", "read-the-message", "The last part of the error names the type of policy that refused the request."],
      ["No Allow", "no-policy-allows", "Nothing allowed the action. Add an Allow in the policy type the message names, on the ARN it shows."],
      ["Explicit deny", "explicit-deny", "A Deny statement matched, and it beats every Allow. Find that statement before changing anything else."],
    ],
  },
  "kubernetes-oomkilled-exit-code-137": {
    title: "What ended the container?",
    kind: "branch",
    icons: [Search, Gauge, Server],
    nodes: [
      ["Last state", "confirm-it", "Read the reason next to exit code 137. OOMKilled means memory; Error usually means a probe or an expired grace period."],
      ["Own limit", "sizing", "The container reached its memory limit. Look for a leak, then set the limit from measured peaks."],
      ["Full node", "limit-or-node", "The node ran out of memory and the kernel picked a victim. Look for the pod using far more than it requested."],
    ],
  },
  "kubernetes-pod-pending-failedscheduling": {
    title: "Why the scheduler cannot place the pod",
    kind: "branch",
    icons: [Hourglass, Scale, Server],
    nodes: [
      ["Read the event", "read-the-event", "FailedScheduling lists every node and the rule that ruled it out."],
      ["Requests", "common-causes", "The scheduler counts requested CPU and memory, not what the nodes actually use."],
      ["No pod at all", "no-pod-at-all", "If the pod was never created, a quota or webhook refused it. The ReplicaSet says why."],
    ],
  },
  "terraform-import-existing-aws-resources": {
    title: "From a console resource to a clean plan",
    kind: "flow",
    icons: [Import, FileCode, ListChecks],
    nodes: [
      ["Import block", "import-blocks", "Name the address in your code and the ID AWS knows the resource by."],
      ["Generated code", "clean-up", "Let Terraform draft the resource, then remove defaults and hard-coded IDs."],
      ["No changes", "a-safe-order", "Apply only when the plan shows imports and nothing to add, change or destroy."],
    ],
  },
  "aws-idle-resources-cost": {
    title: "Where an idle account keeps spending",
    kind: "parts",
    icons: [HardDrive, Globe, Trash2],
    nodes: [
      ["Storage", "the-usual-suspects", "Unattached volumes, old snapshots and logs that never expire bill for what they hold."],
      ["Find it", "find-them", "A few AWS CLI commands list them, region by region."],
      ["Remove it", "delete-safely", "Check tags and code, snapshot when unsure, then delete."],
    ],
  },
  "kubernetes-imagepullbackoff": {
    title: "Follow the image from the registry to the node",
    kind: "flow",
    icons: [Package, KeyRound, Download],
    nodes: [
      ["Image name", "error-messages", "Start with the exact image string the pod asks for. A tag that was never pushed gives a not found error."],
      ["Credentials", "common-causes", "A private registry needs a pull secret in the pod's namespace, or a node role that can read it."],
      ["Node pull", "pull-policy", "The node pulls only when the image is not cached, so one node can fail where another succeeded."],
    ],
  },
  "github-actions-pin-commit-sha": {
    title: "From a moving tag to a reviewed update",
    kind: "flow",
    icons: [GitBranch, Pin, RefreshCw],
    nodes: [
      ["Tag", "tags-move", "A tag like v4 can be moved to new code, and your next run uses it without review."],
      ["Commit SHA", "how-to-pin", "A full 40-character SHA always means the same code. Keep the version in a comment beside it."],
      ["Dependabot", "dependabot", "Dependabot opens a pull request that moves the SHA and the comment to the new release."],
    ],
  },
  "kubernetes-liveness-readiness-startup-probes": {
    title: "What each probe does when it fails",
    kind: "parts",
    icons: [Clock, Network, HeartPulse],
    nodes: [
      ["Startup", "timings", "Holds the other probes back until the app has started, so a slow start is not treated as a crash."],
      ["Readiness", "three-probes", "Takes the pod out of the Service while it cannot serve. The container keeps running."],
      ["Liveness", "mistakes", "Restarts a stuck container. Keep it to the process itself, never its dependencies."],
    ],
  },
  "aws-3-tier-architecture-terraform": {
    title: "Follow a request through the three tiers",
    kind: "flow",
    icons: [Network, Server, Database],
    nodes: [
      ["Load balancer", "the-layout", "The public load balancer receives the request and sends it to a healthy application server."],
      ["EC2 app", "scaling", "The app runs on private EC2 instances. The scaling group can add instances as demand grows."],
      ["MySQL", "chained-security-groups", "Only the app tier needs to reach the database. The security group allows connections from that tier."],
    ],
  },
  "aws-nat-gateway-cost": {
    title: "What adds to the NAT bill?",
    kind: "parts",
    icons: [Clock, Database, ArrowRightLeft],
    nodes: [
      ["Gateway hours", "two-charges", "An idle gateway still costs money. Count how many gateways stay provisioned and for how long."],
      ["Data processed", "worked-example", "The gateway also charges for traffic it processes. The example shows what changes when S3 traffic takes another route."],
      ["Data transfer", "data-transfer", "Check where the bytes travel. Internet and cross-zone transfer can add charges beyond NAT processing."],
    ],
  },
  "django-react-docker-compose-production": {
    title: "Where does a notes request go?",
    kind: "flow",
    icons: [Globe, Server, Database],
    nodes: [
      ["Nginx", "one-door", "The browser reaches one public entry point. Nginx forwards the request to the app inside Compose."],
      ["Django", "static-files", "Django handles API requests. WhiteNoise serves the files that make up the React interface."],
      ["MySQL", "startup-order", "Saving a note needs a working database. The app waits for MySQL to become healthy before starting."],
    ],
  },
  "do-you-need-kubernetes-small-team": {
    title: "Does your team need a cluster?",
    kind: "branch",
    icons: [Users, Box, Boxes],
    nodes: [
      ["Team needs", "checklist", "Which deployment problem would a cluster solve, and who would maintain it? Compare the two paths below."],
      ["A few services", "alternatives", "One or two services can often run on a single VM with Compose or a managed container service."],
      ["Shared platform", "signals", "Several teams deploying independently may benefit from shared rollout rules and scheduling. Check whether the benefit covers the upkeep."],
    ],
  },
  "ecs-fargate-github-actions-terraform": {
    title: "From infrastructure to a running task",
    kind: "flow",
    icons: [Layers, Workflow, Boxes],
    nodes: [
      ["Terraform", "the-split", "Terraform sets up the network, registry and ECS service. These resources outlive a single release."],
      ["GitHub Actions", "the-pipeline", "A push builds an image tagged with the commit ID, so the release can be traced back to its source."],
      ["Fargate", "deploy-step", "The workflow registers a new task definition and updates the service. Fargate runs the new containers."],
    ],
  },
  "ecs-or-eks-small-team": {
    title: "Which AWS container service fits?",
    kind: "branch",
    icons: [ListChecks, Box, Boxes],
    nodes: [
      ["Requirements", "the-difference", "Start with the tools your workload depends on. Do you need the Kubernetes API or simply a place to run containers?"],
      ["ECS", "when-ecs", "For an AWS-only team, ECS on Fargate can run containers without requiring Kubernetes upgrades."],
      ["EKS", "when-eks", "If your deployments depend on Kubernetes operators or tooling, EKS keeps that interface. Budget time for upgrades."],
    ],
  },
  "eks-cluster-cost-per-month": {
    title: "What keeps the cluster bill running?",
    kind: "parts",
    icons: [Network, Server, Cable],
    nodes: [
      ["Control plane", "extended-support", "The cluster has an hourly charge even with no worker nodes. The Kubernetes support window affects that rate."],
      ["Worker nodes", "the-bill", "The example pays for two EC2 instances. Compare their running hours and sizes with the workload they serve."],
      ["Networking", "what-stands-out", "The load balancer and NAT gateway have their own costs. A quiet app can still have a substantial networking bill."],
    ],
  },
  "freelance-devops-engineer-cost": {
    title: "From first conversation to handover",
    kind: "flow",
    icons: [ClipboardList, Receipt, KeyRound],
    nodes: [
      ["Choose scope", "the-scope", "Describe the problem and agree on the deliverables. Write down how you will know the work is complete."],
      ["Agree on price", "how-it-works", "For a fixed project, confirm the total and the payment milestones before work starts."],
      ["Take ownership", "what-you-own", "At handover, check that your team has the repositories, account access and notes needed to run the system."],
    ],
  },
  "github-actions-aws-oidc-terraform": {
    title: "How a workflow gets temporary access",
    kind: "flow",
    icons: [Fingerprint, ShieldCheck, Container],
    nodes: [
      ["GitHub token", "how-oidc-works", "GitHub issues a signed token describing the workflow run, including where it came from."],
      ["Role trust", "terraform-role", "AWS checks the token against the role’s trust policy. The example limits access to the intended repository and branch."],
      ["ECR push", "terraform-policy", "The workflow uses temporary credentials. The role policy limits which repository can receive the image."],
    ],
  },
  "github-actions-node-20-deprecated": {
    title: "Trace the warning to an action",
    kind: "flow",
    icons: [TriangleAlert, Search, TestTube],
    nodes: [
      ["Read warning", "the-warning", "An action can use a different Node runtime from the app it builds. Identify which one the warning names."],
      ["Find the action", "find-affected", "Match the action name and version to a workflow step. Check reusable workflows too."],
      ["Test upgrade", "breaking-changes", "Review the new version’s requirements and run the workflow on a test change before merging."],
    ],
  },
  "github-actions-oidc-not-authorized-assumerolewithwebidentity": {
    title: "Why did the role reject this run?",
    kind: "branch",
    icons: [Fingerprint, GitBranch, Target],
    nodes: [
      ["Token claims", "see-the-claims", "Compare the claims for this workflow run with the conditions in the role’s trust policy."],
      ["Subject", "environments-and-prs", "The subject identifies the run context. A deployment environment or pull request can produce a different subject from a branch push."],
      ["Audience", "audience", "The audience identifies the intended recipient. Check that the provider and trust policy expect the audience in this token."],
    ],
  },
  "github-actions-vs-jenkins-small-team": {
    title: "Who will operate your CI?",
    kind: "branch",
    icons: [Users, Workflow, Server],
    nodes: [
      ["Team capacity", "how-to-decide", "Compare the work of keeping runners available with the limits and costs of hosted builds."],
      ["GitHub Actions", "github-actions-cost", "Hosted runners suit a team already using GitHub. Estimate the compute needed by your typical build schedule."],
      ["Jenkins", "when-jenkins", "Existing internal build infrastructure can make Jenkins a good fit when someone owns upgrades, plugins and backups."],
    ],
  },
  "gitops-argocd-github-actions-eks": {
    title: "How a commit reaches the cluster",
    kind: "flow",
    icons: [Container, GitBranch, RefreshCw],
    nodes: [
      ["Build image", "the-pipeline", "GitHub Actions builds a container image and gives it a tag derived from the commit."],
      ["Update Git", "avoiding-the-loop", "The workflow writes the tag into the deployment manifest. Avoid starting another image build for that edit."],
      ["Argo CD sync", "the-application", "Argo CD reads the manifest and brings the cluster into line with Git. CI can stay outside the cluster."],
    ],
  },
  "helm-chart-dev-prod-values": {
    title: "One chart, two environments",
    kind: "branch",
    icons: [Files, Laptop, Cloud],
    nodes: [
      ["Shared chart", "the-layout", "The chart and its default values describe what the environments have in common."],
      ["Development", "what-changes", "The development override keeps the example small with one replica and autoscaling disabled."],
      ["Production", "replicas-and-hpa", "Production enables autoscaling. Let the autoscaler control replica count so a Helm upgrade does not reset it."],
    ],
  },
  "how-this-site-is-built": {
    title: "How a page gets ready for readers",
    kind: "flow",
    icons: [FileCode2, ListChecks, Globe],
    nodes: [
      ["Source", "the-stack", "Next.js turns the page components and article content into pages that can be served ahead of a visit."],
      ["Checks", "ci", "The workflow checks types, runs tests and builds the site before inspecting the layouts at phone widths."],
      ["Reader", "check-it", "Open the page and inspect what the browser receives. The article gives ways to verify the result yourself."],
    ],
  },
  "iam-passrole-explained": {
    title: "Two checks when assigning a role",
    kind: "branch",
    icons: [KeyRound, User, Server],
    nodes: [
      ["Assign a role", "what-it-is", "When you give a Lambda function an execution role, two different permissions matter. Both checks need to pass."],
      ["Caller", "the-fix", "The person or workflow configuring the function needs permission to pass that particular role to the service."],
      ["Service", "trust-policy", "The role must also trust the service that will assume it. A caller’s permission alone cannot establish that trust."],
    ],
  },
  "kind-multi-node-kubernetes-argocd": {
    title: "From a local cluster to a voting app",
    kind: "flow",
    icons: [Boxes, RefreshCw, Globe],
    nodes: [
      ["kind cluster", "the-cluster", "Docker runs three containers that act as Kubernetes nodes. One manages the cluster and two run workloads."],
      ["Argo CD", "argo-cd", "Argo CD watches the manifests in Git and deploys the voting app into the cluster."],
      ["Browser", "reaching-services", "The nodes run inside containers. Port forwarding gives the browser a local route to the app."],
    ],
  },
  "kubernetes-crashloopbackoff": {
    title: "Find the reason a container keeps exiting",
    kind: "flow",
    icons: [History, ScrollText, Search],
    nodes: [
      ["Last state", "diagnosis-order", "Look at the previous termination reason and exit code. The restart delay tells you how often it failed, not why."],
      ["Previous logs", "exit-codes", "Read the previous container’s final messages alongside its exit code. A new attempt may have an empty log."],
      ["Check cause", "common-causes", "Use the evidence to narrow the search to memory limits, startup configuration, probes or the application itself."],
    ],
  },
  "kubernetes-prometheus-alert-rules": {
    title: "From a failing pod to a notification",
    kind: "flow",
    icons: [Boxes, ListChecks, Bell],
    nodes: [
      ["Workload", "workloads", "A pod keeps restarting or a deployment falls short of its requested replicas. Metrics record the symptoms."],
      ["Rule", "loading-the-rules", "Prometheus evaluates a query. A rule can require the problem to persist before it fires."],
      ["Route", "routing", "Alertmanager uses labels to group alerts and send them to the people who can act on them."],
    ],
  },
  "mysql-backup-to-s3-bash-cron": {
    title: "Can you recover yesterday’s data?",
    kind: "flow",
    icons: [Database, Cloud, History],
    nodes: [
      ["Dump", "cron", "A scheduled job exports the database and compresses the result. A failed export should stop the job."],
      ["Store", "retention", "The archive goes to S3. A retention policy determines how far back you can recover."],
      ["Restore", "test-the-restore", "Load a backup into a separate test database and check the data. A successful upload alone cannot prove recovery works."],
    ],
  },
  "predictive-autoscaling-kubernetes-control-loop": {
    title: "One pass through the scaling loop",
    kind: "flow",
    icons: [Activity, ChartSpline, Gauge],
    nodes: [
      ["Observe", "the-loop", "The controller reads recent workload metrics to estimate what demand will look like next."],
      ["Forecast", "prediction-to-replicas", "The predicted peak becomes a proposed replica count, bounded by the cluster’s configured minimum and maximum."],
      ["Decide", "safety-guard", "Confidence and cooldown checks can leave the replica count unchanged. The next pass starts with fresh measurements."],
    ],
  },
  "production-launch-checklist": {
    title: "Three rehearsals before launch",
    kind: "parts",
    icons: [History, Undo2, Bell],
    nodes: [
      ["Restore", "backups", "Recover a backup in a separate environment. Check the recovered data and how long the process took."],
      ["Roll back", "releases", "Practise returning to the last working release using the written instructions."],
      ["Get alerted", "monitoring", "Trigger a test notification and confirm it reaches the person responsible for the service."],
    ],
  },
  "prometheus-grafana-docker-compose-alerts": {
    title: "Trace an alert that never fires",
    kind: "flow",
    icons: [Server, Activity, Bell],
    nodes: [
      ["Exporter", "stub-status", "Check what Nginx actually exposes. The exporter in this setup lacks per-status counts and request duration buckets."],
      ["Prometheus", "check-your-rules", "Run the rule query directly. An empty result can mean the metric is missing even during a real incident."],
      ["Alertmanager", "alertmanager", "Once a rule fires, check the route and receiver that should deliver the notification."],
    ],
  },
  "shrink-ml-docker-image-multi-stage-build": {
    title: "Where the image shed weight",
    kind: "flow",
    icons: [Package, Box, Gauge],
    nodes: [
      ["Dependencies", "cpu-only-pytorch", "The service runs inference on CPUs. A CPU-only PyTorch build removes GPU libraries the container never uses."],
      ["Runtime image", "multi-stage-build", "Install dependencies in a build stage and copy the virtual environment into the smaller runtime image."],
      ["Measure", "measure-it", "Compare the built images. In this example the size fell from roughly 3 GB to 800 MB."],
    ],
  },
  "socketio-chat-app-nginx-docker-kubernetes": {
    title: "Follow a chat message",
    kind: "flow",
    icons: [Globe, Network, MessagesSquare],
    nodes: [
      ["Browser", "three-parts", "The React interface opens a connection to the chat service so messages can arrive without a refresh."],
      ["Nginx", "websockets", "The proxy forwards the upgrade request so the browser and server can establish a WebSocket connection."],
      ["Socket.IO", "scaling", "The server delivers messages to connected clients. With several replicas, clients can be connected to different servers."],
    ],
  },
  "terraform-error-acquiring-state-lock": {
    title: "Is another run still writing state?",
    kind: "branch",
    icons: [LockKeyhole, Clock, Search],
    nodes: [
      ["Lock owner", "lock-info", "Read the owner and creation time in the lock information. Match them to a terminal session or CI job."],
      ["Run active", "lock-timeout", "Let the current writer finish. A lock timeout gives the next run time to wait."],
      ["Run stopped", "is-it-running", "Confirm the process has exited and no writer remains before treating the lock as stale. Age alone is insufficient."],
    ],
  },
  "terraform-plan-forces-replacement": {
    title: "Why is Terraform replacing this resource?",
    kind: "branch",
    icons: [FileDiff, Settings, FolderInput],
    nodes: [
      ["Plan diff", "reading-the-plan", "Read the resource address and the lines marked for replacement. Two common explanations are shown here."],
      ["Changed value", "immutable-arguments", "The provider may require a new resource because the changed setting cannot be edited in place."],
      ["New address", "renames", "A rename can make an existing object look unrelated to its configuration. Check whether a move explains the change."],
    ],
  },
  "terraform-remote-state-s3-locking": {
    title: "How a team shares Terraform state",
    kind: "flow",
    icons: [Database, FileKey, LockKeyhole],
    nodes: [
      ["S3 bucket", "the-bucket", "A private, versioned bucket stores the state and keeps earlier versions available for recovery."],
      ["Backend key", "the-backend", "The backend configuration points each working copy to the state object for its environment."],
      ["Write lock", "locking", "A lock file coordinates writers. While one run holds the lock, another must wait or stop."],
    ],
  },
  "terraform-templates-aws-starting-points": {
    title: "Turn a template into a reviewed change",
    kind: "flow",
    icons: [FolderOpen, Settings, Users],
    nodes: [
      ["Choose", "the-six", "Pick the folder for the resource you need. Each example can run independently."],
      ["Configure", "one-folder", "Edit the variables for that folder and inspect the plan to see which resources Terraform would create."],
      ["Share", "for-a-team", "Before handing the configuration to a team, pin versions, commit the dependency lock file and agree on shared state."],
    ],
  },
};
