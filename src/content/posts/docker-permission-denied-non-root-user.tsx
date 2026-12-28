// Checked on 25 December 2026. Every docker command and error here was run on Docker 29.10 with Node 22 and a small local
// base image, because Docker Hub could not be reached from the test machine. The Kubernetes parts were read, not run: the error
// text and the check come from the kubelet source at v1.38.0 (security_context_others.go), fsGroup and the sysctl from the
// Kubernetes docs, and the port settings from the containerd 1.7 and 2.0 source.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "docker-permission-denied-non-root-user",
  title: "You added USER to the Dockerfile and now it's “permission denied”",
  seoTitle: "Docker permission denied with a non-root user: fixes",
  description:
    "COPY --chown often doesn't fix it. How to find what the app writes, and how to sort out folders, volumes, home directories, scripts and port 80.",
  date: "2026-12-25",
  tags: ["Docker", "Kubernetes", "Security"],
  readingMinutes: 6,
  service: "docker-kubernetes",
  cta: "Have images that still run as root because the last attempt broke them? I can move them over one at a time and fix the volumes and manifests that go with them.",
  summary:
    "A container that worked as root fails after USER because the app writes somewhere root owns. WORKDIR creates its folder as root, so COPY --chown alone doesn't help. Create the folders the app writes to with install -d and the app's user ID, before USER. Existing volumes keep their old owner and need one chown. On Kubernetes, write the user as a number.",
};

export const headings: Heading[] = [
  { id: "find-it", title: "First, find out what it writes" },
  { id: "the-folder", title: "The folder belongs to root" },
  { id: "volumes", title: "The volume remembers" },
  { id: "home", title: "The user has no home" },
  { id: "script", title: "The start script" },
  { id: "port", title: "Port 80" },
  { id: "kubernetes", title: "What changes on Kubernetes" },
];

const dockerfile = `
FROM node:22-slim
WORKDIR /app
COPY . .
RUN useradd --create-home --uid 10001 app
USER 10001
CMD ["node", "server.js"]
`;

const error = `
Error: EACCES: permission denied, mkdir 'uploads'
`;

const diff = `
$ docker run --name probe --user 0 myapp    # use it a little, then stop it
$ docker diff probe
C /app
A /app/uploads
A /app/uploads/hello.txt
$ docker rm probe
`;

const chownTrap = `
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY --chown=10001:10001 . .
USER 10001
`;

const ls = `
$ docker run --rm myapp ls -ld /app /app/server.js
drwxr-xr-x 1 root root 4096 Dec 25 18:13 /app
-rw-r--r-- 1 app  app   146 Dec 25 18:13 /app/server.js
`;

const fixed = `
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY . .
RUN install -d -o 10001 -g 10001 uploads
USER 10001
CMD ["node", "server.js"]
`;

const volume = `
docker run --rm --user 0 -v uploads:/data myapp chown -R 10001:10001 /data
`;

const bind = `
docker run --user "$(id -u):$(id -g)" -v "$PWD/uploads:/app/uploads" myapp
`;

const home = `
$ docker run --rm --user 12345 myapp sh -c 'echo $HOME; mkdir ~/.npm'
/
mkdir: cannot create directory '//.npm': Permission denied
`;

const script = `
exec: "/start.sh": permission denied
`;

const chmod = `
COPY --chmod=755 start.sh /start.sh
`;

const kubelet = `
container has runAsNonRoot and image has non-numeric user (app), cannot verify user is non-root
`;

const pod = `
spec:
  securityContext:
    runAsNonRoot: true
    fsGroup: 10001
    fsGroupChangePolicy: OnRootMismatch
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A scanner complains that the container runs as root. You add two lines to the Dockerfile, the build passes, and the
        container dies as soon as it starts.
      </p>
      <CodeBlock lang="dockerfile" title="Dockerfile" code={dockerfile} />
      <CodeBlock lang="text" code={error} />
      <p>
        The tempting fix is to delete the two lines again. The next one down the list of search results is{" "}
        <code>chmod -R 777</code>, which is worse, because then any process in the container can rewrite your code. The real cause is
        usually one of five things, and most take a line to fix.
      </p>

      <H2 id="find-it">First, find out what it writes</H2>
      <p>
        You could fix one error, rebuild, hit the next and go round like that all afternoon. Or run the image as root one last time and
        ask Docker what changed:
      </p>
      <CodeBlock lang="bash" code={diff} />
      <p>
        <code>A</code> is added, <code>C</code> is changed. That&rsquo;s the full list of places your app needs to write to, apart from
        volumes, which don&rsquo;t show up here. Click through the parts of the app that save something first. An upload that nobody
        tried won&rsquo;t be in the list.
      </p>

      <H2 id="the-folder">The folder belongs to root</H2>
      <p>
        Most people reach for <code>--chown</code> next:
      </p>
      <CodeBlock lang="dockerfile" title="Still fails" code={chownTrap} />
      <p>Same error. Look at who owns what:</p>
      <CodeBlock lang="bash" code={ls} />
      <p>
        The files are yours. The folder isn&rsquo;t. <code>WORKDIR</code> created <code>/app</code> while the build was still running as
        root, and <code>COPY --chown</code> only sets the owner of what it copies. To create <code>uploads</code> you need write access
        to the folder around it.
      </p>
      <p>
        You could move <code>USER</code> above <code>WORKDIR</code>, and then the folder belongs to the app. I&rsquo;d rather not hand
        over all of it. If somebody finds a way to write files through your app, it&rsquo;s nice when they can&rsquo;t write over{" "}
        <code>server.js</code>. So leave the code with root, which the app can still read, and give away only the folder from the list:
      </p>
      <CodeBlock lang="dockerfile" title="Dockerfile" code={fixed} />
      <p>
        <code>install -d</code> makes a folder and sets its owner in one go. Don&rsquo;t use <code>RUN chown -R</code> on the whole
        app: it stores every file a second time in a new layer. In a test with 50 MB of files, the image grew by 100 MB.
      </p>

      <H2 id="volumes">The volume remembers</H2>
      <p>
        This one gets people who did everything right. The new image works on your laptop and fails on the server, where the volume is
        two years old and full of files that root wrote. Changing the image doesn&rsquo;t change them.
      </p>
      <DataTable
        caption="Who owns the folder inside the container"
        head={["What is mounted", "Owner", "What to do"]}
        rows={[
          ["A new, empty named volume, and the image has that folder", "Copied from the image", "Nothing"],
          ["A new named volume, and the image has no such folder", "root", "Create the folder in the Dockerfile"],
          ["A volume root has written to", "root, for the old files", "Change the owner once"],
          ["A folder from the host", "Whoever owns it on the host", "Match the user ID"],
        ]}
      />
      <p>For an old volume, once, with the app stopped:</p>
      <CodeBlock lang="bash" code={volume} />
      <p>
        Going back to the old image afterwards still works, since root can write anywhere. For a folder from the host on your own
        machine, run the container with your own ID instead:
      </p>
      <CodeBlock lang="bash" code={bind} />
      <p>
        Create that folder before you start. If it doesn&rsquo;t exist, Docker makes it for you, as root.
      </p>

      <H2 id="home">The user has no home</H2>
      <p>
        If the error mentions <code>/.npm</code>, <code>/.cache</code> or <code>/.config</code>, right at the top of the filesystem,
        the user ID has no entry in <code>/etc/passwd</code>. Docker then sets <code>HOME</code> to <code>/</code>:
      </p>
      <CodeBlock lang="bash" code={home} />
      <p>
        That happens with the <code>--user</code> trick above, and on platforms that pick a random ID for you. Set{" "}
        <code>ENV HOME=/tmp</code> if nothing in there matters. If the user is made in the Dockerfile with{" "}
        <code>--create-home</code>, the number is enough, and Docker finds the right folder itself.
      </p>

      <H2 id="script">The start script</H2>
      <CodeBlock lang="text" code={script} />
      <p>
        This one isn&rsquo;t about users at all when it comes from Docker itself, before your app prints anything: the file isn&rsquo;t
        marked as executable, and root gets the same error. It often shows up in the same afternoon because you touched the
        entrypoint. Set the mode while copying:
      </p>
      <CodeBlock lang="dockerfile" code={chmod} />
      <p>
        The related case is a script with mode <code>700</code> on your disk. <code>COPY</code> keeps the mode and makes root the
        owner, so root can run it and your new user can&rsquo;t even read it. The same line fixes both.
      </p>

      <H2 id="port">Port 80</H2>
      <p>
        You&rsquo;ll read that a normal user can&rsquo;t listen on a port below 1024. In a Docker container that stopped being true
        with version 20.10: Docker lowers the limit to 0 inside the container, and a test server took port 80 as user 10001 without
        any setting. With <code>--network host</code> the host&rsquo;s own limit applies and you&rsquo;re back to{" "}
        <code>listen EACCES</code>.
      </p>
      <p>
        On Kubernetes it depends on the runtime. containerd does the same by default from version 2.0, and in 1.7 it was off. Listen on
        8080 and you never have to know. The Service can still offer port 80.
      </p>

      <H2 id="kubernetes">What changes on Kubernetes</H2>
      <p>
        If the pod sets <code>runAsNonRoot: true</code>, the kubelet <A href="/tools/kubernetes-pod-troubleshooter">refuses to start an image</A> that ends in <code>USER app</code>:
      </p>
      <CodeBlock lang="text" code={kubelet} />
      <p>
        It won&rsquo;t look the name up. That&rsquo;s why the Dockerfile above says <code>USER 10001</code>. If you use the{" "}
        <code>node</code> user from the official image, its number is 1000, and you can put it in the Dockerfile or in{" "}
        <code>runAsUser</code>.
      </p>
      <p>Volumes get easier. Give the pod a group and Kubernetes makes the volume writable for it when it mounts:</p>
      <CodeBlock lang="yaml" code={pod} />
      <p>
        By default it goes through every file each time a pod starts, which can take a while on a big volume.{" "}
        <code>OnRootMismatch</code> skips that when the top folder is already right. <code>hostPath</code> volumes don&rsquo;t get
        this treatment, and with some storage drivers the driver does the work, so{" "}
        <A href="https://kubernetes.io/docs/tasks/configure-pod-container/security-context/">check the docs</A> for yours.
      </p>
      <p>
        If you have a Dockerfile that still runs as root, paste it into the{" "}
        <A href="/tools/dockerfile-checker">Dockerfile checker</A>. Tick the non-root fix and it gives you the file back with a
        user that fits the base image. It can&rsquo;t know which folders your app writes to. That part is still{" "}
        <code>docker diff</code> and you. The{" "}
        <A href="/tools/kubernetes-manifest-checker">manifest checker</A> does the same for the pod.
      </p>
    </Prose>
  );
}
