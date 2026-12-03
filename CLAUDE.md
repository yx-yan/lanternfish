# CLAUDE.md

Lanternfish (project 007): macOS menu bar app showing Claude, Codex and Gemini (Antigravity) subscription usage, plus Anthropic/OpenAI/DeepSeek API spend. Python 3.12 + rumps; no other runtime dependencies.

## Commands
```bash
.venv/bin/pytest -q              # tests (fixtures in tests/fixtures, no network)
.venv/bin/lanternfish            # print usage once (--json for the snapshot shape)
.venv/bin/python -m lanternfish  # run the menu bar app
./macos/build.sh                 # (re)install /Applications/Lanternfish.app; needed only when macos/ changes
```

## Layout
- `src/lanternfish/providers/` — one module per source, each with `parse(data) -> Usage` (pure, tested on fixtures) and `fetch()`; failures raise `ProviderError`, a missing credential raises `NotConfigured` (provider hidden). Register new ones in `providers/__init__.py` `PROVIDERS`; `short=None` keeps a provider out of the menu bar title.
- `providers/__init__.py` `fetch_all()` isolates failures: one broken provider becomes a `Usage` with `.error`, never an exception.
- `keychain.py` — API keys in the login Keychain, service `lanternfish`, one account per provider (`Provider.key_account`).
- `retry.py` — when to fetch before the regular refresh: network errors back off 5/10/20/40 s, an expired Claude or Antigravity token is re-read locally every 15 s (no request until it is renewed), HTTP 429 (`RateLimited`) never retries faster than the regular refresh except at a shorter `Retry-After`. While rate limited, `keep_last_good` (providers/__init__.py) shows that provider's last good numbers with a `data from HH:MM` note; other errors still show nothing.
- `alerts.py` — one notification per window at 20/10/5/0% left, plus one on reset if it had run low (a reset time over an hour later means a new window; endpoints jitter it), remembered across restarts in `alerts.json`; `login.py` — Start at Login via a LaunchAgent that runs `open -a`.
- `assets/logo.svg` is the source of the app icon: `swift macos/make_icon.swift assets/logo.svg macos/AppIcon.icns`, then `./macos/build.sh`.
- `macos/` — C launcher that embeds the venv's Python (same approach as Archerfish), Info.plist, build.sh.
- `snapshot.py` — usage as versioned JSON (`version: 1`); the app rewrites `usage.json` atomically after each fetch (after `keep_last_good`), `lanternfish --json` prints the same shape. The VS Code extension in `vscode/` (TypeScript, public on its own) prefers this file while it is under 10 minutes old and then sends no requests. Otherwise it fetches itself through official channels only: Codex via `codex app-server` JSON-RPC `account/rateLimits/read` (binary from setting, PATH, the OpenAI extension's `bin/`, or ChatGPT.app); Claude via the `rate_limits` Claude Code passes to its status line, saved by `vscode/resources/lanternfish-statusline.js` (verified 2026-12-03: terminal `claude` runs it, the Claude Code VS Code panel does not), which `Connect Claude Code` installs into `~/.claude/settings.json` wrapping the user's old statusLine (base64 in `--wrap`, restored by Disconnect). Reading Claude Code's OAuth token is opt-in (`lanternfish.claude.useOAuthToken`, default off: Anthropic's terms reserve subscription tokens for its own apps). Fetches go through a cache in globalStorage shared by all windows. `render.ts`/`providers.ts`/`statusLineSetup.ts` are pure and tested with `npm test`; `sources.ts` is I/O; `extension.ts` the glue.
- `format.py` — all user-visible text (percentages are shown as what is left); `views.py` — custom NSView menu rows drawn as one card per provider (each row draws its slice of the card; header with a Simple Icons logo from `icons/` tinted by `BRANDS`, compact window rows whose bars use the brand color until 20% left, then orange/red; a `Window.group` gets a subtitle and dimmed bars); `panel.py` — floating non-activating panel with the same rows, toggled by ⌃⌥L via `hotkey.py` (Carbon `RegisterEventHotKey` through ctypes, no Accessibility permission); `app.py` — rumps UI only (fetches on a worker thread, applies results on the main thread).

## Rules
- Subscription endpoints are unofficial; verify the response shape with curl before changing a parser, and refresh the fixture.
- Fixtures must not contain emails, user ids or account ids (the repo is public). Never commit tokens.
- Gemini reads Antigravity CLI's token (Keychain service `gemini`, account `antigravity`, `go-keyring-base64:` JSON); requests must send `User-Agent: antigravity` or the server answers as if there were no plan. The token lasts an hour and only `agy` renews it. The Gemini 5h/weekly limits come only from agy's local language server (`RetrieveUserQuotaSummary` on the port and CSRF token in `~/.gemini/antigravity/daemon/hub_*.json`); the cloud `retrieveUserQuotaSummary` omits the Gemini group. Fallback: the Gemini pool from `fetchAvailableModels`. If the cloud call fails (token expired while agy idles, no Keychain entry, network) but the local server answers, its limits alone are shown. Anthropic's 429 comes with `Retry-After: 0` while still limiting, so 0 is ignored. Antigravity's Claude/GPT group is shown after the Gemini group with `Window.group = "Claude & GPT"` (a subtitle in the card, the group name in CLI text and alerts) so it is not read as the Claude/Codex subscriptions.
- Keep the UI English and minimal; no unrequested features.
- rumps keys menu items by title: always assign items with explicit keys (`self.menu[key] = ...`).
