import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import ComposeConverter from "@/components/tools/ComposeConverter";
import { site } from "@/lib/site";

const title = "Docker Compose to Kubernetes Converter: YAML Online";
const description =
  "Free Docker Compose to Kubernetes converter: paste a docker-compose.yml to get Deployments, StatefulSets for databases, Services, PersistentVolumeClaims and Secrets as Kubernetes YAML, with a list of what didn't carry over and why.";
const path = "/tools/docker-compose-to-kubernetes";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function ComposeConverterPage() {
  return (
    <ToolShell
      slug="docker-compose-to-kubernetes"
      lead="Paste a docker-compose.yml to convert it to Kubernetes YAML: a Deployment and Service per service, a StatefulSet for each database with a volume, claims for named volumes and a Secret for passwords, plus a list of everything that needs a decision."
      description={description}
      notesHeading="How the conversion works"
      notes={[
        {
          title: "Service names stay the same",
          body: (
            <>
              Each Compose service becomes a Deployment and, if it listens on a port, a Service with the same name. Pods
              in the same namespace reach each other by Service name, so a connection string like{" "}
              <code>mongodb:27017</code> keeps working. Names with underscores or capitals are changed to fit Kubernetes
              rules, and the tool tells you when that happens.
            </>
          ),
        },
        {
          title: "Ports and exposure",
          body: (
            <>
              Each Service listens on the container port, because that is the port other pods use. A host port such as
              the <code>8080</code> in <code>8080:80</code> has no meaning inside a cluster. Services that published a
              port can become a LoadBalancer or NodePort, but one Ingress in front of ClusterIP Services is the usual
              way to let traffic in.
            </>
          ),
        },
        {
          title: "Secrets and env files",
          body: (
            <>
              Variables whose names contain PASSWORD, SECRET, TOKEN or an API key, and URLs with a password in them,
              move into a Secret and are read with <code>secretKeyRef</code>. Don&apos;t commit that Secret as it is:
              Kubernetes Secrets are base64-encoded, not encrypted. An <code>env_file</code> is read from your machine,
              so the tool cannot see it: the container loads it with <code>envFrom</code> from a Secret named after the
              service with <code>-env</code> on the end, which you create with <code>kubectl create secret</code>.
            </>
          ),
        },
        {
          title: "Volumes",
          body: (
            <>
              Named volumes become PersistentVolumeClaims with a placeholder size, and a Deployment with a claim uses
              the <code>Recreate</code> strategy so two pods never fight over one disk. Bind mounts point at folders on
              your machine and are not converted: build code into the image, and use a ConfigMap for config files.
            </>
          ),
        },
        {
          title: "Databases become StatefulSets",
          body: (
            <>
              A service whose image is a database such as Postgres, MySQL, MariaDB, MongoDB, Redis, Valkey, RabbitMQ or
              Elasticsearch, and that has a named volume, becomes a{" "}
              <a href="https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/" target="_blank" rel="noopener noreferrer">
                StatefulSet
              </a> with one
              replica. Its disk comes from <code>volumeClaimTemplates</code>, so the claim is named after the pod (
              <code>db-data-db-0</code>) and is kept when the StatefulSet is deleted. A headless Service (
              <code>clusterIP: None</code>) named <code>db-headless</code> gives the pod a stable DNS name, and the normal
              Service keeps the Compose name, so <code>db:5432</code> still works. If Compose lists no port, the
              Service uses the database&apos;s default port. More replicas do not make a database replicated: each pod
              gets its own empty disk. Turn the option off to get a Deployment and a claim instead.
            </>
          ),
        },
        {
          title: "Start order and healthchecks",
          body: (
            <>
              Kubernetes starts every pod at once, so <code>depends_on</code> is not carried over. A Compose healthcheck
              becomes a readiness probe; a plain <code>curl</code> against localhost becomes an <code>httpGet</code>{" "}
              probe, which does not need curl in the image. Make your app retry its database connection on start.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the Compose file as text, including anchors and <code>&lt;&lt;</code> merge keys. It cannot see
              your shell or <code>.env</code>, so in images and ports <code>${"{VAR:-default}"}</code> becomes the
              default and a variable with no default is flagged. It does not merge override files, read{" "}
              <code>extends</code> or build images. Check the result with the{" "}
              <Link href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</Link>, and see{" "}
              <Link href="/blog/socketio-chat-app-nginx-docker-kubernetes">moving a chat app from Compose to Kubernetes</Link>{" "}
              and{" "}
              <Link href="/blog/django-react-docker-compose-production">what to change in a Compose setup before production</Link>{" "}
              for worked examples.
            </>
          ),
        },
      ]}
    >
      <ComposeConverter />
    </ToolShell>
  );
}
