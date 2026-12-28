"use client";

import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import { convertCompose, type Exposure, type Note } from "@/lib/compose-k8s";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import InputProblem from "./InputProblem";
import SendTo from "./SendTo";
import PasteBox, { useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Web app + database",
    text: `services:
  web:
    build: .
    ports:
      - "8000:8000"
    command: gunicorn app.wsgi --bind 0.0.0.0:8000
    env_file:
      - .env
    environment:
      DB_HOST: db
      DB_PASSWORD: change-me
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:8000/health || exit 1"]
      interval: 10s
      retries: 5
    depends_on:
      db:
        condition: service_healthy
    restart: always

  db:
    image: postgres:16
    environment:
      POSTGRES_DB: app
      POSTGRES_PASSWORD: change-me
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres"]
      interval: 10s

volumes:
  db-data:`,
  },
  {
    label: "Three-tier chat app",
    text: `services:
  mongodb:
    image: mongo:7
    volumes:
      - mongo-data:/data/db
    environment:
      - MONGO_INITDB_ROOT_USERNAME=admin
      - MONGO_INITDB_ROOT_PASSWORD=change-me

  backend:
    image: myorg/chat-backend:1.4.0
    environment:
      NODE_ENV: production
      MONGODB_URI: mongodb://admin:change-me@mongodb:27017/chat?authSource=admin
      JWT_SECRET: change-me
      PORT: "5001"
    expose:
      - "5001"
    deploy:
      resources:
        limits:
          cpus: "0.5"
          memory: 512M
    depends_on:
      - mongodb

  frontend:
    image: myorg/chat-frontend:1.4.0
    ports:
      - "80:80"
    depends_on:
      - backend

volumes:
  mongo-data:`,
  },
  {
    label: "Worker with bind mount",
    text: `services:
  worker:
    image: python:3.12-slim
    container_name: queue_worker
    working_dir: /app
    entrypoint: ["python", "-u"]
    command: ["worker.py", "--queue", "default"]
    user: "1000:1000"
    volumes:
      - ./src:/app
      - /tmp/cache
    environment:
      - REDIS_URL=redis://redis:6379/0
      - API_TOKEN
    networks:
      - backend

  redis:
    image: redis:7-alpine
    ports:
      - "127.0.0.1:6379:6379"

networks:
  backend:`,
  },
];

const EXPOSURES: { value: Exposure; label: string }[] = [
  { value: "ClusterIP", label: "ClusterIP (use an Ingress)" },
  { value: "LoadBalancer", label: "LoadBalancer" },
  { value: "NodePort", label: "NodePort" },
];

const SHARE_KEYS = ["compose", "ns", "expose", "sts"];

function NoteList({ notes }: { notes: Note[] }) {
  return (
    <ul className="mt-3 border-t border-border">
      {notes.map((n, i) => (
        <li key={`${n.service}-${n.key}-${i}`} className="border-b border-border py-3.5">
          <p className="flex flex-wrap items-center gap-2">
            {n.service && <span className="tech-pill">{n.service}</span>}
            <span className="font-mono text-xs text-text-tertiary">{n.key}</span>
          </p>
          <p className="mt-1.5 text-sm text-text-secondary text-pretty">{n.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export default function ComposeConverter() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const [namespace, setNamespace] = useState("");
  const [env, setEnv] = useState("");
  const [exposure, setExposure] = useState<Exposure>("ClusterIP");
  const [statefulSets, setStatefulSets] = useState(true);
  const used = useRef(false);

  const result = useMemo(
    () => convertCompose(input, { namespace, exposure, statefulSets, env }),
    [input, namespace, exposure, statefulSets, env],
  );

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "compose-k8s" });
    }
  }

  useHandOff("docker-compose-to-kubernetes", "compose-input", setInput);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("compose");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
    const ns = cleanText(params.get("ns"), 63);
    if (ns !== null) setNamespace(ns);
    const exp = EXPOSURES.find((e) => e.value === params.get("expose"));
    if (exp) setExposure(exp.value);
    const sts = params.get("sts");
    if (sts === "0" || sts === "1") setStatefulSets(sts === "1");
  });

  const count = (kind: string) => ("error" in result ? 0 : result.resources.filter((r) => r.kind === kind).length);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // Claims a StatefulSet creates from its volumeClaimTemplates, one per named volume.
  const claimTemplates = "error" in result ? 0 : result.claimTemplates;

  const summary =
    "error" in result
      ? ""
      : [
          `Docker Compose to Kubernetes: ${plural(result.services.length, "service", "services")} → ${result.resources.map((r) => `${r.kind}/${r.name}`).join(", ")}.`,
          ...(result.warnings.length ? ["Check before applying:", ...result.warnings.map((w) => `- ${w.service ? `${w.service}: ` : ""}${w.detail}`)] : []),
          ...(result.notCarried.length ? ["Not carried over:", ...result.notCarried.map((n) => `- ${n.service ? `${n.service} ` : ""}${n.key}: ${n.detail}`)] : []),
        ].join("\n");

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-8">
        <div>
          <PasteBox
            id="compose-input"
            tool="docker-compose-to-kubernetes"
            label="docker-compose.yml"
            placeholder="Paste your docker-compose.yml here"
            value={input}
            onChange={(text) => { touch(); setInput(text); }}
            examples={EXAMPLES}
            accept=".yaml,.yml"
            rows={24}
            error={"error" in result ? result.error : undefined}
            resultId="compose-result"
            resultText="See the Kubernetes YAML"
          />
        </div>

        <div>
          <FieldLabel htmlFor="compose-env" hint="optional; never part of a share link">
            .env file
          </FieldLabel>
          <textarea
            id="compose-env"
            value={env}
            placeholder={"TAG=1.4.0\nPOSTGRES_PASSWORD=..."}
            onChange={(event) => {
              touch();
              setEnv(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            rows={3}
            className={`${inputClass} text-base lg:text-sm`}
          />
          <p className="mt-2 text-sm text-text-tertiary">
            Fills in variables such as <code className="font-mono text-text-secondary">{"${TAG}"}</code>. It stays in this
            page.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="compose-namespace" hint="optional">
              Namespace
            </FieldLabel>
            <input
              id="compose-namespace"
              value={namespace}
              placeholder="my-app"
              onChange={(event) => {
                touch();
                setNamespace(event.target.value);
              }}
              spellCheck={false}
              autoComplete="off"
              className={inputClass}
            />
          </div>
          <div>
            <FieldLabel htmlFor="compose-exposure">Published ports become</FieldLabel>
            <select
              id="compose-exposure"
              value={exposure}
              onChange={(event) => {
                touch();
                setExposure(event.target.value as Exposure);
              }}
              className={`${inputClass} font-sans`}
            >
              {EXPOSURES.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex min-h-11 items-start gap-2 text-sm text-text-primary">
          <input
            type="checkbox"
            checked={statefulSets}
            onChange={(event) => {
              touch();
              setStatefulSets(event.target.checked);
            }}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
          />
          <span>
            Use StatefulSets for databases
            <span className="block text-text-tertiary">
              A database image with a named volume gets a StatefulSet, a headless Service and a volumeClaimTemplate.
              Off: a Deployment and a separate claim.
            </span>
          </span>
        </label>
      </div>

      <section aria-labelledby="compose-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="compose-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {"error" in result ? (
          <InputProblem id="compose-input-error" tool="docker-compose-to-kubernetes" text={input} error={result.error} className="max-lg:hidden" />
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary">
              {plural(result.resources.length, "object", "objects")} from {plural(result.services.length, "service", "services")}
            </p>
            <p className="mt-2 font-mono text-sm text-text-tertiary">
              {[
                plural(count("Deployment"), "Deployment", "Deployments"),
                count("StatefulSet") > 0 && plural(count("StatefulSet"), "StatefulSet", "StatefulSets"),
                count("Job") > 0 && plural(count("Job"), "Job", "Jobs"),
                plural(count("Service"), "Service", "Services"),
                plural(count("PersistentVolumeClaim") + claimTemplates, "claim", "claims"),
                plural(count("Secret"), "Secret", "Secrets"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>

            <CodeBlock code={result.yaml} lang="yaml" title="kubernetes.yaml" download="kubernetes.yaml" />
            <p className="text-sm text-text-tertiary">
              Apply with <code className="font-mono text-text-secondary">kubectl apply -f kubernetes.yaml</code> once you have
              gone through the lists below.
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <SendTo tool="kubernetes-manifest-checker" text={result.yaml}>
                Check this YAML
              </SendTo>
              <SendTo tool="kubernetes-yaml-to-helm-chart" text={result.yaml}>
                Turn it into a Helm chart
              </SendTo>
            </div>

            {result.warnings.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Check before applying ({result.warnings.length})</h3>
                <NoteList notes={result.warnings} />
              </>
            )}

            {result.notCarried.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Didn&apos;t carry over ({result.notCarried.length})</h3>
                <NoteList notes={result.notCarried} />
              </>
            )}

            <ResultActions
              tool="compose-k8s"
              title="Docker Compose to Kubernetes"
              params={() => ({ compose: toBase64Url(input), ...(namespace ? { ns: namespace } : {}), expose: exposure, sts: statefulSets ? "1" : "0" })}
              topic="Docker & Kubernetes"
              summary={summary}
            />
          </>
        )}
      </section>
    </div>
  );
}
