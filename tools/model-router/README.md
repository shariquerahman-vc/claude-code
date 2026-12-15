# model-router

Use third-party models from Claude Code's `/model` menu while your Claude
models keep your Claude subscription login.

```
claude ── ANTHROPIC_BASE_URL=http://127.0.0.1:8790 ──► model-router
                                                        │
   a Claude model, or anything not in the config ───────┼─► api.anthropic.com
   (sent unchanged: your login and its beta headers)    │
                                                        │
   a model id listed in the config ─────────────────────┴─► that provider
   (only content-type, accept and anthropic-version go
    on, plus the provider's own key; the model id is
    swapped for the provider's)
```

> **Unsupported territory.** Anthropic's docs say it "doesn't support routing
> Claude Code to non-Claude models through any gateway". Claude Code's prompts,
> tool use and compaction are tuned for Claude, so a third-party model may
> behave worse, and server-side tools (web search and the like) and Claude-only
> betas do not work on it.

## What it guarantees

- **Your subscription token never goes to a provider.** Provider requests are
  built from an allow-list of three headers plus the provider's key, so a header
  Claude Code adds later is dropped by default. A provider's redirect is
  answered with an error instead of being passed back for Claude Code to
  follow, and only safe response headers come back (no cookies). Tests and a
  live run check that no header carries the token.
- **Claude traffic is unchanged.** It goes to Anthropic with every header
  Claude Code sent, minus hop-by-hop headers. That includes `Authorization` and
  the OAuth `anthropic-beta`, which the docs require a gateway to pass on.
- **Only your launcher's Claude Code can spend your provider keys.** The
  launcher keeps a random per-user secret in
  `~/.local/state/claude-model-router/token`, readable only by you. Claude Code
  sends it on every request (via `ANTHROPIC_CUSTOM_HEADERS`). The router
  refuses a third-party model without it, and strips it before forwarding
  anything.
- **No squatter gets your login.** Before starting `claude`, the launcher
  checks that whatever answers on the port can prove it holds the secret (an
  HMAC over a fresh nonce). If it can't, `claude` is not started.
- **Browsers and other hosts are refused.** It listens on `127.0.0.1` only. A
  request carrying a browser `Origin` or `Sec-Fetch-Site` is refused, so a web
  page can't use it, and so is a `Host` other than this machine (DNS
  rebinding). A malformed request target is a 400 and never crashes it.
- **Logs show method, path, route, status and timing only.** No header values
  and no bodies. The log and token files are `600` and their folder is `700`.

It speaks the Anthropic Messages format to providers, so it works with
providers that offer an Anthropic-compatible endpoint. A provider that only has
an OpenAI-style API needs a translation step this router does not have.

## Set up

Requires Node 23.6 or later (it runs its TypeScript directly) and `curl`.

### Quick: one command

    node tools/model-router/src/cli.ts setup glm

That one command:

1. adds the provider's model to `~/.config/claude-model-router/config.json`
   (file `600`, folder `700`), keeping any models already there;
2. asks for the API key and stores it in the macOS Keychain (service
   `claude-model-router`, account = the key's variable name). `security`
   prompts for it, so the key is never a command-line argument and never in
   your shell profile. A key already exported in your environment is used
   instead, and one already stored is kept (`--new-key` replaces it);
3. adds the model to `/model` by merging a `modelPicker` row into
   `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`), keeping
   every other setting and backing the old file up to
   `settings.json.model-router.bak`;
4. links `claude-models` and `model-router` into `~/.local/bin`, never
   replacing a file already there (`--no-link` skips this);
5. stops a running router, so the next `claude-models` loads the new config.

Then run `claude-models` and pick the model in `/model`. Run setup again for
another provider; each one is added beside the others.

| Preset | Provider | Base URL | Suggested model | Key variable |
| --- | --- | --- | --- | --- |
| `glm` | Z.ai | `https://api.z.ai/api/anthropic` | `glm-5.4` | `ZAI_API_KEY` |
| `deepseek` | DeepSeek | `https://api.deepseek.com/anthropic` | `deepseek-v4-pro` | `DEEPSEEK_API_KEY` |
| `kimi` | Moonshot | `https://api.moonshot.ai/anthropic` | `kimi-k3` | `MOONSHOT_API_KEY` |
| `minimax` | MiniMax | `https://api.minimax.io/anthropic` | `MiniMax-M3` | `MINIMAX_API_KEY` |

Every preset uses bearer auth, as the providers' Claude Code guides do. Model
names change often: if the suggested one is refused, check the provider's docs
and rerun with `--model <name>`. Any other Anthropic-compatible provider:

    model-router setup custom --base-url https://… --key-env MY_KEY --model my-model [--auth x-api-key]

Keys are read from the environment first, then the Keychain. Off macOS, or
with `MODEL_ROUTER_NO_KEYCHAIN=1`, export them in your shell profile instead.

### By hand

1. **Config.** Copy `examples/config.example.json` to
   `~/.config/claude-model-router/config.json`, or point `MODEL_ROUTER_CONFIG`
   at it. Fill in one entry per model from your provider's docs.

   | Field | Meaning |
   | --- | --- |
   | `id` | What Claude Code sends and `/model` lists. Must not start with `claude`. |
   | `label`, `description` | How the row reads in `/model` (optional). |
   | `baseUrl` | The provider's Anthropic-compatible base; `/v1/messages` is added. Must be `https` (plain `http` only to `127.0.0.1` or `localhost`). |
   | `upstreamModel` | The provider's name for the model (default: `id`). |
   | `apiKeyEnv` | Environment variable (or Keychain account) holding the provider's key. Keys never go in the file. Names starting with `ANTHROPIC_`, `CLAUDE_` or `MODEL_ROUTER_` are refused. |
   | `auth` | `x-api-key` (default) or `bearer`. Use what the provider asks for. |
   | `port` (top level) | Where the router listens (default 8790). |

2. **Keys.** Export each `apiKeyEnv` in your shell profile, for example
   `export GLM_API_KEY=...`, or store it in the Keychain with
   `security add-generic-password -U -s claude-model-router -a GLM_API_KEY -w`.
   Then check them:

       node tools/model-router/src/cli.ts check

3. **Menu.** Print the picker block and merge it into `~/.claude/settings.json`:

       node tools/model-router/src/cli.ts picker

   Claude Code reads `modelPicker` from user and managed settings (and
   `--settings`), never from a project's. The rows are added after the
   built-in models.

4. **Launch** with the launcher instead of `claude`. It starts the router
   (logging to `~/.local/state/claude-model-router/router.log`) if it isn't
   running, and passes every argument on to `claude`:

       tools/model-router/bin/claude-models
       tools/model-router/bin/claude-models -p "..." --model glm-4.6

   Consider an alias: `alias claude-models=~/…/tools/model-router/bin/claude-models`.

## Good to know

- **Picked the model in plain `claude`?** Without the router, a third-party id
  goes to Anthropic and fails with "There's an issue with the selected model".
  Nothing is sent to the provider. In `/model`, `s` uses a model for this
  session only; Enter makes it your default for new sessions too.
- **"Claude Code doesn't recognize the model … assumes a context window".**
  This warning is expected. Claude Code's own log suggests mapping the model
  "with `behavesAs` on a modelPicker row"; see the `modelPicker` entry in the
  settings reference.
- **Changed a key or the config?** The router reads both at start. Quit your
  other `claude-models` sessions first, then run `model-router stop` (setup
  does this for you) and the launcher starts a fresh one. `stop` signals the
  router only after it proves it holds your secret. The launcher checks the port once, before it starts `claude`; while the
  router is down, a session still open keeps retrying that port, and another
  user on this machine could bind it and receive your login.
- **Who can use it.** A process running as you can read the token file and so
  use the router, just as it could read the keys in your environment anyway.
  Other users and web pages can't.
- **Running it by hand.** `serve` needs `MODEL_ROUTER_TOKEN`; the launcher
  sets it from the token file.
- **Your organization.** An admin's `availableModels` may hide or block custom
  ids. Check with them before routing a Team or Enterprise login through a
  local proxy.

## Commands

    node src/cli.ts setup <provider>  # add a provider: config, Keychain key, /model, launcher
    node src/cli.ts stop     # stop the router so the next launch reloads keys and config
    node src/cli.ts serve    # run the router (the launcher does this)
    node src/cli.ts picker   # print the modelPicker block
    node src/cli.ts check    # validate the config; say where each key comes from
    node src/cli.ts port     # print the port

## Development

    npm install        # dev-only: typescript, @types/node
    npm test           # node:test, unit and integration (fake upstreams)
    npm run typecheck
