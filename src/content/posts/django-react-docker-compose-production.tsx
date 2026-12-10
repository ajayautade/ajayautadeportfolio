// DRAFT: written from the public repo on 2026-12-07; review before publishing.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "django-react-docker-compose-production",
  title: "Django and React behind Nginx with Docker Compose: what to change before production",
  seoTitle: "Django and React with Docker Compose in production",
  description:
    "A Django API and React front end with Gunicorn, MySQL and Nginx in Docker Compose, and the changes that make it ready for the internet.",
  date: "2026-12-06",
  tags: ["Docker", "Nginx", "Python"],
  readingMinutes: 8,
  service: "docker-kubernetes",
  project: "notes-app-django",
  cta: "Have an app that runs fine in Docker on your machine but you are not sure it is ready for real users? I can review the setup and make it production-ready.",
  summary:
    "My notes app runs Django under Gunicorn, MySQL and Nginx with Docker Compose, and the React build is served as Django static files through WhiteNoise. Before production: publish only Nginx's port, wait for MySQL to be healthy, read DEBUG, the secret key and allowed hosts from the environment, run collectstatic in the image, pin image versions and add TLS.",
};

export const headings: Heading[] = [
  { id: "the-setup", title: "The setup" },
  { id: "one-door", title: "Only Nginx gets a public port" },
  { id: "startup-order", title: "Start in the right order" },
  { id: "settings", title: "Settings from the environment" },
  { id: "static-files", title: "Static files once DEBUG is off" },
  { id: "image", title: "A smaller, current image" },
  { id: "nginx", title: "Nginx: upstream, headers and TLS" },
  { id: "checklist", title: "Checklist" },
];

const composeOriginal = `
django_app:
  build: .
  ports:
    - "8000:8000"
  command: sh -c "python manage.py migrate --noinput && gunicorn notesapp.wsgi --bind 0.0.0.0:8000"
  env_file:
    - ".env"
  depends_on:
    - db
`;

const composeBetter = `
services:
  nginx:
    build: ./nginx
    ports:
      - "80:80"
      - "443:443"
    depends_on:
      django_app:
        condition: service_healthy

  django_app:
    build: .
    env_file: .env                  # git-ignored
    command: >
      sh -c "python manage.py migrate --noinput &&
             gunicorn notesapp.wsgi --bind 0.0.0.0:8000 --workers 3"
    # no "ports:" - Nginx reaches it over the Compose network
    depends_on:
      db:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "curl -fsS http://localhost:8000/api/ || exit 1"]
      interval: 10s
      retries: 5

  db:
    image: mysql:8.4
    env_file: .env.db               # MYSQL_ROOT_PASSWORD, MYSQL_DATABASE, MYSQL_USER, MYSQL_PASSWORD
    volumes:
      - db-data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]
      interval: 10s
      retries: 10

volumes:
  db-data:
`;

const settings = `
import os

SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]          # fail loudly if it is missing
DEBUG = os.getenv("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = os.getenv("DJANGO_ALLOWED_HOSTS", "").split(",")
CSRF_TRUSTED_ORIGINS = [f"https://{host}" for host in ALLOWED_HOSTS if host]

# Nginx terminates TLS and tells Django the original scheme
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
`;

const envExample = `
# .env.example  (commit this one; the real .env stays out of Git)
DJANGO_SECRET_KEY=change-me
DJANGO_DEBUG=false
DJANGO_ALLOWED_HOSTS=notes.example.com,localhost   # localhost for the container healthcheck
DB_NAME=notes
DB_USER=notes
DB_PASSWORD=change-me
DB_HOST=db
DB_PORT=3306
`;

const dockerfile = `
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

RUN apt-get update \\
 && apt-get install -y --no-install-recommends gcc pkg-config default-libmysqlclient-dev curl \\
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Collect the React build and Django's own assets into STATIC_ROOT for WhiteNoise.
# A dummy key is enough here: collectstatic does not use it.
RUN DJANGO_SECRET_KEY=build-only python manage.py collectstatic --noinput

RUN useradd --create-home app
USER app

EXPOSE 8000
`;

const nginxConf = `
upstream django {
    server django_app:8000;
}

server {
    listen 80;
    server_name notes.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name notes.example.com;

    ssl_certificate     /etc/letsencrypt/live/notes.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/notes.example.com/privkey.pem;

    client_max_body_size 5m;

    location / {
        proxy_pass http://django;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;

export default function Article() {
  return (
    <Prose>
      <p>
        My <A href="/projects/notes-app-django">notes app</A> is the smallest project in my portfolio and the
        one the others build on: a Django REST API, a React front end, a MySQL database and Nginx in front,
        all started with one <code>docker compose up</code>. It works. But &quot;it works on my
        machine&quot; and &quot;it is safe on the internet&quot; are different bars. This article goes
        through the setup and the changes I would make before real users touch it.
      </p>

      <H2 id="the-setup">The setup</H2>
      <ul>
        <li>
          <strong>nginx</strong>: takes requests on port 80 and proxies them to Django.
        </li>
        <li>
          <strong>django_app</strong>: runs the database migrations, then starts Gunicorn on port 8000. The
          React app is built ahead of time and served by Django as static files, through WhiteNoise.
        </li>
        <li>
          <strong>db</strong>: MySQL, with its data on a volume and a healthcheck using{" "}
          <code>mysqladmin ping</code>.
        </li>
      </ul>
      <p>
        Two choices here are already right for production: Gunicorn instead of Django&apos;s development
        server, and migrations that run automatically on start instead of by hand. The rest is about closing
        doors and moving configuration out of the code.
      </p>

      <H2 id="one-door">Only Nginx gets a public port</H2>
      <p>Here is the Django service as it is in the repository:</p>
      <CodeBlock lang="yaml" title="docker-compose.yml (django_app)" code={composeOriginal} />
      <p>
        <code>ports: &quot;8000:8000&quot;</code> publishes Gunicorn on the host. That gives the world a
        second way in that skips Nginx and everything you configure there: TLS, request size limits,
        rate limits. Nginx reaches Django over the Compose network by its service name, so the port mapping
        is not needed at all. Remove it, and keep the database unpublished as it already is.
      </p>
      <Callout title="Docker and the firewall">
        <p>
          On Linux, Docker writes its own iptables rules for published ports, and they take effect before
          rules added with ufw. A port you thought the firewall blocked can still be open. Not publishing it
          is the reliable fix.
        </p>
      </Callout>

      <H2 id="startup-order">Start in the right order</H2>
      <p>
        The MySQL service already has a healthcheck, but the Django service uses a plain{" "}
        <code>depends_on: db</code>, which only waits for the container to <em>start</em>. MySQL needs a few
        seconds more before it accepts connections, so the first <code>migrate</code> can fail, and the
        container restarts until it gets lucky. Add <code>condition: service_healthy</code> so Compose waits
        for the healthcheck to pass:
      </p>
      <CodeBlock lang="yaml" title="docker-compose.yml" code={composeBetter} />
      <p>
        The same file also pins MySQL to a version. A bare <code>mysql</code> image means
        &quot;latest&quot;, and a new major version can arrive on the next pull and refuse to start on the
        old data. Gunicorn gets an explicit number of workers; its documentation suggests starting around
        two per CPU core plus one and measuring from there.
      </p>

      <H2 id="settings">Settings from the environment</H2>
      <p>
        Like most practice projects, the settings file is set up for development: <code>DEBUG</code> on,{" "}
        <code>ALLOWED_HOSTS</code> open to any host, and CORS open to every origin. In production,{" "}
        <code>DEBUG</code> on shows full error pages, settings included, to anyone who triggers an error.
        Read these values from the environment instead, and make the secret key required:
      </p>
      <CodeBlock lang="python" title="notesapp/settings.py" code={settings} />
      <p>
        Because the React app is served from the same domain as the API, the browser never makes a
        cross-origin request, and the blanket CORS setting can go.
      </p>
      <p>
        Commit an example env file so others know what to set, and keep the real one out of Git:
      </p>
      <CodeBlock lang="bash" title=".env.example" code={envExample} />
      <p>
        If a real secret has ever been committed, removing the file is not enough: it is still in the
        history. Generate a new secret key and new database passwords, then remove the old file.
      </p>

      <H2 id="static-files">Static files once DEBUG is off</H2>
      <p>
        This is the change that surprises people. With <code>DEBUG</code> on, WhiteNoise finds static files
        straight from <code>STATICFILES_DIRS</code>, including the React build. Turn <code>DEBUG</code> off
        and it only serves what is in <code>STATIC_ROOT</code>, which stays empty until{" "}
        <code>collectstatic</code> runs. The site loads with no CSS and no JavaScript. Run{" "}
        <code>collectstatic</code> while building the image, as in the Dockerfile below, so every container
        starts with the files in place.
      </p>

      <H2 id="image">A smaller, current image</H2>
      <p>
        The project uses <code>python:3.9</code> and Django 4.1. Python 3.9 stopped getting security fixes
        in October 2025, and Django 4.1 is past its end of support too. I would move to a current Python and
        Django&apos;s long-term support release, then trim the image:
      </p>
      <CodeBlock lang="dockerfile" title="Dockerfile" code={dockerfile} />
      <ul>
        <li>
          <strong>
            <code>-slim</code>
          </strong>{" "}
          drops most of the full Debian image, leaving only what the app needs.
        </li>
        <li>
          <strong>
            <code>mysqlclient</code> in <code>requirements.txt</code>
          </strong>
          , pinned with everything else, instead of a separate unpinned <code>pip install</code>.
        </li>
        <li>
          <strong>A non-root user</strong>, so a hole in the app does not come with root inside the
          container.
        </li>
      </ul>
      <p>
        The <A href="/tools/dockerfile-checker">Dockerfile checker</A> catches most of these, and{" "}
        <A href="/blog/shrink-ml-docker-image-multi-stage-build">a multi-stage build</A> goes further when an
        image needs build tools that should not ship.
      </p>

      <H2 id="nginx">Nginx: upstream, headers and TLS</H2>
      <p>
        The repository&apos;s Nginx config already passes the right headers: <code>Host</code>, the
        client&apos;s IP and <code>X-Forwarded-Proto</code>. It also defines an <code>upstream</code> block
        that is never used, because <code>proxy_pass</code> names the container directly. Pointing{" "}
        <code>proxy_pass</code> at the upstream keeps the address in one place. What is missing is HTTPS:
      </p>
      <CodeBlock lang="nginx" title="nginx/default.conf" code={nginxConf} />
      <p>
        Get the certificate with Let&apos;s Encrypt&apos;s certbot and mount it into the container, or put
        the server behind a cloud load balancer that handles TLS. Either way, the{" "}
        <code>X-Forwarded-Proto</code> header is how Django knows the original request was HTTPS, which is
        what <code>SECURE_PROXY_SSL_HEADER</code> in the settings reads.
      </p>

      <H2 id="checklist">Checklist</H2>
      <ul>
        <li>Only Nginx publishes ports; Django and MySQL stay on the Compose network.</li>
        <li>
          <code>condition: service_healthy</code> on the database dependency.
        </li>
        <li>
          <code>DEBUG</code>, secret key, allowed hosts and database credentials from a git-ignored env file.
        </li>
        <li>
          <code>collectstatic</code> in the image build.
        </li>
        <li>Pinned image versions, a current Python and Django release, and a non-root user.</li>
        <li>HTTPS, with HTTP redirecting to it.</li>
        <li>
          Database backups that leave the server, and a restore you have tested:{" "}
          <A href="/blog/mysql-backup-to-s3-bash-cron">automated MySQL backups to S3</A>.
        </li>
      </ul>
      <p>
        For everything around the app itself, such as monitoring, alerts and DNS, see{" "}
        <A href="/blog/production-launch-checklist">Before your first production launch: a checklist</A>.
      </p>
    </Prose>
  );
}
