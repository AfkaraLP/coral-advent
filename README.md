# coral-advent

Claims the daily BedWars advent calendar box on CoralMC (`mc.coralmc.it`) for several accounts, Microsoft (premium) or offline (cracked).

Each run, per account: log in, `/register` or `/login` for offline accounts, open the "Choose game mode" compass and pick BedWars, run `/avvento`, click today's box, quit. It takes about 20 seconds. The bot never walks or clicks NPCs.

The server only hands out the box if that account **played one BedWars game that day**. The bot doesn't play for you: on days you played, a later run claims it, and otherwise it records `needs_game`.

## Setup

Needs Node 20+.

```sh
npm install
cp .env.example .env   # optional: Discord webhook, port, web password
npm run web            # web UI on http://127.0.0.1:8787
npm run claim          # claim for every enabled account that is due (see Retries)
node cli.js <name>     # claim for specific accounts now, ignoring the retry plan
```

In the web UI:

- **Log in with Microsoft** shows a code to enter at microsoft.com/link. Tokens are cached in `data/auth/<id>/`.
- **Add offline account** takes a username and the password used for `/login`. A new name is registered automatically on its first run.
- Claim now, enable or disable an account, and see the last result and the log of each account.

Data lives in `data/` (git-ignored, mode 700). `accounts.json` holds offline passwords in plain text, so keep the directory private.

## v4Guard

CoralMC runs v4Guard. A new account name (or IP) gets kicked once with a `v4g.to/…` browser check. When that happens the run records the status `verify` with the link, the web UI shows it under the account, and the Discord webhook (if set) posts it. A human opens the link and completes the check, then the next run gets in. Don't automate the check.

## Retries and being online yourself

CoralMC kicks the **older** session on a duplicate login. If the bot logs in while you play on that account, you get kicked ("You logged in from another location."), and the bot can't see beforehand that you're online: the server-list ping hides player names. What the bot does about it:

- It logs in to an account at most until that day's box is claimed, then leaves it alone until the next day.
- If you rejoin and the bot gets the "another location" kick, the account is marked `online` and retried later.
- "Too many accounts are already connected from your IP!" (CoralMC's per-IP limit) is marked `busy` and retried.

Retry plan per account, reset every day (Europe/Rome):

| Result | Next try |
| --- | --- |
| `claimed`, `already` | tomorrow |
| `online`, `busy`, network errors, timeouts | backoff 5, 10, 20, 40, then every 60 min |
| `needs_game` | every 3 h, plus a last try at 23:15 |
| `verify`, wrong password, other config errors | not automatically; fix it, then press Claim in the UI |

`node cli.js` only connects accounts that are due, so run it often (every 5 minutes is fine; a tick with nothing due exits in well under a second). A lock file (`data/run.lock`) keeps the timer and the web UI from running at the same time.

## Scheduling

systemd user units are in `systemd/` (paths assume the repo is at `~/projects/coral-advent`, and nodejs comes from `nix shell nixpkgs#nodejs_22`; change `ExecStart` if Node is installed normally):

```sh
cp systemd/coral-advent-* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now coral-advent-claim.timer coral-advent-web.service
```

Or cron (server clock in Rome time assumed):

```cron
*/5 10-23 1-25 12 *  cd ~/projects/coral-advent && node cli.js
```

## Environment

| Variable | Default | |
| --- | --- | --- |
| `DISCORD_WEBHOOK_URL` | unset | Posts v4Guard links, claims and errors |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Web UI bind address |
| `WEB_PASSWORD` | unset | Basic auth for the web UI (any username) |
| `CORAL_HOST` | `mc.coralmc.it` | |
| `CORAL_VERSION` | `1.20.4` | Protocol version the bot speaks (the server accepts 1.7–26.x) |
| `CORAL_CMD` | `/avvento` | Calendar command (only works in the BedWars lobby) |
| `CORAL_DATA` | `./data` | |

## Result statuses

`claimed`, `already`, `needs_game` (no game played today), `online` (someone is playing on the account), `busy` (IP connection limit), `verify` (v4Guard check, see link), `error`.
