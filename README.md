# coral-advent

Claims the daily BedWars advent calendar box on CoralMC (`mc.coralmc.it`) for several accounts, Microsoft (premium) or offline (cracked).

Each run, per account: log in, `/register` or `/login` for offline accounts, open the "Choose game mode" compass and pick BedWars, run `/avvento`, click today's box, quit. It takes about 20 seconds. The bot never walks or clicks NPCs.

The server only hands out the box if that account **played one BedWars game that day**. By default the bot doesn't play for you: on days you played, a later run claims it, and otherwise it records `needs_game`.

With `CORAL_PLAY` set (for example `/play solo`), a run that gets `needs_game` joins a game with that command, waits for it to start, leaves with `/leave` and records `played`. The game only counts once it is over, so the run then polls CoralMC's public match history (`/api/v1/stats/bedwars/<name>/matches`) every 20 seconds and claims the box as soon as that game shows up as finished. If the match history cannot be read (Cloudflare block, outage), it tries the claim 10 minutes after leaving and then every 10 minutes. This happens at most once a day per account. `CORAL_DISGUISE` (for example `/disg`, needs a rank that has it) is sent in the BedWars lobby before anything else, and with it set the bot only joins a game once the disguise is confirmed. Commands are sent at least 4 seconds apart.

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

## Retries

CoralMC kicks the **older** session on a duplicate login, so if the bot logs in while you play on that account, you get kicked ("You logged in from another location."). Once a day's box is claimed the bot leaves the account alone until the next day.

Retry plan per account, reset every day (Europe/Rome):

| Result | Next try |
| --- | --- |
| `claimed`, `already` | tomorrow |
| failed mid-run: kicked, timeout, network error | backoff 5, 10, 20, 40, then every 60 min |
| `needs_game` | every 3 h, plus a last try at 23:15 |
| `played` | when the match history shows the game as finished (checked each tick for an hour if the run itself timed out waiting) |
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
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | unset | Same messages through a Telegram bot, plus one "play a game" reminder a day |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Web UI bind address |
| `WEB_PASSWORD` | unset | Basic auth for the web UI (any username) |
| `CORAL_HOST` | `mc.coralmc.it` | |
| `CORAL_VERSION` | `1.20.4` | Protocol version the bot speaks (the server accepts 1.7–26.x) |
| `CORAL_CMD` | `/avvento` | Calendar command (only works in the BedWars lobby) |
| `CORAL_DISGUISE` | unset | Command sent first in the BedWars lobby, e.g. `/disg` |
| `CORAL_PLAY` | unset | Command that joins a game when the box needs one, e.g. `/play solo` |
| `CORAL_LEAVE` | `/leave` | Command that leaves the game once it started |
| `CORAL_API` | `https://www.coralmc.it/api/v1` | Stats API used to see when that game is over |
| `CORAL_DATA` | `./data` | |

## Result statuses

`claimed`, `already`, `needs_game` (no game played today), `played` (joined a game and left, claim follows), `verify` (v4Guard check, see link), `error`.
