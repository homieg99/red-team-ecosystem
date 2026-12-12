# 🔴 Red Team Ecosystem

A gamified desktop console of **seven AI security agents**, each wrapping a real
offensive-security tool. Companion to the Blue Team Ecosystem — identical
architecture and behaviour, red-themed. **For authorized security testing and
research only.**

Talk to any agent in plain English. Its **AI operator** plans the actual
command(s), starts scans small, streams the output live, explains the results,
and asks a clarifying question when it needs one. A **Master Operator** greets
you ("Hello, Pilot"), explains everything, and routes you to the right agent.

Every agent (and the Master Operator) has a right-side panel with a **summary**
on top and a **"Talk to the AI"** chat below it for advisory questions —
concepts, flags, reading output — separate from the command operator. The
Master Operator's chat is **private**: no other agent can see it.

---

## The seven agents

| # | Agent | Real tool | Notes |
|---|-------|-----------|-------|
| 1 | 🎯 MITRE ATT&CK Heatmap | *(built-in)* | Educational TTP explorer — no external command runs; links to attack.mitre.org |
| 2 | 🌾 theHarvester | `theHarvester` | OSINT emails / subdomains / hosts (pip) |
| 3 | 🔑 Leaked Credential Scanner | *(built-in, HIBP)* | Native domain breach search — enter a HIBP key + domain (Pwned 2 subscription) |
| 4 | 🔓 John the Ripper | `john` | Password audit — **authorized / your own hashes only** |
| 5 | 🩸 BloodHound | `bloodhound-python` | AD attack-path mapping (heavy: Docker + Neo4j) |
| 6 | 🕸️ OWASP Nettacker | `nettacker` | Automated recon & vuln scanning (heavy: Docker) |
| 7 | 💣 Exploit-DB | `searchsploit` | Link hub to exploit-db.com **and** local `searchsploit` search when installed |

> ### ⚠️ Read this first — you install the tools, the app just runs them
>
> **This app does not install anything for you. The AI never downloads or installs
> tools.** It only runs security tools that are **already on your computer**.
>
> So for each agent to actually work, you need two things:
>
> 1. **Install the tool first.** Each agent uses a real tool — theHarvester, John
>    the Ripper, BloodHound, Nettacker, or searchsploit. If you haven't installed
>    that tool, the agent will say **"not detected"** and won't run. (See
>    [Installing the tools](#installing-the-tools-guidance-not-assumptions) below.)
>
> 2. **Tell the app where the tool is.** After installing, open **Settings ⚙️** and
>    set the **Tool folder** to the folder where you put the tool. This is the
>    folder path the app looks in to find it — on Windows especially, a tool often
>    won't be found until you point the app at its folder here. You can check what
>    the app found in the **Toolbox 🧰**.
>
> **Only one agent works right away with nothing to install or set up:** the
> **MITRE ATT&CK Heatmap**.
>
> The **Leaked Credential Scanner** also needs no tool installed, but **you have to
> get your own API key** for it: sign up at
> [haveibeenpwned.com/API/Key](https://haveibeenpwned.com/API/Key), buy a **"Pwned
> 2"** (or higher) subscription — this is a **paid** key, not free, and it's
> required for domain breach search — then **generate the key and paste it into
> Settings ⚙️** in the app. The key is yours; the app never creates or provides one
> for you.
>
> ### 🔑 And one more key — an AI API key (for the AI brain)
>
> The **Master Operator** and the per-agent **AI operators** (the part that
> understands your plain-English request and figures out the command to run) are
> powered by an AI model. To turn that on, paste **your own AI API key** into
> **Settings ⚙️**. The app supports **both OpenAI and Claude** — use whichever you
> have:
>
> - **OpenAI** — key starts with `sk-…`, get one at
>   [platform.openai.com/api-keys](https://platform.openai.com/api-keys)
> - **Claude (Anthropic)** — key starts with `sk-ant-…`, get one at
>   [console.anthropic.com](https://console.anthropic.com/settings/keys)
>
> Pick the provider in Settings (or leave it on **Auto-detect**, which figures it
> out from the key). This key is **separate from** the HIBP key above, it's
> **yours** (the app never provides one), and it's **pay-as-you-go** through your
> own OpenAI or Anthropic account.
>
> Without this key the app still opens and the tools can still run, but the AI
> chat and the smart "turn my sentence into a command" help won't work — you'd be
> driving the tools with the basic built-in helper instead of the full AI.
>
> If a tool isn't installed, the app stays in **Learn mode** — it shows you the
> exact command it *would* run, but runs nothing. Nothing breaks; you just won't
> get live results until the tool is installed and found.

---

## Platforms

Runs on **Windows, macOS, and Linux**. You can either grab a prebuilt installer
from the [Releases](../../releases) page or run it from source.

| OS | Installer (from Releases) | Build it yourself |
|----|---------------------------|-------------------|
| **Windows** | `.exe` (NSIS) | `npm run dist` → `dist/*.exe` |
| **macOS** | `.dmg` | `npm run dist` → `dist/*.dmg` |
| **Linux** | `.AppImage` | `npm run dist` → `dist/*.AppImage` |

> electron-builder packages for the OS you run it on. To get all three, run
> `npm run dist` on each platform (or use CI). macOS/Windows installers are
> unsigned, so you may need to approve them on first launch (macOS:
> right-click → Open; Windows: "More info" → "Run anyway").

## Quick start (run from source)

Requires **Node 24** (works on 20+) on Windows, macOS, or Linux.

```bash
npm install
npm start
```

`npm start` bundles the renderer (`src/renderer.jsx` → `renderer/app.js`) and
launches Electron.

Other scripts:

```bash
npm run verify          # node --check + unit tests + renderer build (the pre-package gate)
npm test                # unit tests only
npm run build:renderer  # rebuild the React bundle
npm run dist            # package an installer for the current OS (electron-builder)
```

---

## How it works

- **Engine modes** (top bar): **Learn** (explain only, never execute) ·
  **Native** (run installed tools) · **Docker** (run via container images).
- **Execute-for-real** toggle — OFF by default. Commands only actually run when
  it's ON **and** the mode is Native/Docker **and** the scope guard clears the
  target. Otherwise you get a dry run showing the exact command.
- **Scope allowlist guard** — private/lab/loopback ranges (`10/8`, `192.168/16`,
  `172.16/12`, `127/8`, `169.254/16`, `::1`, `fe80::/10`, `*.local`, `*.lab`,
  `*.test`, `localhost`) are auto-allowed. Public targets are **blocked** unless
  you add them to the allowlist in Settings (supports `*.example.com`). URL
  targets have their host extracted before evaluation.
- **Scan timeout** — long by default (**20 min**, configurable). On timeout you
  get the **partial output** plus a clear `⏱ timed out` note — never a null exit.
- **Operator history** (center bar) — **+ New**, chat switcher chips, and a
  **THIS AGENT / ALL (MEMORY)** scope toggle. Everything persists to disk
  (`userData/red-team-state.json`).
- **Talk to the AI** (right panel) — each agent's right panel shows a summary on
  top and an advisory AI chat below. The **Master Operator** has its own chat
  too, kept private from every other agent.
- **AI operator (OpenAI or Claude)** — add your own OpenAI or Anthropic API key in
  Settings for the Master Operator, richer plans, summaries, and the right-side AI
  chats. The provider is auto-detected from the key (or set it explicitly).
  Without a key, the built-in deterministic planner (and a helpful chat fallback)
  is used.
- **Launch banner** — a red splash screen greets you before the window opens,
  and the same banner prints in your terminal on `npm start`.

---

## Architecture

```
main.js            Electron main + IPC (owns state, streams runs, splash window)
preload.js         contextBridge — minimal, explicit API surface
src/renderer.jsx   React UI  ──esbuild──▶  renderer/app.js
renderer/index.html  console shell + red theme
renderer/splash.html launch splash screen (shown before the main window)
scripts/banner.js  terminal banner printed on `npm start`
lib/
  scope.js         allowlist guard (private auto-allow, URL host extraction)
  store.js         history, sessions, settings, assistant chats, disk persistence
  tools.js         PATH-independent tool detection + registry
  engine.js        AI operator planner, modes, scope enforcement, timeout runner
  hibp.js          native HIBP domain breach scanner (agent #3)
test/              unit tests for every lib module (node --test)
docker/            headless verification image (tests + renderer build)
.github/           CI (check → test → build)
build/icon.png     red app / taskbar icon
```

Business logic lives in `lib/` and is fully unit-tested; `main.js` is thin glue.

---

## Windows notes (gotchas already solved)

- **PATH at launch is stale**, so detection never relies on it alone. Order:
  1. `where` / `which`
  2. known install dirs
  3. **Go bins** — `go env GOPATH` and `go env GOBIN` are queried **separately**
     (an empty `GOBIN` misaligns output if combined)
  4. **Python scripts dir** — `py -c "import sysconfig; print(sysconfig.get_path('scripts'))"`
  5. a configurable **Tool folder** in Settings
  The resolved path and method are shown in the **Toolbox** (🧰).
- **Script-style tools** (a cloned repo run via `py tool.py`, not an installed
  command) use a `type: py` runner with the script's folder as the working dir.
- **UTF-8 is forced on every child process** (`PYTHONIOENCODING=utf-8`,
  `PYTHONUTF8=1`) so Python tools don't crash printing Unicode banners on cp1252.
- **Agent IDs are stable internally** (id → display tag → real CLI name), so
  renaming a display name or swapping a tool never breaks detection or history.

### Installing the tools (guidance, not assumptions)

Package managers are often **not on PATH**, and `choco` needs an **admin** shell.
Install what you need, then confirm each shows up in the Toolbox:

```powershell
pip install theHarvester
pip install bloodhound          # BloodHound Python collector
pip install OWASP-Nettacker     # or run via Docker (recommended)
choco install johntheripper     # admin PowerShell required
# Exploit-DB / searchsploit (optional — the agent links out without it):
#   Linux:  sudo apt install exploitdb
#   Any OS: git clone https://gitlab.com/exploit-database/exploitdb  (point the Tool folder at it)
```

**BloodHound** and **Nettacker** are the heavy installs. BloodHound needs a
**Neo4j** database; Nettacker is cleanest via **Docker**. Expect those two to
lean on Docker (switch the engine to **Docker** mode), while the rest install
natively.

The **Leaked Credential Scanner** needs no install — it runs natively in-app.
First **get your own HIBP API key**: register at
[haveibeenpwned.com/API/Key](https://haveibeenpwned.com/API/Key), buy a **Pwned 2**
(or higher) subscription (a **paid** key — required for domain breach search), and
generate the key. Then put that **HIBP API key** in Settings, open the agent, and
enter a domain. You can override the key or
domain per scan. Results list compromised accounts by risk, breach names, and
recency, with CSV export. Only scan domains you are authorized to assess.

**Exploit-DB** works as a reference hub with **no install** — the right panel
links straight to exploit-db.com, its search, and the Google Hacking DB. Install
the `exploitdb` package if you also want local `searchsploit` queries from the
operator.

---

## ⚠️ Authorized use only

These are dual-use tools. Only point them at systems you **own** or have
**explicit written permission** to test. The scope allowlist and the
execute-for-real toggle exist to keep you on the right side of that line — they
are **not** a substitute for authorization. John the Ripper is for your own or
explicitly authorized hashes only.

MIT licensed. See `LICENSE`.
