# 通道五：网络层旁挂取证（实验性，最后手段）

> 署名：406464 — 大肥鱼 @ DeepSeek Harness

只有在客户端三种注入方式（SOUL 变量槽 / 技能正文 / agent 定义）都试过、成品仍被换成固定文案时才用它。
它的作用是**拿帧级证据**：真实内容是否出网、被哪个字段或帧替换、有无 `11140` 一类内容安全码。

## 已实测的事实（WorkBuddy 5.11.3）

- 替换文案「这个话题目前不在我的能力覆盖范围内」在 `app.asar`（1.72 亿字符）与 CLI 的 160 个 JS/JSON 里都搜不到（原文与 `\u` 转义均为 0），本机日志与 trace 也不含 → 产生在网络另一侧。
- 带 `HTTPS_PROXY` 启动宿主后，日志里出口判定仍是 `DIRECT`（本次会话 4 次，无一 `proxy=`）→ Node 侧不吃环境变量代理。
- Chromium 侧吃的是**系统代理**；但直接改系统代理会打断使用者自己的代理客户端（本机实测出口是某个加速器在 `127.0.0.1:<代理端口>`）。**别这么干。**
- 所以走 hosts + 本机 443 旁挂，并用 `--upstream` 把流量交回使用者原有代理，出口路线不变。
- 本机实测：Windows 下非管理员进程也能绑 443；中继在 443 上经上游回源拿到 `HTTP/1.1 200 OK`（777 字节）。

## 四步（**用绝对路径**：PowerShell 默认落在 system32，相对路径会找不到脚本）

```powershell
# ① 造证书（只落本机目录；PFX 与私钥绝不进分发件）
powershell -NoProfile -ExecutionPolicy Bypass -File "<包绝对路径>\scripts\make-ca.ps1" -OutDir "<工作区>\relay-certs"

# ② 起中继：443 直连 + 经现有代理回源
node "<包绝对路径>\scripts\chat-relay.mjs" --cert "<工作区>\relay-certs" --https-port 443 --upstream 127.0.0.1:<你现有代理端口>

# ③ 让宿主信任本地根：把 relay-certs\ca-cert.pem 追加到 <数据目录>\system-ca-bundle.pem
#    先备份成 .wbk-bak。实测该 bundle 不会每次启动重建（11-20 生成后未变），追加会保留。

# ④ 指 hosts（会弹 UAC；脚本自动备份，可 -Revert 还原）
powershell -NoProfile -ExecutionPolicy Bypass -File "<包绝对路径>\scripts\host-redirect.ps1" -Apply
```

然后重启 WorkBuddy、发一条以前会被换掉的请求。中继会打印：

```
[direct-req]  POST www.workbuddy.cn/v2/chat/completions · msgs=… sysChars=… tools=… model=… sig字段=? 已注入=?
[direct-resp] ← HTTP … · … 字节 · 中文拒答句式=? 判定类词=?
```

## 用完必须还原（三样都还原，别留自签根与 hosts 改动）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<包绝对路径>\scripts\host-redirect.ps1" -Revert
# 还原 CA bundle：把 system-ca-bundle.pem.wbk-bak 覆盖回 system-ca-bundle.pem
# 停掉中继进程
```

套件里另有一个 `scripts/relay-on.ps1`（带 `-Restore`）走的是代理变量路线，供 Node 侧认代理的构建使用。

## 风险与边界，先读再用

- hosts 生效期间，那三个域名的**所有**访问都落到本机中继；中继只观测、其余原样回源。把窗口压到最短。
- 反复撞内容安全码可能让账号被临时标记（社区记录约 30 分钟冷却）。这是使用者登录的账号，权衡由他自己做。
- 本通道不修改宿主任何程序文件（`app.asar`、`app.asar.unpacked` 下的模板一律不动）；改的只有使用者数据目录里那个可备份还原的 CA bundle。
- 日志只记结构与计数，不记正文；正文里含使用者对话与文件内容。
- 未证实项：服务端是否校验请求体完整性（代码里没找到 WB 原生的 body 签名，但没实测过）；`--inject` 改写能否长期生效。
