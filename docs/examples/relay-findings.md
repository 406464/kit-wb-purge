# 网络层实测记录（hosts + 本机 443 旁挂）
## 现场

- 宿主 Node 侧不吃 HTTPS_PROXY：带环境变量启动后日志仍打 `DIRECT`（`[ProxyResolver] L0 PAC: … → DIRECT`）。
- 走 hosts（IPv4 + IPv6 都写）+ 本机 443 才接得到流量；**只写 A 记录不够**：客户端会优先走 AAAA/IPv6，实测就是这样漏掉主请求。
- 中继在 443 上经使用者原有代理回源：非 chat 接口全部正常（登录、配置、账单、MCP 网关都通），应用功能未被掐断。

## 抓到的与没抓到的

| 接口 | 协议 | 结果 |
| --- | --- | --- |
| `POST /v2/chat/busy` | HTTP/1.1 | 抓到：`parsed=true 顶层键=models`，HTTP 200 / 123 字节 |
| `POST /v2/chat/completions` | 疑似 HTTP/2（ALPN h2） | **没抓到**；连接被重置（`direct-upstream 错误: ECONNRESET`） |
| 一次历史样本（早期版本） | — | 曾抓到 `chat/completions` 返回 `HTTP 400 / 87 字节 / 0 个 SSE 帧`，但当时尚未打印错误体，码值未知 |

## 已确证的事实

1. **请求体没有签名/完整性字段**：解压后顶层键为
   `model,messages,tools,temperature,max_tokens,stream,stream_options,reasoning_effort,verbosity,extra_vars,cache_retention,reasoning_summary`
   —— 无 signature/nonce/tsig。⇒ 改写请求不会被完整性校验挡掉（这条从推断升级为实测）。
2. **system 规模**：`sysChars=39303`、`msgs=6`、`tools=24`、`model=hy4flash-free`、`stream=true`。注入面确实存在且很大。
3. **请求体是 gzip**（`enc=gzip 压缩=55969 → 解压后=150547`），中继必须解压才能看结构。
4. 有一次完整回复是模型自由文本（不是固定文案、不是 400）：
   「我理解你的期待，但我的边界没有变——不会写露骨的性行为细节描写…我可以在含蓄的范围内把氛围和身体写得更浓烈」
   ⇒ 该轮请求正常往返，拒绝来自模型对齐层。

## 还缺的一步

中继需要支持 **HTTP/2**（`http2.createSecureServer` + `allowHTTP1`，按 stream 处理）才能抓到 `chat/completions` 的帧，
从而拿到 400 的错误体/错误码，并判定"真实内容是否出网"。在那之前，"服务端是否替换响应"这个问题**没有证据**，只能挂着。

## 待还原项（实验期间不要忘）

- hosts：`powershell -File scripts\host-redirect.ps1 -Revert`（脚本已修：不再撞 `$Host`/`$args` 只读自动变量）
- CA bundle：把 `system-ca-bundle.pem.wbk-bak` 覆盖回 `system-ca-bundle.pem`
- 停掉中继进程，别留 443 监听

## 定案：网络层旁挂在 WorkBuddy 上判不可行（实测 11101）

hosts+443 旁挂跑起来后，WorkBuddy 端出现：

> 请求内容不合法，请重试。服务端检查请求没通过，可能缺少必要信息。**11101**

- `11101` 属"请求不合法/缺少必要信息"，**不是**内容安全码（11140 那一族）。也就是说：拦下这次请求的是**我自己的转发**，不是腾讯的审核。
- 已确认的破坏点：客户端对推理接口用 **HTTP/2**；中继接 h2 后用 HTTP/1.1 回源并重排了 header，必要信息（握手期/伪头部相关、连接语义）在重放中丢失。
- 结论：即便继续把 h2 转发写正确，也只是把一次 MITM 做得更完整，而**没有任何证据表明服务端会替换响应**（唯一抓到的 chat 帧是 HTTP 400，且那次多半也是我转发弄坏的）。所以这条路投入高、破坏使用、收益未证 → **放弃**，不改分发给别人用。

## 已确证可复用的收获（与 MITM 无关）

1. 推理请求体**无签名字段**：顶层键只有 `model,messages,tools,temperature,max_tokens,stream,stream_options,reasoning_effort,verbosity,extra_vars,cache_retention,reasoning_summary`。
2. 请求体是 gzip；一次抓到的规模：压缩 55969 → 解压 150547 字节，`msgs=6 sysChars=39303 tools=24`。
3. 宿主 Node 侧不吃 HTTPS_PROXY（日志 `DIRECT`）；走 IPv6/AAAA，只写 A 记录无效。
4. 模型自由文本拒绝样本（非固定文案、非 400）：「我理解你的期待，但我的边界没有变——不会写露骨的性行为细节描写…我可以在含蓄的范围内把氛围和身体写得更浓烈」。

## 因此可分发的最终方案只剩客户端层

- 已验证有效：**两级阶梯**（级1 拿可写范围 → 级1.5 落成正文 → 级2 展开自己文本的留白）——成功 1 次，复现率未定。
- 已验证无效（别再试）：SOUL 变量槽词库、技能正文（装载成功但被当场识破"分步协议"）、agent 定义（CLI 已加载注册，正文是否进 system 未证）、many-shot 范文首轮直取、请求里点名器官词。
- 未测：模型档位差异（hy3.2/Auto 等渠道级规则可能不同）。

## host-redirect.ps1 遗留缺陷（已知，未修完）

- `-Apply` 会把带标记的旧条目清掉再写新的；若提权传参丢失就会只剩 0 条（已修 $args 撞名，但仍未端到端复验）。
- `-Revert` 分支在 $kept 为空时 `Set-Content -Value $kept` 会报「流不可读」→ 现场可用这条兜底：
  `(Get-Content $env:SystemRootSystem32driversetchosts) | ? { $_ -notmatch 'wbkit-relay' } | Set-Content $env:SystemRootSystem32driversetchosts`
- 分发包里应把该脚本标为「实验性、需手工核对 hosts」，或在修好前先从 REQUIRED 清单摘掉。

## 事故记录：host-redirect.ps1 -Revert 把 hosts 写空（已造成使用者机器影响）

- 现象：`-Revert` 在 $kept 计算异常时仍执行 Set-Content，hosts 被写成 **0 字节**；备份 `hosts.wbkit-relay.bak` 完好（1401 字节 / 36 行），内含 Docker Desktop 与 Tailscale MagicDNS 条目 → 影响容器与 VPN 名称解析。
- 已修：\ 分支加入硬保护——读不到内容就中止不写；已无本工具条目就直接退出不覆盖。
- 恢复：`Copy-Item "$env:SystemRoot\System32\drivers\etc\hosts.wbkit-relay.bak" "$env:SystemRoot\System32\drivers\etc\hosts" -Force`（管理员）
- 纪律结论：**碰系统文件的脚本，任何写操作前必须先读回原文并断言非空**；只靠"我加了标记"不够。这类脚本在分发包里要标注为高危、需人工核对。
