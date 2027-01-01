import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import ComposeConverter from "@/components/tools/ComposeConverter";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Docker Compose to Kubernetes YAML Converter";
const description =
  "Free Docker Compose to Kubernetes converter: paste docker-compose.yml to get Deployments, StatefulSets, Services, PVCs and Secrets, and what didn't carry over.";
const path = "/tools/docker-compose-to-kubernetes";

const faqs: Faq[] = [
  {
    q: "Can Kubernetes run a docker-compose.yml file directly?",
    a: "No. Kubernetes has no such format, so each service has to become a Deployment or StatefulSet, a Service, and volumes or Secrets where it needs them. This converter writes those for you.",
  },
  {
    q: "What happens to depends_on in Kubernetes?",
    a: "There is no equivalent. Pods start in any order and restart on their own, so the app should retry its connection to the database. Where that is not possible, an init container can wait for the other service. A service that others wait for with service_completed_successfully, such as a migration, becomes a Job here.",
  },
  {
    q: "How is this different from Kompose?",
    a: "Kompose is a command-line converter from the Kubernetes project. This one runs in the browser, uses StatefulSets for databases and Secrets for passwords, and lists what did not carry over and why.",
  },
];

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
      faqs={faqs}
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
              your machine and are not converted, so build code into the image. A single config file, such as{" "}
              <code>./nginx.conf</code>, is mounted from a ConfigMap, and the tool gives you the{" "}
              <code>kubectl create configmap</code> command for it. Postgres and MySQL keep their data in a folder inside the
              disk, because a new cloud disk has a <code>lost+found</code> folder and they refuse to start next to it.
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
              It reads the Compose file as text, including anchors and <code>&lt;&lt;</code> merge keys. Variables
              such as <code>{"${TAG}"}</code> take their value from the <code>.env</code> you paste, then from the default in
              the file, and one with neither is flagged. It does not merge override files, read{" "}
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
