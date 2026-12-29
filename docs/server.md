# The server: plan

Nothing here has been created yet (2026-12-29). Prices are from Azure's public price list on that day, for Linux in Israel Central, in US dollars, for a month of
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

## What will be created

1. One Ubuntu 24.04 LTS server, B2ats v2, x64, standard SSD, with login by SSH key and no password.
2. One fixed IPv4 address, and **no IPv6**: see `compose.online.yaml`.
3. Open ports: 80 and 443 for everybody, 22 only for the owner's address.
4. A name with an `A` record that leads to the address.
5. A spending alert, so that a surprise is noticed.

## Then

1. Install Docker, add 1 GB of swap, and turn on automatic security updates.
2. Send the two images, `compose.yaml`, `compose.online.yaml` and an `.env` with `SITE_ADDRESS`, and start.
3. Check on the real server: the certificate; that two visitors get two addresses, because the limits on guessing depend on it; many visitors at once; a restart
   of the whole server; a real phone.
4. Make a backup there, copy it to the owner's computer with `scripts/copy-backup.sh`, and restore it on another computer.
