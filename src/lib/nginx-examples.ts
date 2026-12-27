/** The files behind the example buttons of the nginx checker. */
export const NGINX_EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Website and API",
    text: `server {
    listen 80;
    listen 443 ssl http2;
    server_name example.com www.example.com;

    ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;
    ssl_protocols       TLSv1 TLSv1.1 TLSv1.2;

    add_header X-Frame-Options SAMEORIGIN;
    add_header Strict-Transport-Security "max-age=31536000";

    root /var/www/app;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /static {
        alias /var/www/static/;
        add_header Cache-Control "public, max-age=604800";
    }

    location /api {
        proxy_pass http://127.0.0.1:3000/;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:3000
        proxy_set_header Upgrade $http_upgrade;
    }
}
`,
  },
  {
    label: "Docker nginx.conf",
    text: `http {
    upstream app {
        server app:8000;
    }

    server {
        listen 80;
        server_name _;

        location / {
            proxy_pass http://app:8000;
        }

        location /static/ {
            root /usr/share/nginx/html/static;
        }

        location ~ ^/admin {
            proxy_pass http://app/admin;
        }
    }
}
`,
  },
  {
    label: "PHP",
    text: `server {
    listen 80;
    server_name shop.example.com;
    root /var/www/shop/public;
    index index.php index.html;

    location / {
        try_files $uri $uri/ /index.php?$args;
    }

    location ~ .php$ {
        include fastcgi_params;
        fastcgi_pass unix:/run/php/php8.4-fpm.sock;
    }
}
`,
  },
  {
    label: "Sound setup",
    text: `server {
    listen 80;
    listen [::]:80;
    server_name example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name example.com;

    ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    client_max_body_size 20m;
    add_header Strict-Transport-Security "max-age=31536000" always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`,
  },
];
