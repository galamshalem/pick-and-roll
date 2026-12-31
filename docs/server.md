# The server

**Online since 2026-12-31.** What happened is under "The day it went online"; the rest is the plan it followed. Prices are from Azure's public price list on that day, for Linux in Israel Central, in US dollars, for a month of
730 hours. Other regions in Europe differ by about a dollar.

## Which size

| Size | Processor, memory | Server | Address | Disk of 32 GB | Together, a month |
|---|---|---|---|---|---|
| **B2ats v2 (chosen)** | 2 vCPU, 1 GB | 7.81 | 3.65 | 2.88 | **about 14.30** |
| B1ms | 1 vCPU, 2 GB | 17.52 | 3.65 | 2.88 | about 24 |
| B2als v2 | 2 vCPU, 4 GB | 31.32 | 3.65 | 2.88 | about 38 |

- **Enough memory:** with a limit of 512 MB the backend stayed below 400 MB under 100 logins at once, with pictures being opened meanwhile.
- **Azure's student offer lists 750 free hours a month of B2ats v2** in the first 12 months, for new customers. That is a whole month. Whether it
  applies here shows only on the page where the server is created, and in the costs after a day or two.
- **1 GB is too little to build the app.** It is built on the owner's computer for the server's processor (amd64) and sent over.

## Tried before (2026-12-29)

Both images were built for amd64 and run on an emulated processor: register, pick, league, picture, backup and a clean stop all worked. Together they are
a download of about 98 MB.

## The name

**Chosen by the owner: a free automatic name from [sslip.io](https://sslip.io).** Any name that ends in an address followed by `.sslip.io` leads to that
address, so nothing has to be registered. With the address 20.1.2.3 the site would be `https://pick-and-roll.20-1-2-3.sslip.io`.

- **The certificate:** Let's Encrypt counts new certificates for everybody who uses sslip.io together. The service says its limit was raised from 50
  to 250,000 a week, so a refusal is unlikely but possible. Then the same name ending in `.nip.io` is tried, from the same service.
- **The name depends on the address.** If the address is deleted, the name is lost, so the address is fixed and is kept with the server.
- **It depends on a free service.** If that is down, new visitors don't find the site.
- **Another name later** is one line in `.env` (`SITE_ADDRESS`) and a restart. Links that were shared stop working and everybody logs in again;
  accounts and picks stay.

## What will be created

1. One Ubuntu 24.04 LTS server, B2ats v2, x64, standard SSD, with login by SSH key and no password.
2. One fixed IPv4 address, and **no IPv6**: see `compose.online.yaml`.
3. Open ports: 80 and 443 for everybody, 22 only for the owner's address.
4. A spending alert, so that a surprise is noticed.

## Before it goes online

Done in step 4.14: one address can have 100 requests open, so one person can't keep everybody else out. Ten or more addresses together still can; that is accepted.

## Then

1. Install Docker, add 1 GB of swap, and turn on automatic security updates.
2. Send the two images, `compose.yaml`, `compose.online.yaml` and an `.env` with `SITE_ADDRESS` (the name with the real address in it), and start.
3. Check on the real server: the certificate; that two visitors get two addresses, because the limits on guessing depend on it; many visitors at once; a restart
   of the whole server; a real phone.
4. Make a backup there, copy it to the owner's computer with `scripts/copy-backup.sh`, and restore it on another computer.

## Moving the owner's account

The owner's account, picks and league move to the server, so the points so far are kept. Friends start with none, because a league counts all earlier picks.
Do it once, before anybody else registers: a restore replaces everything on the server.

1. Choose a time with no game about to start. Stop the app on the owner's computer, and from then on pick only on the server.
2. Make a last backup in `backend/`: `uv run python -m app.backup`.
3. On the server: `docker compose stop backend`, restore the file through standard input (`backend/README.md`, "Backups"), `docker compose start backend`.
4. Log in with the same email and password, and compare the points and the number of picks. Only then share the link.

Rehearsed on 2026-12-29 with a backup of the real data and an empty copy of the app in Docker: account, picks, league, membership and picture were the same
afterwards, and so were the points. The old database stays on the owner's computer.

## The day it went online (2026-12-31)

| We learned | Change |
|---|---|
| Israel Central offers this student account none of the small sizes, as with the owner's other project | The server is in Austria East, for about the same price |
| Some networks block port 22 completely, and the rule for it follows the owner's address | On another network, first set the rule's source to "My IP address" again. The site itself opens from everywhere |

Checked on the real server: the certificate came within ten seconds; HTTP leads to HTTPS; the backend's own port is closed; after ten wrong
passwords one address has to wait, also when it claims to be another one, while a second address can still try; after a restart of the
whole server the site was back in 27 seconds. All 400 requests from the server itself, 100 at once, were answered. Of 700 from the owner's network
12 never got a connection; the server had dropped none, so that network is the likely cause.

The owner's account moved the same evening. Accounts, picks, league, picture and forecasts were the same on both sides, and the
first backup of the server is on the owner's computer.

**Not checked yet:** a real phone.

## A new version

On the owner's computer, build for the server's processor and send the images:

```bash
docker build --platform linux/amd64 -t pick-and-roll-backend:latest backend
docker build --platform linux/amd64 -t pick-and-roll-web:latest frontend
docker save pick-and-roll-backend:latest pick-and-roll-web:latest | gzip | ssh azureuser@SERVER 'docker load'
ssh azureuser@SERVER 'cd pick-and-roll && docker compose up -d --no-build'
```

Make a backup first (`scripts/copy-backup.sh`), and send `compose.yaml` and `compose.online.yaml` again if they changed.
