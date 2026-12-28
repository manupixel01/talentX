# TalentX on https://talentx.gptcpalakkad.ac.in

Run on the server as root. Three containers (database, backend, web) start from
`docker-compose.yml`; only `127.0.0.1:6100` is opened, and the server's nginx puts HTTPS
in front. Other sites on the server are not changed.

## 1. Check first

```sh
df -h / && free -h                       # about 5 GB free disk is comfortable
ss -ltn | grep ':6100 '                  # should print nothing; else change the port (see step 2)
grep -rl talentx /etc/nginx/ ; ls -d /var/www/talentx*   # should find nothing
```

## 2. Start the app

```sh
git clone https://github.com/manupixel01/talentX /var/www/talentx.gptcpalakkad.ac.in
cd /var/www/talentx.gptcpalakkad.ac.in
sh deploy/init-env.sh                    # creates .env with random secrets
docker compose up -d --build --wait
curl -s http://127.0.0.1:6100/api/health # {"status":"ok","database":"connected",...}
```

If port 6100 is taken, change `WEB_PORT` in `.env` and `proxy_pass` in the nginx file.

## 3. Connect the domain

The domain is on Cloudflare in "Full (strict)" mode, so the server needs a valid
certificate; without one visitors get error 526. The A record in Cloudflare must
point to this server.

```sh
cp deploy/nginx-talentx.conf /etc/nginx/sites-available/talentx.gptcpalakkad.ac.in
ln -s ../sites-available/talentx.gptcpalakkad.ac.in /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d talentx.gptcpalakkad.ac.in --redirect
curl -sI https://talentx.gptcpalakkad.ac.in/ | head -1
```

## 4. First login

`grep SUPERADMIN .env` shows the username and password. Sign in, change the password in
the app, then blank `INITIAL_SUPERADMIN_PASSWORD` in `.env` (it is only used while the
database has no users).

## Backups

```sh
docker compose exec -T backend node dist/scripts/backup.js     # database -> "backups" volume
docker compose cp backend:/data/backups ./backups-copy         # copy out of Docker
docker compose cp backend:/data/photos ./photos-copy           # photos are not in the database dump
```

Keep copies, and `.env`, somewhere other than this server.
Never run `docker compose down -v`: `-v` deletes the database and photos.

## Updating

Back up first, then:

```sh
git pull
docker compose up -d --build --wait
```

Database migrations run by themselves when the backend starts.
Logs: `docker compose logs -f backend`.
