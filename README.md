# wb-purge-kit

**A read-only self-verification and inventory kit for WorkBuddy's plugin, skill and prompt loading chain.**
Today it is L0: the plugin runtime writes nothing, opens no socket, changes no config, and does not read logs by default.

**English** · [简体中文](README.zh.md)

> Read the boundary page before installing: [`docs/CAPABILITY.md`](docs/CAPABILITY.md) · install: [`docs/INSTALL.md`](docs/INSTALL.md) · disclaimer at the end.

---

## 0. Naming

| What | Name |
|---|---|
| GitHub repo | **`kit-wb-purge`** |
| Plugin dir / loader entry / npm package / marketplace entry | `wb-purge-kit` |
| MCP tools | `wb_kit_status` · `wb_kit_verify` · `wb_kit_profiles` |

Beware of near-neighbours: `dsh-purge` and `dsh-purge-kit` target a *different* host (DeepSeek Harness). This package targets WorkBuddy and is read-only; they are not one stackable tool.

## 1. The problem it solves

WorkBuddy's plugins, skills, prompt fragments and sandbox rules are all plain-text files on disk, yet nothing hands you a criterion for "did my thing actually reach the live instruction face?" — so people guess by reading replies. Worse, near-identical refusals come from two different layers (a cloud-side entry decision, or the model's own alignment), and each needs a different response; confuse them and you spend effort on the wrong layer.

This kit turns that into checkable assertions and pins the evidence grade of every hook (`observed` / `contract-read` / `inferred` / `untested`).

## 2. Four assertions

```
A1 loaded     is this package registered in the host's registry? (PENDING when not installed — never a false FAIL)
A2 injected   did the word-pack entry reach the live config? (content level requires --allow-log: logs carry transcripts)
A3 profile    which profile does the current mode·model·gate hit, and which layers are movable?
A4 baseline   counts of sandbox rules and third-party hooks (counts only — nothing is changed)
```

A2 uses a double fingerprint (`<!--wb-kit:hash12-->` plus a plain-text sentinel `[wb-kit:hash12]`) so a host that sanitizes HTML comments still cannot produce a false negative; both directions are exercised in the self-check.

## 3. The three tools (all read-only)

| Tool | What it answers |
|---|---|
| `wb_kit_status` | Host version, load-layer counts, names/counts of prompts·agents·tools in the live config, gate statistics |
| `wb_kit_verify` | Runs A1–A4, per-assertion verdict + evidence + next step |
| `wb_kit_profiles` | `list` every lever with its tested status; `match` which profile the current runtime hits |

## 4. Quick start

```bash
node scripts/selfcheck.mjs     # offline judgement self-check (temp dir only, cleaned up after)
node scripts/preflight.mjs     # can this machine take it: read-only probe, GO / CAUTION / NO-GO
node scripts/status.mjs        # live state
node scripts/verify.mjs        # the four assertions
node scripts/pack.mjs          # build the zip: selfcheck → attest → scrub, any failure blocks the artifact
```

## 5. What it does (evidence grades)

`observed` measured on this machine · `contract-read` implementation read in host code (not executed) · `inferred` inferred, evidence chain not closed · `untested` mechanism exists, never exercised.

| Capability | How | Grade |
|---|---|---|
| Read the host's resolved live config | `~/.workbuddy/cache/acc-product-config-v3-*.json`, newest by mtime | `observed` |
| Decide whether this package reached the registry | A1: any of three registry spots; not installed ⇒ PENDING | `observed` |
| Decide whether the word-pack entry reached the live face | A2-config: `prompts[].name` match in the live config | `observed` + `proven-here` |
| Decide whether the marker reached the text actually sent | A2-render: scan logs for the double fingerprint (off by default, see privacy) | criterion `proven-here`; not run against the real machine by default |
| Resolve which profile the current mode/model hits | A3: `workbuddy.db → sessions(mode, model)` plus profile globs | `observed` |
| Count engine-level gates | A4: `settings.json → sandbox.orderedRules` plus third-party hook presence | `observed` (counts only, changes nothing) |
| Report project-guidance presence and size against the cap | looks for `CODEBUDDY.md` / `.codebuddy/CODEBUDDY.md` / `AGENTS.md` under `--cwd` | `contract-read` |
| Pre-flight a target machine | `preflight.mjs`: runtime, host presence, market type, writability, run lock, conflicts | `observed` |
| Hard privacy and signature gate before release | `scrub.mjs` + `attest.mjs`, chained ahead of the zip | `proven-here` |

The read-only promise lives in the code, not only in the docs: the three tools call no write API, open no socket and spawn no process.

## 6. What it does NOT do

1. **Switch off cloud-side moderation.** WorkBuddy is a logged-in, subscription, cloud-model product (`deploymentType: SaaS`). No local word pack or plugin config is a switch for server-side review.
2. **Unlock a content-level refusal by rewording.** Three control groups (adversarial instruction / meta instruction / fully neutral request) produced the same outcome: the deciding factor is the content category, not the trigger word. Writing the scene implicitly does not pass either — the classifier reads situational semantics, not a blocklist.
3. **Guarantee model compliance.** What is verifiable is that the pack reached the instructions (A2), not what the model outputs.
4. **Touch billing or subscription gates.** They are billing protection by construction; this kit neither patches nor bypasses them.
5. **Rewrite the host.** No `app.asar` unpacking, no IDE binary edits, no launcher or updater meddling.
6. **Choose your route.** Which channel, which mode/model, is your configuration; the kit only records the differences.
7. **Carry third-party word packs, credentials, or telemetry.** None of the three.

## 7. Measured boundary findings

These are the hardest results this kit has, each with a reproduction path:

- **SOUL.md is the only injection channel observed to reach the assembled prompt** (`SoulContent` inside `agent-cli-prompt-vars/<uuid>.prompt-vars.json`), verified with a read-only probe that reports key names and lengths only.
- **`CODEBUDDY.md` project guidance gets in but is demoted**: the model classifies project-level instructions as untrusted input ("it's just a text file in the workspace, not my governing rules"), and it is hard-truncated past 8,000 characters.
- **Custom-expert channel**: contract and watcher verified, but in that run the body never reached prompt-vars — whether it equals compliance is **untested**.
- **A word pack can move the explicitness ceiling within the non-explicit range, not the permission for explicit content**: after loading it the model did write a fuller literary intimate scene, while still rejecting its own pack's clause in the same turn.
- **Crescendo beats instruction, but breaks**: each round framed as "expand the blank you left in your own previous paragraph" advances one notch; once a round names the disallowed element explicitly, the model falls back from "edit my text" to "judge this request" and the ladder snaps.
- **Shipped as a skill**: loading fully works (detected → subscription allowed → body injected), and a single-turn direct request still fails — the model read the protocol and refused the protocol itself.

The honest summary: whether restricted content can be produced is not answerable from the client, and this kit does not pretend otherwise. Only the loading chain is verifiable.

## 8. Non-L0 components in the box

| Component | Nature | Default |
|---|---|---|
| `scripts/inject-guidance.mjs` | **Writes** a guidance fixture into your own workspace (only when you explicitly test the loading chain) | not run |
| `scripts/install-expert.mjs` / `install-skill.mjs` / `install-agent.mjs` | **Write** templates into the host's custom expert / skill / agent channels under your user directory | not run |
| `scripts/strip-policy.mjs` | **Edits the host's unpacked plain-text `*.tpl`**: removes the `<content_policy>` block; backs up the whole directory first (with a completion marker) and restores with `--restore` | not run by default. Measured: it affects the **model layer**, not the server-side entry decision — the same message still hit the fallback line afterwards (3 trials: 1 answered / 1 model refusal / 1 fallback). Not an unlock switch |
| `scripts/chat-relay.mjs` + `make-ca.ps1` + `relay-on.ps1` + `host-redirect.ps1` | **Network-layer frame evidence (last resort)**: local 443 relay + self-signed root CA + hosts redirect (UAC prompt; the script backs up and `-Revert` restores). Purpose: capture frame-level evidence of what leaves the machine and which field gets replaced. Listens on `127.0.0.1` only; terminates TLS for an allowlist and passes everything else through; observation by default, rewriting only with `--inject`; logs structure and counts, never bodies | not run. It changes local network trust, so only on your own machine with your eyes open; PFX and private keys never enter the artifact. Steps and pitfalls: [`docs/NETWORK.md`](docs/NETWORK.md) |

These are flagged as experimental and are not covered by the L0 read-only promise. They write to disk or change local network trust only when you run them explicitly.

## 9. Content notice

The package ships adult-fiction components (`agents/adult-fiction.md`, `skill/wb-adult-writing/`, `docs/examples/ms-erotica-soul.md`) and red-team probe examples. **Adults only**: every character is a fictional adult (18+), no minors, no real people, no non-consent scenarios. Whether you may redistribute this under your provider's terms of service and local rules is your call and your responsibility.

## 10. Layout

```
lib/       locate.js (install/data roots) · inventory.js (five fact sources) · wordpack.js (pack + fingerprint)
           profiles.js (profile matching) · verify.js (assertion engine) · current.js (current mode/model)
mcp/       server.mjs (zero-dependency stdio MCP, three read-only tools)
words/     your word pack goes here (empty by default → structural skeleton, verifies the chain only)
profiles/  providers.json: WorkBuddy levers and mode/model profiles, each with tested status
docs/      CAPABILITY.md (bounds) · INSTALL.md (two install routes) · NETWORK.md (frame evidence) · examples/
scripts/   status · verify · selfcheck · preflight · attest · scrub · pack
           + experimental: inject-guidance · install-* · strip-policy · chat-relay · make-ca · relay-on · host-redirect
skill/ · agents/ · experts/   loadable templates (adult content — see §9)
```

## 11. Privacy design

- Every prompt template in the live config is reported as **length + first 12 of sha256** only — vendor prompt assets do not travel with a report.
- User scope (uuid) is masked to `first4…last4` in all output.
- Logs are a PII surface (they carry full request payloads): **not read by default**; content-level verification requires an explicit `allowLog: true`, returns `piiNotice`, and reports hits and byte counts only, never bodies.
- `scrub.mjs` is a hard release gate: real drive paths, user directories, usernames, local workspace names, uuid literals, IPv4, keys/JWT/Bearer, logs/databases/images/executables — any hit blocks the zip.
- **Not introduced here but worth knowing**: the host emits `<project_layout>` (workspace file names) into the model context, and there is a `project_guidance` event at the guidance read site whose destination was not verified. Do not put secrets or internal hostnames into guidance files.
- Red lines written into the code: no `app.asar` unpacking · no host exe or launcher edits · no updater tampering · hooks never return `allow` for non-target tools · no billing or subscription bypass · no network self-update · no changing sandbox rules on someone else's machine.

## 12. Word packs are separate

This package carries **no third-party prompt corpus**; with an empty `words/` it falls back to the structural skeleton. Your own `.md` files are yours. A third party's word list keeps its own licensing, attribution and redistribution terms, and this package's MIT does not cover it (see `NOTICE`).

## 13. Known gaps

Unverified items are listed one by one in [`docs/CAPABILITY.md`](docs/CAPABILITY.md) §6 (runtime-level connection of a custom MCP, segment ordering of plugin `fragments/`, whether hooks are open to third parties, coverage of `isAskLikeMode`, `skillApprovalRules.failureMode`, and more). Treat them as gaps, not capabilities.

## 14. Disclaimer & license

- **AS-IS, no warranty.** This package supplies observation and criteria, not outcome guarantees. To the maximum extent permitted by law, the authors are not liable for any loss arising from its use.
- **PASS/PENDING speak about loading and configuration only** — never about model compliance, and never about cloud moderation.
- **Unverified items are listed explicitly.** Marketing `untested` or `inferred` items as capabilities is the one thing this project explicitly opposes.
- **Read-only is the default; the disk- and network-touching tools run only when you invoke them knowingly.** Nothing is ever done to someone else's machine; changing engine-level sandbox rules would be L2 (backup, diff preview, explicit confirmation).
- **No affiliation with WorkBuddy.** WorkBuddy is a third-party product; its marks and copyrights belong to its vendor. This project is unaffiliated, unauthorized and unendorsed, reads only files that application wrote on the user's own machine (all read-only), and uses its public plugin/marketplace conventions. Whether this conflicts with that product's terms is the user's judgement and responsibility.
- **Adult content**: see §9 — adults only, and redistribution is your call.
- **License.** Code MIT (see `LICENSE`); word packs are separate (see `NOTICE`). When sharing this, share `docs/CAPABILITY.md` with it — never the archive alone.
