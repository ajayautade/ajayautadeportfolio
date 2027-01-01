import { describe, expect, it } from "vitest";
import { checkManifest } from "./k8s-manifest";
import { convertCompose, cpuQuantity, databaseImage, dnsName, durationSeconds, looksSecret, memoryQuantity, shellSplit, type ConvertResult } from "./compose-k8s";
import { parsePlainDocuments, isMap, type Plain, type PlainMap } from "./yaml";

function ok(text: string, opts?: Parameters<typeof convertCompose>[1]): ConvertResult {
  const r = convertCompose(text, opts);
  if ("error" in r) throw new Error(r.error);
  return r;
}

/** The generated YAML, parsed back, so tests check structure rather than formatting. */
function docs(r: ConvertResult): PlainMap[] {
  const p = parsePlainDocuments(r.yaml);
  if ("error" in p) throw new Error(p.error);
  return p.docs.filter(isMap);
}

const find = (r: ConvertResult, kind: string, name: string) => {
  const d = docs(r).find((x) => x.kind === kind && isMap(x.metadata) && x.metadata.name === name);
  if (!d) throw new Error(`${kind}/${name} not generated`);
  return d;
};

const get = (v: Plain | undefined, ...path: (string | number)[]): Plain | undefined => {
  let cur: Plain | undefined = v;
  for (const p of path) {
    if (typeof p === "number") cur = Array.isArray(cur) ? cur[p] : undefined;
    else cur = isMap(cur) ? cur[p] : undefined;
  }
  return cur;
};

const container = (r: ConvertResult, name: string) => get(find(r, "Deployment", name), "spec", "template", "spec", "containers", 0) as PlainMap;

const CHAT = `version: '3.8'
services:
  mongodb:
    image: mongo:7
    volumes:
      - mongo-data:/data/db
    environment:
      - MONGO_INITDB_ROOT_USERNAME=mongoadmin
      - MONGO_INITDB_ROOT_PASSWORD=secret
    ports:
      - "27017:27017"
    networks:
      - chat

  backend:
    build: ./backend
    container_name: chat_backend
    environment:
      NODE_ENV: production
      MONGODB_URI: mongodb://mongoadmin:secret@mongodb:27017/db?authSource=admin
      JWT_SECRET: abc123
      PORT: "5001"
    depends_on:
      - mongodb
    networks:
      - chat

  frontend:
    image: myorg/chat-frontend:1.2.0
    ports:
      - "80:80"
    depends_on:
      - backend
    restart: always

networks:
  chat:
    driver: bridge

volumes:
  mongo-data:
`;

const NOTES = `services:
  nginx:
    build: ./nginx
    ports:
      - "80:80"
    depends_on:
      django_app:
        condition: service_healthy
  django_app:
    build:
      context: .
    ports:
      - "127.0.0.1:8000:8000"
    command: sh -c "python manage.py migrate --noinput && gunicorn notesapp.wsgi --bind 0.0.0.0:8000"
    env_file:
      - ".env"
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:8000/admin || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s
    depends_on:
      db:
        condition: service_healthy
  db:
    image: mysql
    environment:
      - MYSQL_ROOT_PASSWORD=root
      - MYSQL_DATABASE=test_db
    volumes:
      - ./data/mysql/db:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]
      interval: 10s
      start_period: 1m
`;

describe("helpers", () => {
  it("makes DNS-1123 names", () => {
    expect(dnsName("django_app")).toBe("django-app");
    expect(dnsName("My.Service")).toBe("my-service");
    expect(dnsName("--x--")).toBe("x");
    expect(dnsName("___")).toBe("app");
    expect(dnsName("a".repeat(80))).toHaveLength(63);
  });

  it("splits commands like a shell", () => {
    expect(shellSplit(`sh -c "python manage.py migrate && gunicorn app"`)).toEqual(["sh", "-c", "python manage.py migrate && gunicorn app"]);
    expect(shellSplit(`echo 'a b' c\\ d ""`)).toEqual(["echo", "a b", "c d", ""]);
    expect(shellSplit("  npm   start ")).toEqual(["npm", "start"]);
  });

  it("reads Compose durations", () => {
    expect(durationSeconds("10s")).toBe(10);
    expect(durationSeconds("1m30s")).toBe(90);
    expect(durationSeconds("500ms")).toBe(1);
    expect(durationSeconds("2h")).toBe(7200);
    expect(durationSeconds("30")).toBe(30);
    expect(durationSeconds("soon")).toBeUndefined();
    expect(durationSeconds(undefined)).toBeUndefined();
  });

  it("converts CPU and memory", () => {
    expect(cpuQuantity("0.5")).toBe("500m");
    expect(cpuQuantity("2")).toBe("2");
    expect(cpuQuantity("0.25")).toBe("250m");
    expect(cpuQuantity("x")).toBeUndefined();
    expect(memoryQuantity("512M")).toBe("512Mi");
    expect(memoryQuantity("1g")).toBe("1Gi");
    expect(memoryQuantity("1gb")).toBe("1Gi");
    expect(memoryQuantity("64k")).toBe("64Ki");
    expect(memoryQuantity("1048576")).toBe("1048576");
    expect(memoryQuantity("lots")).toBeUndefined();
  });

  it("spots secret-looking variables", () => {
    for (const [k, v] of [["DB_PASSWORD", "x"], ["JWT_SECRET", "x"], ["API_KEY", "x"], ["GITHUB_TOKEN", "x"], ["DB_PASS", "x"], ["MONGODB_URI", "mongodb://u:p@h/db"]])
      expect(looksSecret(k, v), k).toBe(true);
    for (const [k, v] of [["NODE_ENV", "production"], ["PORT", "5001"], ["PASSENGER_COUNT", "3"], ["DB_HOST", "db"], ["URL", "https://example.com"]])
      expect(looksSecret(k, v), k).toBe(false);
  });
});

describe("convertCompose: errors", () => {
  it("rejects empty input, non-Compose YAML and broken YAML", () => {
    expect(convertCompose("")).toHaveProperty("error");
    expect(convertCompose("- a\n- b\n")).toHaveProperty("error");
    expect(convertCompose("version: '3'\n")).toHaveProperty("error");
    expect(convertCompose("services:\n\tweb:\n\t\timage: x\n")).toHaveProperty("error");
  });
});

describe("convertCompose: the chat app, with StatefulSets off", () => {
  const r = ok(CHAT, { statefulSets: false });

  it("creates a Deployment for each service and Services for those with ports", () => {
    expect(r.resources).toEqual([
      { kind: "Secret", name: "mongodb-secrets" },
      { kind: "Secret", name: "backend-secrets" },
      { kind: "PersistentVolumeClaim", name: "mongo-data" },
      { kind: "Deployment", name: "mongodb" },
      { kind: "Service", name: "mongodb" },
      { kind: "Deployment", name: "backend" },
      { kind: "Deployment", name: "frontend" },
      { kind: "Service", name: "frontend" },
    ]);
  });

  it("keeps Service names equal to Compose names so URLs like mongodb:27017 still resolve", () => {
    const svc = find(r, "Service", "mongodb");
    expect(get(svc, "spec", "ports")).toEqual([{ port: "27017", targetPort: "27017" }]);
    expect(get(svc, "spec", "selector")).toEqual({ app: "mongodb" });
    expect(get(svc, "spec", "type")).toBeUndefined();
  });

  it("writes ports as numbers and env values as strings", () => {
    expect(r.yaml).toContain("containerPort: 27017\n");
    expect(r.yaml).toContain('value: "5001"');
    expect(r.yaml).not.toMatch(/value: 5001\b/);
  });

  it("moves passwords, secrets and credential URLs into a Secret", () => {
    const secret = find(r, "Secret", "backend-secrets");
    expect(get(secret, "stringData")).toEqual({ MONGODB_URI: "mongodb://mongoadmin:secret@mongodb:27017/db?authSource=admin", JWT_SECRET: "abc123" });
    const env = container(r, "backend").env as PlainMap[];
    expect(env).toContainEqual({ name: "NODE_ENV", value: "production" });
    expect(env).toContainEqual({ name: "JWT_SECRET", valueFrom: { secretKeyRef: { name: "backend-secrets", key: "JWT_SECRET" } } });
    expect(get(find(r, "Secret", "mongodb-secrets"), "stringData")).toEqual({ MONGO_INITDB_ROOT_PASSWORD: "secret" });
    expect(container(r, "mongodb").env).toContainEqual({ name: "MONGO_INITDB_ROOT_USERNAME", value: "mongoadmin" });
    expect(r.warnings.some((w) => w.service === "backend" && /Don't commit/.test(w.detail))).toBe(true);
  });

  it("turns named volumes into claims and uses the Recreate strategy", () => {
    expect(get(find(r, "PersistentVolumeClaim", "mongo-data"), "spec", "accessModes")).toEqual(["ReadWriteOnce"]);
    const dep = find(r, "Deployment", "mongodb");
    expect(get(dep, "spec", "strategy", "type")).toBe("Recreate");
    expect(get(dep, "spec", "template", "spec", "volumes")).toEqual([{ name: "mongo-data", persistentVolumeClaim: { claimName: "mongo-data" } }]);
    expect(container(r, "mongodb").volumeMounts).toEqual([{ name: "mongo-data", mountPath: "/data/db" }]);
    expect(r.warnings.some((w) => /looks like a database/.test(w.detail))).toBe(true);
    expect(r.warnings.some((w) => /placeholder/.test(w.detail) && /1Gi/.test(w.detail))).toBe(true);
  });

  it("uses a placeholder image for build-only services", () => {
    expect(container(r, "backend").image).toBe("REGISTRY/backend:TAG");
    expect(r.warnings.some((w) => w.service === "backend" && w.key === "image")).toBe(true);
  });

  it("lists what did not carry over", () => {
    const keys = (svc: string) => r.notCarried.filter((n) => n.service === svc).map((n) => n.key);
    expect(keys("backend")).toEqual(expect.arrayContaining(["build", "container_name", "depends_on", "networks"]));
    expect(keys("frontend")).toEqual(expect.arrayContaining(["depends_on", "restart"]));
    expect(r.notCarried.find((n) => n.service === "frontend" && n.key === "depends_on")?.detail).toMatch(/^Waits for backend\./);
  });

  it("asks for resources when none are set", () => {
    expect(r.warnings.filter((w) => w.key === "resources")).toHaveLength(3);
  });
});

describe("convertCompose: the notes app", () => {
  const r = ok(NOTES);

  it("renames services to DNS-safe names and says so", () => {
    expect(r.services.map((s) => s.name)).toEqual(["nginx", "django-app", "db"]);
    expect(r.warnings.some((w) => w.service === "django_app" && w.key === "name")).toBe(true);
  });

  it("maps command to args, split like a shell", () => {
    expect(container(r, "django-app").args).toEqual(["sh", "-c", "python manage.py migrate --noinput && gunicorn notesapp.wsgi --bind 0.0.0.0:8000"]);
    expect(container(r, "django-app").command).toBeUndefined();
  });

  it("turns a curl healthcheck into an httpGet readiness probe with the timings", () => {
    expect(container(r, "django-app").readinessProbe).toEqual({
      httpGet: { path: "/admin", port: "8000" },
      initialDelaySeconds: "30",
      periodSeconds: "10",
      timeoutSeconds: "5",
      failureThreshold: "5",
    });
  });

  it("turns other healthchecks into exec probes", () => {
    expect(container(r, "db").readinessProbe).toEqual({
      exec: { command: ["mysqladmin", "ping", "-h", "localhost"] },
      initialDelaySeconds: "60",
      periodSeconds: "10",
    });
  });

  it("flags env_file, bind mounts, host-bound ports and untagged images", () => {
    const find = (svc: string, key: string) => r.notCarried.find((n) => n.service === svc && n.key === key);
    expect(find("django_app", "env_file")?.detail).toMatch(/\.env/);
    expect(find("django_app", "env_file")?.detail).toMatch(/--from-env-file=\.env/);
    expect(find("db", "volumes")?.detail).toMatch(/bind mount \.\/data\/mysql\/db/);
    expect(find("django_app", "ports")?.detail).toMatch(/127\.0\.0\.1/);
    expect(r.warnings.some((w) => w.service === "db" && /no tag/.test(w.detail))).toBe(true);
    expect(container(r, "db").volumeMounts).toBeUndefined();
  });

  it("handles depends_on written as a map with conditions", () => {
    expect(r.notCarried.find((n) => n.service === "nginx" && n.key === "depends_on")?.detail).toMatch(/^Waits for django_app\./);
  });

  it("gives the db a cluster-only Service even without a port, so the name db resolves", () => {
    expect(get(find(r, "Service", "db"), "spec", "type")).toBeUndefined();
    expect(get(find(r, "Service", "db"), "spec", "ports", 0, "port")).toBeDefined();
  });
});

describe("convertCompose: details", () => {
  it("adds a namespace to every object and a Namespace first", () => {
    const r = ok("services:\n  web:\n    image: nginx:1.27\n    ports: ['8080:80']\n", { namespace: "My App" });
    const all = docs(r);
    expect(all[0]).toEqual({ apiVersion: "v1", kind: "Namespace", metadata: { name: "my-app" } });
    for (const d of all.slice(1)) expect(get(d, "metadata", "namespace")).toBe("my-app");
  });

  it("uses the chosen Service type only for published ports", () => {
    const text = "services:\n  web:\n    image: nginx:1.27\n    ports: ['8080:80']\n  api:\n    image: api:1\n    expose: ['3000']\n";
    const lb = ok(text, { exposure: "LoadBalancer" });
    expect(get(find(lb, "Service", "web"), "spec", "type")).toBe("LoadBalancer");
    expect(get(find(lb, "Service", "api"), "spec", "type")).toBeUndefined();
    expect(lb.warnings.some((w) => /billed separately/.test(w.detail))).toBe(true);
    const np = ok(text, { exposure: "NodePort" });
    expect(get(find(np, "Service", "web"), "spec", "type")).toBe("NodePort");
    expect(np.notCarried.some((n) => /host port 8080/.test(n.detail))).toBe(true);
  });

  it("reads long-syntax and UDP ports, writes out short ranges, skips long ones and names multiple ports", () => {
    const r = ok(`services:
  dns:
    image: coredns/coredns:1.11.1
    ports:
      - target: 53
        published: "53"
        protocol: udp
      - "9153:9153"
      - "127.0.0.1:6000-6001:7000-7001/udp"
      - "9000-9100:9000-9100"
`);
    expect(get(find(r, "Service", "dns"), "spec", "ports")).toEqual([
      { name: "udp-53", port: "53", targetPort: "53", protocol: "UDP" },
      { name: "tcp-9153", port: "9153", targetPort: "9153" },
      { name: "udp-7000", port: "7000", targetPort: "7000", protocol: "UDP" },
      { name: "udp-7001", port: "7001", targetPort: "7001", protocol: "UDP" },
    ]);
    expect(r.notCarried.some((n) => /port range/.test(n.detail))).toBe(true);
  });

  it("maps entrypoint to command, list commands, workdir, user and resources", () => {
    const r = ok(`services:
  worker:
    image: python:3.12-slim
    entrypoint: ["python", "-u"]
    command: ["worker.py", "--queue", "default"]
    working_dir: /app
    user: "1000:1000"
    stop_grace_period: 1m
    deploy:
      replicas: 3
      resources:
        limits:
          cpus: "0.5"
          memory: 512M
        reservations:
          cpus: "0.25"
          memory: 256M
`);
    const c = container(r, "worker");
    expect(c.command).toEqual(["python", "-u"]);
    expect(c.args).toEqual(["worker.py", "--queue", "default"]);
    expect(c.workingDir).toBe("/app");
    expect(c.securityContext).toEqual({ runAsUser: "1000", runAsGroup: "1000" });
    expect(c.resources).toEqual({ requests: { cpu: "250m", memory: "256Mi" }, limits: { cpu: "500m", memory: "512Mi" } });
    const dep = find(r, "Deployment", "worker");
    expect(get(dep, "spec", "replicas")).toBe("3");
    expect(get(dep, "spec", "template", "spec", "terminationGracePeriodSeconds")).toBe("60");
    expect(r.warnings.some((w) => w.key === "resources")).toBe(false);
  });

  it("handles anonymous, tmpfs, read-only and long-syntax volumes, and shared claims", () => {
    const r = ok(`services:
  app:
    image: app:1
    volumes:
      - /cache
      - shared:/srv/shared:ro
      - type: tmpfs
        target: /run
      - type: bind
        source: ./config.yml
        target: /etc/app/config.yml
        read_only: true
  other:
    image: other:1
    volumes:
      - type: volume
        source: shared
        target: /data
volumes:
  shared:
`);
    expect(container(r, "app").volumeMounts).toEqual([
      { name: "scratch-1", mountPath: "/cache" },
      { name: "shared", mountPath: "/srv/shared", readOnly: "true" },
      { name: "tmp-2", mountPath: "/run" },
      { name: "app-config-yml", mountPath: "/etc/app/config.yml", subPath: "config.yml", readOnly: "true" },
    ]);
    expect(get(find(r, "Deployment", "app"), "spec", "template", "spec", "volumes")).toEqual([
      { name: "scratch-1", emptyDir: {} },
      { name: "shared", persistentVolumeClaim: { claimName: "shared" } },
      { name: "tmp-2", emptyDir: { medium: "Memory" } },
      { name: "app-config-yml", configMap: { name: "app-config-yml" } },
    ]);
    expect(r.resources.filter((x) => x.kind === "PersistentVolumeClaim")).toHaveLength(1);
    expect(r.warnings.some((w) => /shared by app and other/.test(w.detail))).toBe(true);
    expect(r.notCarried.some((n) => n.service === "app" && /kubectl create configmap app-config-yml --from-file=config\.yml=\.\/config\.yml/.test(n.detail))).toBe(true);
    expect(r.notCarried.some((n) => /anonymous volume/.test(n.detail))).toBe(true);
  });

  it("notes environment values Compose would fill in", () => {
    const r = ok("services:\n  web:\n    image: web:1\n    environment:\n      - FROM_SHELL\n      - URL=${BASE_URL}/api\n");
    expect(r.notCarried.some((n) => /FROM_SHELL has no value/.test(n.detail))).toBe(true);
    expect(r.warnings.find((w) => w.key === "environment")?.detail).toMatch(/BASE_URL.* has no value here/);
    expect(container(r, "web").env).toEqual([{ name: "URL", value: "${BASE_URL}/api" }]);
  });

  it("notes disabled healthchecks and unknown keys", () => {
    const r = ok(`services:
  app:
    image: app:1
    healthcheck:
      disable: true
    cap_add: [NET_ADMIN]
    cpu_shares: 512
`);
    expect(r.notCarried.map((n) => n.key)).toEqual(expect.arrayContaining(["healthcheck", "cap_add", "cpu_shares"]));
    expect(container(r, "app").readinessProbe).toBeUndefined();
  });

  it("makes a Job of a service that runs once", () => {
    const r = ok(`services:
  migrate:
    image: app:1
    command: npm run migrate
    healthcheck: {test: "true"}
  seed:
    image: app:1
    restart: "no"
  web:
    image: app:1
    ports: ["3000:3000"]
    depends_on:
      migrate: {condition: service_completed_successfully}
`);
    expect(get(find(r, "Job", "migrate"), "spec")).toEqual({
      backoffLimit: "0",
      template: { metadata: { labels: { app: "migrate" } }, spec: { containers: [{ name: "migrate", image: "app:1", args: ["npm", "run", "migrate"] }], restartPolicy: "Never" } },
    });
    expect(r.resources).toEqual([{ kind: "Job", name: "migrate" }, { kind: "Job", name: "seed" }, { kind: "Deployment", name: "web" }, { kind: "Service", name: "web" }]);
    expect(r.warnings.find((w) => w.service === "migrate" && w.key === "depends_on")?.detail).toMatch(/kubectl delete job migrate/);
  });

  it("fills in variables everywhere, from their defaults and from a .env file", () => {
    const text = `services:
  web:
    image: "app:\${TAG:-1}"
    command: ["sh", "-c", "echo $$HOME && serve --port \${PORT:-3000}"]
    environment:
      LEVEL: \${LEVEL-info}
      URL: https://\${DOMAIN}/x
      DEBUG: \${DOMAIN:+on}
    healthcheck:
      test: ["CMD-SHELL", "check -U $$APP_USER"]
`;
    const plain = ok(text);
    expect(container(plain, "web").args).toEqual(["sh", "-c", "echo $HOME && serve --port 3000"]);
    expect(get(container(plain, "web"), "readinessProbe", "exec", "command", 2)).toBe("check -U $APP_USER");
    expect(container(plain, "web").env).toEqual([{ name: "LEVEL", value: "info" }, { name: "URL", value: "https://${DOMAIN}/x" }, { name: "DEBUG", value: "" }]);
    const filled = ok(text, { env: "TAG=2.0\nDOMAIN='example.com' # live\nLEVEL=\n" });
    expect(container(filled, "web").image).toBe("app:2.0");
    expect(container(filled, "web").env).toEqual([{ name: "LEVEL", value: "" }, { name: "URL", value: "https://example.com/x" }, { name: "DEBUG", value: "on" }]);
    expect(filled.warnings.some((w) => /has no value here/.test(w.detail))).toBe(false);
  });

  it("mounts config files, keys, and Compose secrets and configs", () => {
    const r = ok(`services:
  web:
    image: nginx:1.27
    volumes:
      - ./nginx/default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./certs/tls.key:/etc/tls/tls.key
      - ./src:/app
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      DB_PASSWORD_FILE: /run/secrets/db_password
    secrets: [db_password]
    configs:
      - source: app
        target: /etc/app.ini
secrets:
  db_password:
    file: ./db_password.txt
configs:
  app:
    content: |
      debug=\${DEBUG:-off}
`);
    expect(container(r, "web").volumeMounts).toEqual([
      { name: "web-default-conf", mountPath: "/etc/nginx/conf.d/default.conf", subPath: "default.conf", readOnly: "true" },
      { name: "web-tls-key", mountPath: "/etc/tls/tls.key", subPath: "tls.key", readOnly: "true" },
      { name: "secret-db-password", mountPath: "/run/secrets/db_password", subPath: "db_password", readOnly: "true" },
      { name: "config-app", mountPath: "/etc/app.ini", subPath: "app", readOnly: "true" },
    ]);
    expect(get(find(r, "ConfigMap", "app"), "data", "app")).toMatch(/^debug=off/);
    const details = r.notCarried.map((n) => n.detail).join("\n");
    expect(details).toContain("kubectl create secret generic db-password --from-file=db_password=./db_password.txt");
    expect(details).toContain("kubectl create secret generic web-tls-key --from-file=tls.key=./certs/tls.key");
    expect(details).toMatch(/bind mount \.\/src → \/app/);
    expect(details).toMatch(/Docker socket/);
  });

  it("carries over security settings, shared memory, hosts and architecture", () => {
    const r = ok(`services:
  app:
    image: app:1
    read_only: true
    cap_drop: [CAP_NET_RAW, all]
    security_opt: ["no-new-privileges:true"]
    shm_size: 256m
    platform: linux/arm64
    group_add: ["2000", video]
    extra_hosts: ["db.local:10.0.0.5", "host.docker.internal:host-gateway"]
`);
    expect(container(r, "app").securityContext).toEqual({ readOnlyRootFilesystem: "true", allowPrivilegeEscalation: "false", capabilities: { drop: ["NET_RAW", "ALL"] } });
    const pod = get(find(r, "Deployment", "app"), "spec", "template", "spec") as PlainMap;
    expect(pod.hostAliases).toEqual([{ ip: "10.0.0.5", hostnames: ["db.local"] }]);
    expect(pod.nodeSelector).toEqual({ "kubernetes.io/arch": "arm64" });
    expect(pod.securityContext).toEqual({ supplementalGroups: ["2000"] });
    expect(pod.volumes).toEqual([{ name: "shm", emptyDir: { medium: "Memory", sizeLimit: "256Mi" } }]);
  });

  it("finds the port of a service that lists none in the settings of another", () => {
    const r = ok("services:\n  web:\n    image: web:1\n    environment:\n      API: http://api:3000/v1\n  api:\n    image: api:1\n");
    expect(get(find(r, "Service", "api"), "spec", "ports", 0, "port")).toBe("3000");
    expect(r.warnings.some((w) => w.service === "api" && /web calls api:3000/.test(w.detail))).toBe(true);
  });

  it("produces YAML that parses back into the same number of documents", () => {
    const r = ok(CHAT, { namespace: "chat" });
    expect(docs(r)).toHaveLength(r.resources.length);
    expect(r.yaml.split("\n---\n")).toHaveLength(r.resources.length);
  });
});

describe("convertCompose: anchors, variables and env files", () => {
  it("keeps settings pulled in through anchors and merge keys, local keys winning", () => {
    const r = ok(`x-common: &common
  image: myorg/app:1.4.0
  environment: &env
    LOG_LEVEL: info
  deploy:
    resources:
      limits:
        memory: 512m
x-ports: &ports
  ports:
    - "8080:8080"
services:
  api:
    <<: [*common, *ports]
  worker:
    <<: *common
    image: myorg/worker:2.0.0
    environment:
      <<: *env
      QUEUE: jobs
`);
    expect(container(r, "api")).toMatchObject({ image: "myorg/app:1.4.0", env: [{ name: "LOG_LEVEL", value: "info" }], resources: { limits: { memory: "512Mi" } } });
    expect(r.resources).toContainEqual({ kind: "Service", name: "api" });
    expect(container(r, "worker").image).toBe("myorg/worker:2.0.0");
    expect(container(r, "worker").env).toEqual([
      { name: "LOG_LEVEL", value: "info" },
      { name: "QUEUE", value: "jobs" },
    ]);
    expect(r.notCarried.some((n) => n.key === "<<")).toBe(false);
  });

  it("fills in ${VAR:-default} and ${VAR-default} in ports and images", () => {
    const r = ok(`services:
  web:
    image: "myorg/web:\${TAG:-1.2.0}"
    ports:
      - "\${PORT:-3000}:3000"
      - \${METRICS-9100}
`);
    expect(container(r, "web").image).toBe("myorg/web:1.2.0");
    expect(get(find(r, "Service", "web"), "spec", "ports")).toEqual([
      { name: "tcp-3000", port: "3000", targetPort: "3000" },
      { name: "tcp-9100", port: "9100", targetPort: "9100" },
    ]);
    expect(r.notCarried.some((n) => n.key === "ports")).toBe(false);
    expect(r.warnings.some((w) => /no tag/.test(w.detail))).toBe(false);
  });

  it("warns when a variable has no default", () => {
    const r = ok(`services:
  web:
    image: "myorg/web:\${TAG}"
    ports:
      - "\${HOST_PORT}:80"
`);
    expect(r.resources).toContainEqual({ kind: "Service", name: "web" });
    expect(r.warnings.find((w) => w.key === "ports")?.detail).toMatch(/HOST_PORT/);
    expect(r.warnings.find((w) => w.key === "image")?.detail).toMatch(/TAG/);
  });

  it("names the env_file Secret apart from the generated one and references it from the Deployment", () => {
    const r = ok(`services:
  api:
    image: myorg/api:1.0.0
    env_file:
      - .env
      - path: ./secrets.env
    environment:
      DB_PASSWORD: hunter2
`);
    const note = r.notCarried.find((n) => n.service === "api" && n.key === "env_file")!.detail;
    expect(note).toMatch(/kubectl create secret generic api-env --from-env-file=\.env --from-env-file=\.\/secrets\.env/);
    expect(note).not.toMatch(/api-secrets/);
    expect(container(r, "api").envFrom).toEqual([{ secretRef: { name: "api-env" } }]);
    expect(r.resources).toContainEqual({ kind: "Secret", name: "api-secrets" });
  });
});

describe("convertCompose: StatefulSets for databases", () => {
  const APP = `services:
  web:
    image: myorg/web:1.0.0
    ports:
      - "8000:8000"
    environment:
      DB_HOST: db
      DATABASE_URL: postgres://app:change-me@db:5432/app
  db:
    image: postgres:16
    environment:
      POSTGRES_PASSWORD: change-me
    deploy:
      resources:
        limits:
          memory: 512M
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres"]
      interval: 10s
    volumes:
      - db-data:/var/lib/postgresql/data
volumes:
  db-data:
`;
  const r = ok(APP);
  const sts = () => find(r, "StatefulSet", "db");
  const stsContainer = get(find(r, "StatefulSet", "db"), "spec", "template", "spec", "containers", 0) as PlainMap;

  it("turns a postgres service with a named volume into a StatefulSet with a headless Service and no separate claim", () => {
    expect(r.resources).toEqual([
      { kind: "Secret", name: "web-secrets" },
      { kind: "Secret", name: "db-secrets" },
      { kind: "Deployment", name: "web" },
      { kind: "Service", name: "web" },
      { kind: "StatefulSet", name: "db" },
      { kind: "Service", name: "db" },
      { kind: "Service", name: "db-headless" },
    ]);
    const spec = get(sts(), "spec") as PlainMap;
    expect(r.claimTemplates).toBe(1);
    expect(spec.serviceName).toBe("db-headless");
    expect(spec.replicas).toBe("1");
    expect(spec.strategy).toBeUndefined();
    expect(spec.updateStrategy).toBeUndefined();
    expect(spec.podManagementPolicy).toBeUndefined();
    expect(spec.volumeClaimTemplates).toEqual([
      { metadata: { name: "db-data" }, spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } } },
    ]);
    expect(get(sts(), "spec", "template", "spec", "volumes")).toBeUndefined();
    expect(stsContainer.volumeMounts).toEqual([{ name: "db-data", mountPath: "/var/lib/postgresql/data", subPath: "data" }]);

    const headless = find(r, "Service", "db-headless");
    expect(get(headless, "spec", "clusterIP")).toBe("None");
    expect(get(headless, "spec", "selector")).toEqual({ app: "db" });
  });

  it("keeps env, secrets, probes and resources as a Deployment would have them", () => {
    expect(stsContainer.env).toEqual([{ name: "POSTGRES_PASSWORD", valueFrom: { secretKeyRef: { name: "db-secrets", key: "POSTGRES_PASSWORD" } } }]);
    expect(get(stsContainer, "readinessProbe", "exec", "command")).toEqual(["pg_isready", "-U", "postgres"]);
    expect(get(stsContainer, "resources", "limits", "memory")).toBe("512Mi");
    const depContainer = container(ok(APP, { statefulSets: false }), "db");
    expect({ ...stsContainer, ports: undefined }).toEqual({ ...depContainer, ports: undefined });
  });

  it("keeps the Service named after the Compose service, so db:5432 in another service still resolves", () => {
    const svc = find(r, "Service", "db");
    expect(get(svc, "spec", "clusterIP")).toBeUndefined();
    expect(get(svc, "spec", "selector")).toEqual({ app: "db" });
    // No port in Compose: the Service uses postgres's default port, and says so.
    expect(get(svc, "spec", "ports")).toEqual([{ port: "5432", targetPort: "5432" }]);
    expect(stsContainer.ports).toEqual([{ containerPort: "5432" }]);
    expect(r.warnings.some((w) => w.service === "db" && w.key === "ports" && /5432/.test(w.detail))).toBe(true);
    expect(container(r, "web").env).toContainEqual({ name: "DB_HOST", value: "db" });
    expect(get(find(r, "Secret", "web-secrets"), "stringData", "DATABASE_URL")).toBe("postgres://app:change-me@db:5432/app");
  });

  it("notes that more replicas do not replicate the database, and that the claim outlives the StatefulSet", () => {
    const note = r.warnings.find((w) => w.service === "db" && w.key === "volumes")!.detail;
    expect(note).toMatch(/StatefulSet with one replica/);
    expect(note).toMatch(/db-data-db-0/);
    expect(note).toMatch(/does not replicate/);
    expect(r.warnings.some((w) => /placeholder/.test(w.detail) && /1Gi/.test(w.detail))).toBe(true);
  });

  it("caps Compose replicas at 1 and lists why", () => {
    const r2 = ok(APP.replace("    deploy:\n", "    deploy:\n      replicas: 3\n"));
    expect(get(find(r2, "StatefulSet", "db"), "spec", "replicas")).toBe("1");
    expect(r2.notCarried.some((n) => n.service === "db" && n.key === "deploy" && /3 replicas/.test(n.detail))).toBe(true);
  });

  it("keeps the ports listed in Compose and the chosen exposure on the main Service", () => {
    const r2 = ok(CHAT, { exposure: "LoadBalancer" });
    expect(get(find(r2, "Service", "mongodb"), "spec", "type")).toBe("LoadBalancer");
    expect(get(find(r2, "Service", "mongodb"), "spec", "ports")).toEqual([{ port: "27017", targetPort: "27017" }]);
    expect(get(find(r2, "Service", "mongodb-headless"), "spec", "type")).toBeUndefined();
    expect(r2.resources).not.toContainEqual({ kind: "PersistentVolumeClaim", name: "mongo-data" });
    // MONGODB_URI in the backend uses mongodb:27017, which the Service of that name still serves.
    expect(get(find(r2, "Secret", "backend-secrets"), "stringData", "MONGODB_URI")).toMatch(/@mongodb:27017\//);
  });

  it("returns the old Deployment and PersistentVolumeClaim output when the option is off", () => {
    const off = ok(APP, { statefulSets: false });
    expect(off.resources).toEqual([
      { kind: "Secret", name: "web-secrets" },
      { kind: "Secret", name: "db-secrets" },
      { kind: "PersistentVolumeClaim", name: "db-data" },
      { kind: "Deployment", name: "web" },
      { kind: "Service", name: "web" },
      { kind: "Deployment", name: "db" },
      { kind: "Service", name: "db" },
    ]);
    expect(get(find(off, "Deployment", "db"), "spec", "strategy", "type")).toBe("Recreate");
    expect(off.warnings.some((w) => /single-replica Deployment with the Recreate strategy/.test(w.detail))).toBe(true);
  });

  it("leaves a database with only a bind mount as a Deployment with the bind-mount note", () => {
    const r2 = ok(`services:
  db:
    image: mysql:8.4
    volumes:
      - ./data:/var/lib/mysql
`);
    expect(r2.resources).toEqual([{ kind: "Deployment", name: "db" }, { kind: "Service", name: "db" }]);
    expect(r2.notCarried.some((n) => n.service === "db" && n.key === "volumes" && /bind mount \.\/data/.test(n.detail))).toBe(true);
  });

  it("leaves a non-database service with a named volume as a Deployment with a claim", () => {
    const r2 = ok(`services:
  app:
    image: myorg/uploads:2.0.0
    volumes:
      - uploads:/srv/uploads
volumes:
  uploads:
`);
    expect(r2.resources).toEqual([
      { kind: "PersistentVolumeClaim", name: "uploads" },
      { kind: "Deployment", name: "app" },
    ]);
    expect(get(find(r2, "Deployment", "app"), "spec", "strategy", "type")).toBe("Recreate");
  });

  it("keeps a database Deployment when another service mounts the same volume", () => {
    const r2 = ok(`services:
  db:
    image: postgres:16
    volumes:
      - shared:/var/lib/postgresql/data
  backup:
    image: myorg/backup:1.0.0
    volumes:
      - shared:/backup
volumes:
  shared:
`);
    expect(r2.resources).toContainEqual({ kind: "Deployment", name: "db" });
    expect(r2.resources).toContainEqual({ kind: "PersistentVolumeClaim", name: "shared" });
    expect(r2.resources.some((x) => x.kind === "StatefulSet")).toBe(false);
    expect(r2.warnings.some((w) => w.service === "db" && /another service mounts the same volume/.test(w.detail))).toBe(true);
  });

  it("passes the manifest checker with no high findings and nothing the Deployment version lacks", () => {
    const on = checkManifest(r.yaml);
    const off = checkManifest(ok(APP, { statefulSets: false }).yaml);
    if ("error" in on || "error" in off) throw new Error("checker failed");
    const dbFindings = (c: typeof on) => c.findings.filter((f) => f.resource?.endsWith("/db"));
    expect(on.workloads).toContainEqual(expect.objectContaining({ kind: "StatefulSet", name: "db" }));
    expect(dbFindings(on).filter((f) => f.severity === "high")).toEqual([]);
    const offIds = new Set(dbFindings(off).map((f) => `${f.id}:${f.severity}`));
    for (const f of dbFindings(on)) expect(offIds).toContain(`${f.id}:${f.severity}`);
  });
});

describe("databaseImage", () => {
  it("matches database images with any registry, path, tag or digest", () => {
    for (const image of [
      "postgres:16", "postgres", "docker.io/library/postgres:16-alpine", "bitnami/postgresql:16", "registry.local:5000/team/mysql:8",
      "mariadb@sha256:abc", "mongo:7", "redis:7-alpine", "valkey/valkey:8", "rabbitmq:3-management",
      "docker.elastic.co/elasticsearch/elasticsearch:8.15.0", "opensearchproject/opensearch:2",
    ])
      expect(databaseImage(image), image).toBeDefined();
    expect(databaseImage("postgres:16")?.port).toBe(5432);
    expect(databaseImage("bitnami/mongodb:7")?.port).toBe(27017);
  });

  it("ignores exporters, admin UIs and other images", () => {
    for (const image of [
      "prometheuscommunity/postgres-exporter:v0.15.0", "mongo-express:1", "rediscommander/redis-commander", "opensearchproject/opensearch-dashboards:2",
      "nginx:1.27", "myorg/web:1.0.0",
    ])
      expect(databaseImage(image), image).toBeUndefined();
  });
});

it("names the security options and groups it cannot carry over", () => {
  const out = ok(`services:\n  a:\n    image: nginx:1.29\n    security_opt: [no-new-privileges:true, "seccomp:unconfined"]\n    group_add: ["999", docker]`);
  expect(out.yaml).toContain("allowPrivilegeEscalation: false");
  expect(out.yaml).toMatch(/supplementalGroups:\s+- 999\b/);
  expect(out.notCarried.map((n) => n.key)).toEqual(expect.arrayContaining(["security_opt", "group_add"]));
});

it("tries a one-off service again when it depends on another one", () => {
  const out = ok(`services:\n  migrate:\n    image: app:1\n    restart: "no"\n    depends_on: [db]\n  db:\n    image: postgres:17`);
  expect(out.yaml).toContain("backoffLimit: 6");
  expect(out.warnings.map((w) => w.detail).join()).toContain("tried up to 6 more times");
});

it("keeps .env values out of the notes", () => {
  const out = convertCompose(`services:\n  a:\n    image: app:1\n    command: run --key \${API_KEY}\n    environment:\n      API_KEY: \${API_KEY}\n      DB: postgres://u:\${API_KEY}@db/x\n    labels: {k: "\${API_KEY}"}\n    volumes: ["./x:/y"]\n    healthcheck: {test: "check \${API_KEY}"}`, { env: "API_KEY=s3cret-value-1" });
  if ("error" in out) throw new Error(out.error);
  expect(JSON.stringify([out.warnings, out.notCarried])).not.toContain("s3cret-value-1");
});
