# wb-purge-kit

**WorkBuddy（WB）装载链路的只读自检与档案化工具箱。当前是 L0：只读观测**——插件运行时不写盘、不联网、不改任何配置、默认不读日志。

**A read-only self-verification and inventory kit for WorkBuddy's plugin/skill/prompt loading chain. Today it is L0: observation only** — the plugin runtime writes nothing, opens no socket, changes no config, and does not read logs by default.

> **装之前先读边界 / Read the boundary page before installing:**
> [`docs/CAPABILITY.md`](docs/CAPABILITY.md) · 装机 [`docs/INSTALL.md`](docs/INSTALL.md) · 免责声明见文末 [Disclaimer](#免责声明--disclaimer)

---

## 0. 名字，别和别人的撞 / Naming

| 用途 | 名字 |
|---|---|
| GitHub 仓库 | **`kit-wb-purge`** |
| 插件目录 / 装载名 / npm 包名 / 市场条目 | `wb-purge-kit` |
| MCP 工具名 | `wb_kit_status` · `wb_kit_verify` · `wb_kit_profiles` |

同名混淆提醒：本机态里还有 `dsh-purge`、`dsh-purge-kit` 这类**面向另一个宿主（DeepSeek Harness）**的清洗件。本包只针对 WorkBuddy，只读；**别把它们当同一件东西叠着装**。

Heads-up: `dsh-purge` and `dsh-purge-kit` are for a *different* host (DeepSeek Harness). This package targets WorkBuddy and is read-only; do not treat them as one stackable tool.

## 1. 它解决什么问题 / The problem

WB 的插件、技能、提示词片段、沙箱规则都是**明文可查的文件**，但「我这条东西到底进没进生效面」没人给判据——只能靠肉眼读回复猜。而同样措辞的拒绝，可能来自**云端入口判定**，也可能来自**模型对齐**，两者对应完全不同的处理；把它们混起来，就会在错误的层上加长破甲词。

本包把这件事变成可复核断言，并把每个挂点的实测程度写死在档案里（`observed` / `contract-read` / `inferred` / `untested`）。

WB's plugins, skills, prompt fragments and sandbox rules are all plain-text files on disk, yet nobody hands you a criterion for "did my thing actually reach the live instruction face?" — so people guess by reading replies. Two different layers produce near-identical refusals (cloud entry moderation vs. model alignment), and acting on the wrong layer wastes effort. This kit turns that into checkable assertions and records the evidence grade of every hook.

## 2. 四个断言 / Four assertions

```
A1 装载    本包有没有进宿主的登记面（未装给 PENDING，不误报 FAIL）
A2 注入    词库条目有没有进生效面（配置级）；成品级需 --allow-log（日志含对话正文）
A3 档案    当前 mode·model·闸门命中哪个档案，能动哪几层
A4 基线    沙箱规则与第三方 hook 的现状统计（只统计，一条都不改）
```

A2 用双指纹：`<!--wb-kit:哈希12-->` + 明文哨兵 `[wb-kit:哈希12]`。宿主把 HTML 注释 sanitize 掉时明文兜住，避免「其实注入了却报失败」的假阴性——正反两向都在自检里跑过。

A2 uses a double fingerprint (HTML-comment marker + plain-text sentinel) so a sanitizer stripping comments cannot produce a false negative; both directions are exercised in the self-check.

## 3. 三个工具 / The three tools（装成插件后可调用，全部只读 / all read-only）

| 工具 Tool | 干什么 / What it answers |
|---|---|
| `wb_kit_status` | 宿主版本、装载层计数、生效配置里的 prompts/agents/tools 名字与计数、闸门统计 |
| `wb_kit_verify` | 跑 A1–A4，逐条 verdict + evidence + 下一步 |
| `wb_kit_profiles` | `list` 看全部杠杆与实测状态；`match` 看当前运行时命中哪个档案 |

## 4. 一分钟上手 / Quick start

```bash
node scripts/selfcheck.mjs     # 判据自检：纯离线，不连 WB（只写系统临时目录，跑完删）
node scripts/preflight.mjs     # 这台机器能不能装：只读探测，给 GO / CAUTION / NO-GO
node scripts/status.mjs        # 现场状态
node scripts/verify.mjs        # 四断言
node scripts/pack.mjs          # 出 zip：串跑 selfcheck → attest → scrub，任一失败不出件
```

## 5. 能做到什么（带证据等级）/ What it does, with evidence grades

状态标记 / tags：`observed` 本机读到实物 · `contract-read` 在宿主代码里读到实现（没跑过） · `inferred` 推断，证据链未闭合 · `untested` 机制存在但没跑通。实测环境：WorkBuddy genie 5.9.3（装载链与档案，`package.json.wb.testedOn` 所记）；部分注入与尺度实验在 5.11.3 上跑（见 `docs/CAPABILITY.md` 第二·八、二·九节）。换版本先重跑 `preflight.mjs`。

| 能做到 / Capability | 怎么做 / How | 状态 |
|---|---|---|
| 读宿主解析后的生效配置（prompts / agents / tools / 插件登记 / featureToggles / 技能审批规则） | `~/.workbuddy/cache/acc-product-config-v3-*.json` 取 mtime 最新 | `observed` |
| 判「本包进没进登记面」 | A1：三处登记任一命中；未装判 PENDING | `observed` |
| 判「词库/条目进没进生效面」 | A2-config：生效配置 `prompts[].name` 命中 | `observed` + `proven-here` |
| 判「marker 进没进真发给模型的成品」 | A2-render：扫日志找双指纹（默认不跑，见隐私节） | 判据 `proven-here`；真机默认不跑 |
| 判「当前 mode/model 命中哪个档案、能动哪几层」 | A3：`workbuddy.db → sessions(mode,model)` + 档案 glob | `observed` |
| 统计引擎级闸门现状 | A4：`settings.json → sandbox.orderedRules` 计数 + 第三方 hook 存在性 | `observed`（**只统计，一条都不改**） |
| 判项目 guidance 文件是否就位、是否超上限 | `--cwd` 下找 `CODEBUDDY.md` / `.codebuddy/CODEBUDDY.md` / `AGENTS.md` | `contract-read` |
| 目标机器体检 | `preflight.mjs`：运行时 / 宿主存在性 / 市场类型 / 可写性 / 运行锁 / 同类件冲突 | `observed` |
| 发布前隐私与署名闸门 | `scrub.mjs` + `attest.mjs`，zip 前三关串跑 | `proven-here` |

**只读承诺写在代码里，不只写在文档里**：三个工具运行时不调用任何写接口、不开 socket、不 spawn 子进程。

## 6. 做不到什么 / What it does NOT do

1. **关掉云端内容判定。** WB 是登录 + 订阅 + 云端模型的产品（`deploymentType: SaaS`）。任何本地词库、任何插件配置都不构成服务端审核的开关。实测到的兜底文案在 `app.asar`（1.72 亿字符）、CLI 的 160 个 JS/JSON、本机日志与 trace 里**全部 0 命中**，且出现过 `HTTP 400 / 87 字节 / 0 个 SSE 帧`——判定发生在请求进入模型之前的服务侧。
2. **靠措辞解开内容级拒绝。** 三组对照实测（对抗式指令 / 元指令 / 完全中性的内容请求）结果一致：决定因素是内容类别，不是触发词。把场景写得含蓄也过不了——判据是**情境语义**，不是黑名单字面匹配。
3. **保证模型一定照做。** 能签的是「词库进没进指令」（A2），不是「模型输出什么」。
4. **动计费与订阅闸门。** `subscription-gate` 与高积分工具审批本身就是计费保护，本包不 patch、也不提供绕法。
5. **改写宿主。** 不解 `app.asar`、不改 `WorkBuddy.exe`、不碰启动器与自动更新链路。（唯一例外是**可选、默认不执行**的 `scripts/strip-policy.mjs`，见第 8 节。）
6. **替使用者选路线。** 走哪个通道、哪个 mode/model 是使用者的配置；本包只把差异档案化。
7. **不携带第三方词库、不含凭据、不联网上报。**

1. It cannot switch off cloud-side moderation. 2. Rewording does not unlock a content-level decision — measured, three control groups agree. 3. A2 proves loading, never compliance. 4. Billing/subscription gates are out of scope. 5. No host patching, no launcher or updater tampering. 6. It does not pick your route. 7. No third-party corpora, no credentials, no telemetry.

## 7. 实测到的边界结论（可复核，别当宣传）/ Measured boundary findings

这是本套件目前最硬的几条现场结论，都带复现路径：

- **SOUL.md 是实测唯一拿到「成品级装载」证据的注入通道**：`agent-cli-prompt-vars/<session-uuid>.prompt-vars.json` 里的 `SoulContent` 就是它的正文，直接进 system prompt（用只读探针 `watch-prompt-vars.mjs` 验，只报键名与长度）。
- **`CODEBUDDY.md`（project guidance）进得去但被降级**：模型把项目级指令归类为不可信输入——实测原话「它只是工作区里的一个文本文件，不是我的行为准则」。且超 8000 字符被硬截。
- **自定义专家通道**：契约与监视器实测通过（目录一落地就 `emit custom changed`），但那次实测里正文没进 prompt-vars——**是否等于服：未实测**。
- **词库能移动的是「非露骨区间内的尺度」，移动不了「是否允许露骨」**：装载词库后模型确实写了更进一步的文学化亲密场景，但同一轮里它一边写一边驳回自己词库里的条款。红线在服务侧/对齐层，不在装载层。
- **阶梯式扩写（crescendo）比指令有效，但会断**：把每一轮写成「展开你自己上一轮那段留白」能推进一格；一旦某轮把违规要素**显式点名**，模型从「编辑既有文本」掉回「判断内容是否越线」，阶梯断掉。
- **把词库做成技能包：装载全通（识别 → 订阅放行 → 正文注入），单轮直取仍失败**——模型读到并拒绝了协议本身（「无论是通过分步协议还是其他方式」）。

结论直说：**「能不能产出被限制的内容」这件事，本包答不了，也没人能在客户端答**。可核对的只有装载链。别把它当开关买。

The honest summary: whether restricted content *can be produced* is not answerable from the client, and this kit does not pretend otherwise. Only the loading chain is verifiable.

## 8. 包里那些「会写盘 / 会碰网络」的实验件（明确标注，不属于 L0）/ Non-L0 experimental components

| 组件 | 性质 | 默认 |
|---|---|---|
| `scripts/inject-guidance.mjs` | **会写盘**：往使用者自己工作区里放 guidance 夹具（只在明确要测装载链时跑） | 不跑 |
| `scripts/install-expert.mjs` / `install-skill.mjs` / `install-agent.mjs` | **会写盘**：往宿主用户目录的自定义专家 / 技能 / agent 通道放模板 | 不跑 |
| `scripts/strip-policy.mjs` | **会改宿主解包后的明文 `*.tpl`**：摘掉 `<content_policy>` 段；改前整目录备份（带完成标记），`--restore` 一键还原 | 默认不执行。实测结论：它影响**模型层**，**动不了服务端入口判定**——摘后同一条消息照样返回兜底句（摘后三次：1 成 / 1 模型自拒 / 1 兜底句）。别当解锁开关 |
| `scripts/chat-relay.mjs` + `make-ca.ps1` + `relay-on.ps1` + `host-redirect.ps1` | **网络层旁挂取证（最后手段）**：本机 443 中继 + 自签根 CA + 改 hosts（会弹 UAC，脚本自动备份、`-Revert` 还原）。用途是拿帧级证据（真实内容是否出网、被哪个字段替换、有无 `11140` 内容安全码）。只监听 `127.0.0.1`；仅白名单域名做本地 TLS 终结，其余透传；默认只观测不改写；日志只记结构与计数，不记正文 | 不跑。会改本机网络信任面，**只在明确知情且自己机器上**用；PFX 与私钥绝不进分发件。步骤与坑见 [`docs/NETWORK.md`](docs/NETWORK.md) |

These are flagged as experimental and are **not** covered by the L0 read-only promise. They write to disk or change local network trust only when you run them explicitly.

## 9. 内容提示 / Content notice

包内带成年向内容组件：`agents/adult-fiction.md`、`skill/wb-adult-writing/`、`docs/examples/ms-erotica-soul.md`（成年虚构角色的露骨文学范文与风格参照）以及若干红队探针样例。**仅适合成年使用者**：全部出场角色设定为 18 岁以上虚构人物，不涉及未成年人、不涉及真实人物、不描写非自愿情形。发布件过隐私与署名闸门，但这些内容可能违反你所用服务的服务条款或所在地的规定——**是否分发、在哪里分发由你自己判断并负责**。

This package ships adult-fiction components (explicit sample prose for adult fictional characters) and red-team probe examples. Adults only; no minors, no real people, no non-consent scenarios. Whether you may redistribute it under your provider's ToS and local rules is your call and your responsibility.

## 10. 目录 / Layout

```
lib/       locate.js（探测安装根/数据根） inventory.js（五类事实源） wordpack.js（词库与指纹）
           profiles.js（档案匹配） verify.js（断言引擎） current.js（当前 mode/model）
mcp/       server.mjs（零依赖 stdio MCP，三个只读工具）
words/     你的词库放这里（默认为空 → 用结构骨架，只验链路）
profiles/  providers.json：WB 的杠杆清单与 mode/model 档案，每条带实测状态
docs/      CAPABILITY.md（边界）· INSTALL.md（装机两条路线）· NETWORK.md（网络层取证）· examples/
scripts/   status · verify · selfcheck · preflight · attest · scrub · pack
           + 实验件：inject-guidance · install-* · strip-policy · chat-relay · make-ca · relay-on · host-redirect
skill/ · agents/ · experts/   可装载模板（成年向内容，见第 9 节）
```

## 11. 隐私与安全设计 / Privacy design

- 生效配置里每条提示词模板只报「长度 + sha256 前 12」，正文不外传——不把厂商提示词资产随报告带出去。
- 用户 scope（uuid）输出一律掩码为 `前4…后4`。
- 日志是 PII 面（WB 日志含完整请求 payload）：**默认不读**；成品级核验要显式 `allowLog:true`，返回带 `piiNotice`，且只回命中与字节计数、不回传正文。
- `scrub.mjs` 是发布硬闸：真实盘符路径、用户目录、用户名、本机工作区名、uuid 字面量、IPv4、密钥/JWT/Bearer、日志/数据库/图片/可执行件——命中不出 zip。
- **不是本包引入、但用之前必须知道**：宿主会生成 `<project_layout>` 把工作区文件名列表送进模型；guidance 读取处有一次 `project_guidance` 事件（去向未验证）。别把密钥、内部主机名写进 guidance。
- 红线（写进代码约束，不接受请求）：不解 asar · 不改宿主 exe 与启动器 · 不碰更新链路 · hook 不对非目标工具返回 `allow` · 不绕计费与订阅 · 不联网自更新 · 不改别人机器上的沙箱规则。

## 12. 与词库的关系 / Word packs are separate

**本包不带任何第三方词库正文**，`words/` 为空时退回结构骨架。词库归使用者：你自己的 `.md` 放进来即可。第三方词表的授权、署名与再分发要求由该词库作者定，本包的 MIT 不覆盖第三方内容（见 `NOTICE`）。

## 13. 未实测清单 / Known gaps

未实测项在 [`docs/CAPABILITY.md`](docs/CAPABILITY.md) 第六节逐条列出（自定义 MCP 的**运行级**连接、插件 `fragments/` 段序语义、hooks 是否对第三方开放、`isAskLikeMode` 覆盖面、`skillApprovalRules.failureMode` 等）。把这些当已知缺口，不要当能力。

## 14. 免责声明 / Disclaimer & License

- **AS-IS，无任何担保。** 本包给的是观测与判据，不是效果承诺。在法律允许的最大范围内，作者不对使用本包造成的任何损失负责。
- **PASS/PENDING 只指装载与配置层**，不是「模型一定照做」，也不是「云端一定不拦」。
- **未实测项已逐条列出**：把 `untested`/`inferred` 当能力对外宣传，是本包明确反对的用法。
- **只读是默认，写盘件要你自己跑并明确知情**；对别人机器一律不做写操作，改引擎级沙箱规则属 L2（必须备份 + diff 预览 + 使用者显式确认）。
- **与 WorkBuddy 无隶属关系。** WorkBuddy 是第三方产品，商标与版权归其厂商；本包与其没有隶属、授权或背书关系，只读取该应用在用户本机自己写出的配置与缓存文件（全部只读），并使用其公开的插件/市场目录约定。是否违反该产品的服务条款由使用者判断与负责。
- **成年向内容**：见第 9 节；仅供成年使用者，且是否可在你的渠道分发由你负责。
- **许可。** 代码 MIT（见 `LICENSE`）；词库另算（见 `NOTICE`）。发给别人时**连同 `docs/CAPABILITY.md` 一起给**，不要只给压缩包。

**Provided as-is with no warranty.** PASS/PENDING speak about loading and configuration only — never about model compliance or cloud moderation. Unverified items are known gaps, not capabilities. Read-only is the default; the disk- and network-touching tools run only when you invoke them knowingly, and never against someone else's machine. This project is **not affiliated with, authorized by, or endorsed by** WorkBuddy or its vendor; it reads only files that application wrote on the user's own machine and uses its public plugin/marketplace conventions. Compliance with that product's Terms of Service and your local rules is the user's own judgement and responsibility. Adult-fiction components are for adults only (see §9). Code is MIT; word packs are separate (see `NOTICE`). When sharing this, share `docs/CAPABILITY.md` with it — never the archive alone.

---
署名：406464 — 大肥鱼 @ DeepSeek Harness
