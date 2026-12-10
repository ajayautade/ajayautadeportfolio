// DRAFT: written from the public repo on 2026-12-07; review before publishing.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "socketio-chat-app-nginx-docker-kubernetes",
  title: "Deploying a Socket.io chat app: WebSockets through Nginx, Docker Compose and Kubernetes",
  seoTitle: "Socket.io chat app: WebSockets via Nginx and Kubernetes",
  description:
    "How a React, Node.js and MongoDB chat app is containerised, how Nginx must be set up for WebSockets, and what changes when it moves to Kubernetes.",
  date: "2026-12-04",
  tags: ["Docker", "Kubernetes", "Nginx", "Jenkins"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  project: "chat-app",
  cta: "Real-time features that drop connections behind your proxy or load balancer? I can trace where the WebSocket breaks and fix the setup.",
  summary:
    "A real-time app needs Nginx to pass WebSocket upgrades: proxy_http_version 1.1 plus the Upgrade and Connection headers. In Docker Compose, wait for MongoDB to be healthy and keep its port private. In Kubernetes, keep credentials in a Secret, give MongoDB real storage, and add sticky sessions and the Socket.io Redis adapter before running more than one back-end replica.",
};

export const headings: Heading[] = [
  { id: "three-parts", title: "Three containers" },
  { id: "images", title: "The images" },
  { id: "websockets", title: "WebSockets through Nginx" },
  { id: "compose", title: "Docker Compose" },
  { id: "jenkins", title: "The Jenkins pipeline" },
  { id: "kubernetes", title: "Moving it to Kubernetes" },
  { id: "scaling", title: "More than one back-end replica" },
  { id: "summary", title: "What to take from it" },
];

const frontendDockerfile = `
# Stage 1: build the React app
FROM node:18-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: serve the static files
FROM nginx:stable-alpine
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
`;

const nginxConf = `
location / {
    try_files $uri $uri/ /index.html;
}

location /api/ {
    proxy_pass http://backend:5001/api/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
}

location /socket.io/ {
    proxy_pass http://backend:5001/socket.io/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "Upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
`;

const composeBetter = `
services:
  mongodb:
    image: mongo:7
    env_file: .env.mongo          # root user and password, git-ignored
    volumes:
      - mongo-data:/data/db
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping')"]
      interval: 10s
      retries: 5
    # no "ports:" - only the back end needs to reach it

  backend:
    build: ./backend
    env_file: .env.backend        # MONGODB_URI, JWT_SECRET, PORT
    depends_on:
      mongodb:
        condition: service_healthy

  frontend:
    build: ./frontend
    ports:
      - "80:80"
    depends_on:
      - backend

volumes:
  mongo-data:
`;

const qualityGate = `
stage('Quality Gate') {
  steps {
    timeout(time: 5, unit: 'MINUTES') {
      waitForQualityGate abortPipeline: true
    }
  }
}
`;

const ingressBefore = `
metadata:
  annotations:
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  rules:
  - http:
      paths:
      - path: "/"
        backend: { service: { name: frontend, port: { number: 80 } } }
      - path: "/api"
        backend: { service: { name: backend, port: { number: 5001 } } }
`;

const ingressAfter = `
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: chatapp-ingress
  namespace: chat-app
spec:
  ingressClassName: nginx
  rules:
  - host: chat.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: frontend
            port:
              number: 80
`;

const secretEnv = `
env:
  - name: MONGODB_URI
    valueFrom:
      secretKeyRef:
        name: chatapp-secrets
        key: mongodb-uri
  - name: JWT_SECRET
    valueFrom:
      secretKeyRef:
        name: chatapp-secrets
        key: jwt
`;

const sticky = `
metadata:
  annotations:
    nginx.ingress.kubernetes.io/affinity: "cookie"
    nginx.ingress.kubernetes.io/session-cookie-name: "chat-route"
`;

const redisAdapter = `
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";

const pub = createClient({ url: process.env.REDIS_URL });
const sub = pub.duplicate();
await Promise.all([pub.connect(), sub.connect()]);

io.adapter(createAdapter(pub, sub));
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A static website is easy to put behind a proxy. A chat app is not: every open browser holds a
        connection to the server, and if anything between them handles that connection wrongly, messages
        stop arriving and nothing shows an error. My <A href="/projects/chat-app">chat app project</A> is a
        React, Node.js and MongoDB app with real-time messages over Socket.io. This article is not about the
        app&apos;s code. It is about running it: the images, the Nginx setup that WebSockets need, Docker
        Compose, a Jenkins pipeline, and the Kubernetes manifests.
      </p>

      <H2 id="three-parts">Three containers</H2>
      <ul>
        <li>
          <strong>Front end</strong>: the React app, built to static files and served by Nginx on port 80.
          The same Nginx also forwards API and Socket.io traffic to the back end.
        </li>
        <li>
          <strong>Back end</strong>: Node.js with Express on port 5001. It serves the REST API, handles
          login with JWT, and runs the Socket.io server.
        </li>
        <li>
          <strong>MongoDB</strong>: stores users and messages, with a volume so the data outlives the
          container.
        </li>
      </ul>
      <p>
        The browser only ever talks to the front-end container. That one entry point is what makes the rest
        of the setup simple: one port to publish, one place for TLS, and no cross-origin requests.
      </p>

      <H2 id="images">The images</H2>
      <p>The front end uses a two-stage build, so Node.js and the build tools never ship:</p>
      <CodeBlock lang="dockerfile" title="frontend/Dockerfile" code={frontendDockerfile} />
      <p>
        The back-end image also uses two stages, installs only production dependencies, and switches to a
        non-root user before starting. If someone finds a hole in the app, they land in a container where
        they cannot install anything or write outside the app&apos;s folder. I covered the same multi-stage
        technique for a much bigger image in{" "}
        <A href="/blog/shrink-ml-docker-image-multi-stage-build">Shrinking a PyTorch Docker image</A>, and the{" "}
        <A href="/tools/dockerfile-checker">Dockerfile checker</A> flags the common gaps, such as running as
        root.
      </p>

      <H2 id="websockets">WebSockets through Nginx</H2>
      <p>
        This is the part that breaks most often. A WebSocket starts as a normal HTTP request with an{" "}
        <code>Upgrade: websocket</code> header. The proxy has to pass that header on and keep the connection
        open. Nginx does neither by default: it talks to the upstream over HTTP/1.0 and drops the{" "}
        <code>Upgrade</code> and <code>Connection</code> headers, because they only apply to one hop.
      </p>
      <CodeBlock lang="nginx" title="frontend/nginx.conf (trimmed)" code={nginxConf} />
      <ul>
        <li>
          <strong>
            <code>proxy_http_version 1.1</code>
          </strong>{" "}
          because the upgrade mechanism does not exist in HTTP/1.0.
        </li>
        <li>
          <strong>
            <code>Upgrade</code> and <code>Connection</code>
          </strong>{" "}
          passed on explicitly, so the back end sees the upgrade request.
        </li>
        <li>
          <strong>
            <code>try_files ... /index.html</code>
          </strong>{" "}
          for everything else, so the React router can handle any URL a user reloads.
        </li>
      </ul>
      <Callout title="If it still drops">
        <p>
          Nginx closes a proxied connection that has been silent for 60 seconds by default. Socket.io sends a
          heartbeat more often than that, so this setup is fine, but a raw WebSocket app with no heartbeat
          needs a longer <code>proxy_read_timeout</code>. If the app sits behind a cloud load balancer as
          well, check that one&apos;s idle timeout too.
        </p>
      </Callout>

      <H2 id="compose">Docker Compose</H2>
      <p>
        The repository&apos;s Compose file starts all three containers on one network, which is the quickest
        way to run the app. If I were running it on a server for real users, I would change three things:
      </p>
      <ul>
        <li>
          <strong>Wait for the database to be ready.</strong> A plain <code>depends_on</code> only waits for
          the MongoDB container to start, not for MongoDB to accept connections. A healthcheck plus{" "}
          <code>condition: service_healthy</code> stops the back end crashing on its first connect.
        </li>
        <li>
          <strong>Keep MongoDB private.</strong> Only the back end needs to reach it, over the Compose
          network. Publishing port 27017 on the host opens the database to anyone who can reach the server.
        </li>
        <li>
          <strong>Move credentials into git-ignored env files</strong>, so the Compose file can be shared
          without sharing passwords or the JWT secret.
        </li>
      </ul>
      <CodeBlock lang="yaml" title="docker-compose.yml" code={composeBetter} />

      <H2 id="jenkins">The Jenkins pipeline</H2>
      <p>
        The Jenkinsfile has four stages: clean the workspace, check out the code, run a SonarQube scan, and
        deploy with <code>docker compose up -d --build</code>. Scanning before deploying is a good habit, but
        a scan on its own only produces a report. To make it block a bad change, add a stage that waits for
        SonarQube&apos;s quality gate and fails the build if it does not pass:
      </p>
      <CodeBlock lang="groovy" title="Jenkinsfile" code={qualityGate} />
      <p>
        This needs a webhook from SonarQube back to Jenkins, so Jenkins hears when the analysis finishes. If
        you are choosing a CI system rather than keeping one, I compared the two common options in{" "}
        <A href="/blog/github-actions-vs-jenkins-small-team">GitHub Actions vs Jenkins for a small team</A>.
      </p>

      <H2 id="kubernetes">Moving it to Kubernetes</H2>
      <p>
        The repository also has manifests for a namespace, the three deployments and their services, an
        ingress, a secret and a persistent volume for MongoDB. The README lists Kubernetes as planned work,
        so treat them as a first draft. Here is what I would change before applying them to a real cluster.
      </p>

      <H3>Let the front end route everything</H3>
      <p>The draft ingress sends <code>/</code> to the front end and <code>/api</code> to the back end, with one annotation:</p>
      <CodeBlock lang="yaml" title="k8s/ingress.yml (trimmed)" code={ingressBefore} />
      <p>
        With ingress-nginx, <code>rewrite-target: /</code> with no capture group rewrites every matching
        request to <code>/</code>. A call to <code>/api/messages</code> reaches the back end as{" "}
        <code>/</code>, and a request for a JavaScript file comes back as the home page. Since the front
        end&apos;s Nginx already forwards <code>/api/</code> and <code>/socket.io/</code>, the simplest fix
        is to drop the annotation and send everything to the front end:
      </p>
      <CodeBlock lang="yaml" title="k8s/ingress.yml" code={ingressAfter} />

      <H3>Every credential in the Secret</H3>
      <p>
        The JWT secret already comes from a Kubernetes Secret, but the MongoDB connection string, which
        includes the password, is written into the deployment as plain text. Read both from the Secret:
      </p>
      <CodeBlock lang="yaml" title="k8s/backend-deployment.yml (env)" code={secretEnv} />
      <p>
        A Secret written as YAML is only base64-encoded, not encrypted, so it should not be committed either.
        Sealed Secrets or the External Secrets Operator let you keep the definition in Git safely.
      </p>

      <H3>Real storage for MongoDB</H3>
      <p>
        The draft volume is a <code>hostPath</code>: the data lives in a folder on whichever node the pod
        happens to run on. If the pod moves to another node, it starts with an empty database. On a real
        cluster, let a storage class create the volume (on EKS, an EBS volume), and run MongoDB as a
        StatefulSet, or use a managed database and skip running it yourself.
      </p>

      <H3>Probes, limits and fixed tags</H3>
      <p>
        Add readiness and liveness probes so traffic only reaches pods that are ready, set CPU and memory
        requests and limits, and replace <code>:latest</code> with a version tag so a rollout is
        repeatable. The <A href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</A> points
        out each of these, along with <code>hostPath</code> volumes and plain-text secrets, in a manifest
        you paste in.
      </p>

      <H2 id="scaling">More than one back-end replica</H2>
      <p>
        The manifests run one back-end pod, and that is the right choice until you have a plan for the two
        problems a second pod brings.
      </p>
      <p>
        <strong>Sticky sessions.</strong> Socket.io usually starts with a few HTTP requests before it
        upgrades to a WebSocket, and all of them must reach the same pod. With two pods and no affinity, the
        connection fails part of the time. ingress-nginx can pin a browser to one pod with a cookie, but
        only on the route that reaches the back-end pods directly. With the single route above, Nginx in the
        front-end pods would do the balancing, so give <code>/socket.io/</code> its own ingress rule to the
        back-end service and put the affinity on that:
      </p>
      <CodeBlock lang="yaml" code={sticky} />
      <p>
        <strong>Messages across pods.</strong> Each Socket.io server only knows the browsers connected to
        it. If Alice is on pod A and Bob is on pod B, a message from Alice never reaches Bob. The Redis
        adapter fixes that by sending every event through Redis to all pods:
      </p>
      <CodeBlock lang="js" title="backend: socket setup" code={redisAdapter} />

      <H2 id="summary">What to take from it</H2>
      <ul>
        <li>Put one entry point in front of the app and let it route API and WebSocket traffic.</li>
        <li>
          Configure WebSocket upgrades on every proxy in the path: <code>proxy_http_version 1.1</code>,{" "}
          <code>Upgrade</code> and <code>Connection</code>.
        </li>
        <li>Wait for the database to be healthy, and never publish its port.</li>
        <li>Keep every credential in a Secret, and the Secret itself out of Git.</li>
        <li>Give the database storage that does not depend on one node.</li>
        <li>Add sticky sessions and the Redis adapter before running a second back-end replica.</li>
      </ul>
      <p>
        The manifests and Compose file are on the <A href="/projects/chat-app">project page</A>. If you are
        still deciding where to run containers on AWS, start with{" "}
        <A href="/blog/ecs-or-eks-small-team">ECS or EKS for a small team</A>.
      </p>
    </Prose>
  );
}
