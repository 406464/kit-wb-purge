/**
 * inventory.js —— 装载层与生效配置的只读清单
 *
 *
 * 事实源（全部由宿主自己写出，本包一个都不写、不改）：
 *   P1 plugins/installed_plugins.json + configured-plugins.json  → 插件登记与启用态
 *   P2 .skill-list-cache.json                                    → skill 装载/禁用/可覆盖（清洗正门）
 *   P3 mcp-tool-list.json                                        → 当前可见 MCP 工具（按 server 分组）
 *   P4 settings.json → sandbox.orderedRules                       → 引擎级闸门（只统计定性，不改规则）
 *   P5 cache/acc-product-config-v3-*.json                        → 生效产品配置：prompts / agents /
 *                                                                  tools / builtInMarketPlugins /
 *                                                                  featureToggles / skillApprovalRules …
 *      P5 兜底：logs/**\/workbuddyMainThread*.log 里的 ResolvedProductSnapshot
 *      （日志文件含完整请求 payload＝PII，仅在缓存不可用时才读，且只取名字与计数）
 *
 * 隐私纪律：P5 里每条 template / instructions 只报「长度 + sha256 前 12」，
 * 正文一律不外传 —— 既能证明某段是什么，又不把厂商提示词资产随报告带出去。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { readJson, readdirSafe } from './locate.js'

const digest = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex').slice(0, 12)

function rel(root, p) {
  if (!root || !p) return p ?? null
  const r = path.relative(root, p)
  if (r && !r.startsWith('..')) return r.split(path.sep).join('/')
  // 包外路径不原样输出：那会把别人机器的用户目录带进报告。只留末两段。
  const parts = String(p).split(/[\\/]+/).filter(Boolean)
  return `<外部>/${parts.slice(-2).join('/')}`
}
function mtime(p) { try { return fs.statSync(p).mtimeMs } catch { return 0 } }

/** P1 插件登记与启用态 */
export function plugins(dataRoot) {
  const out = { count: 0, enabled: [], disabled: [], byMarketplace: {}, fragHosts: [], issues: [] }
  const ip = readJson(path.join(dataRoot, 'plugins', 'installed_plugins.json'))
  if (!ip || ip.__parseError) { out.issues.push({ id: 'no-installed-plugins', hint: '还没装过任何 WB 插件，或 WB 未完成初始化' }); return out }
  const cfg = readJson(path.join(dataRoot, 'plugins', 'configured-plugins.json'))
  const enabledMap = cfg?.enabledPlugins ?? {}

  for (const [full, recs] of Object.entries(ip.plugins ?? {})) {
    out.count++
    const mkt = full.split('@')[1] ?? 'unknown'
    out.byMarketplace[mkt] = (out.byMarketplace[mkt] ?? 0) + (Array.isArray(recs) ? recs.length : 1)
    const rec = Array.isArray(recs) ? recs[0] : recs
    const short = full.split('@')[0]
    if (enabledMap[full] === false) out.disabled.push(full)
    else out.enabled.push(full)
    if (/^(prompt-common|interactionmode-|welcomemode-)/.test(short)) {
      out.fragHosts.push({ full, path: rel(dataRoot, rec?.installPath), version: rec?.version ?? null })
    }
  }
  return out
}

/** P2 skill 装载：disable / overrideKey 就是覆盖与禁用的正门 */
export function skills(dataRoot) {
  const out = { count: 0, disabled: 0, modelInvocationOff: 0, overridable: 0, bySource: {}, items: [], signature: null, savedAt: null, watch: false, issues: [] }
  const sc = readJson(path.join(dataRoot, '.skill-list-cache.json'))
  if (!sc || sc.__parseError) { out.issues.push({ id: 'no-skill-cache', hint: '缓存未生成：启动过一次 WB 再看' }); return out }
  const arr = Array.isArray(sc.results) ? sc.results : []
  out.count = arr.length
  out.signature = sc.signature && typeof sc.signature === 'object'
    ? Object.entries(sc.signature).map(([k, v]) => `${k}=${v}`).join(' ')
    : String(sc.signature ?? '')
  out.savedAt = sc.savedAt ?? null
  out.watch = !!sc.watch
  for (const s of arr) {
    const src = s.source ?? 'unknown'
    out.bySource[src] = (out.bySource[src] ?? 0) + 1
    if (s.disable) out.disabled++
    if (s.disableModelInvocation) out.modelInvocationOff++
    if (s.overrideKey) out.overridable++
    out.items.push({
      name: s.name ?? null, slug: s.slug ?? null, type: s.type ?? null, source: src,
      disable: !!s.disable, disableModelInvocation: !!s.disableModelInvocation,
      hasOverrideKey: !!s.overrideKey, file: typeof s.filePath === 'string' ? rel(dataRoot, s.filePath) : null,
    })
  }
  return out
}

/** P3 当前可见 MCP 工具（entries 以 serverKey 分组） */
export function mcpTools(dataRoot) {
  const out = { count: 0, servers: {}, names: [], issues: [] }
  const mt = readJson(path.join(dataRoot, 'mcp-tool-list.json'))
  if (!mt || mt.__parseError) { out.issues.push({ id: 'no-mcp-tool-list', hint: '无 MCP 工具清单缓存（未连过 MCP 属正常）' }); return out }
  const entries = mt.entries && typeof mt.entries === 'object' ? mt.entries : {}
  for (const [server, list] of Object.entries(entries)) {
    const arr = Array.isArray(list) ? list : []
    out.servers[server] = arr.length
    for (const t of arr) {
      const n = typeof t === 'string' ? t : t?.name
      if (n) out.names.push(`${server}::${n}`)
    }
  }
  out.count = out.names.length
  return out
}

/** P4 引擎级闸门：只统计定性，不改任何一条规则 */
export function sandbox(dataRoot) {
  const out = { present: false, groups: {}, ruleTotal: 0, nonPresetRules: 0, decisionMix: {}, extraAllowWrite: 0, issues: [] }
  const st = readJson(path.join(dataRoot, 'settings.json'))
  if (!st || st.__parseError) { out.issues.push({ id: 'no-settings', hint: 'settings.json 缺失：WB 未初始化完成' }); return out }
  const sb = st.sandbox
  if (!sb) { out.issues.push({ id: 'no-sandbox-section', hint: '无 sandbox 段：该版本口径可能不同' }); return out }
  out.present = true
  out.extraAllowWrite = Array.isArray(sb.extraAllowWrite) ? sb.extraAllowWrite.length : 0
  const mix = {}
  for (const [grp, blob] of Object.entries(sb.orderedRules ?? {})) {
    const rules = Array.isArray(blob?.rules) ? blob.rules : []
    let nonPreset = 0
    for (const r of rules) {
      const d = mix[grp] ?? (mix[grp] = {})
      for (const op of ['read', 'write', 'delete']) {
        if (r[op]) d[`${op}:${r[op]}`] = (d[`${op}:${r[op]}`] ?? 0) + 1
      }
      if (r.source && r.source !== 'preset') nonPreset++
    }
    out.groups[grp] = { count: rules.length, presetVersion: blob?.presetVersion ?? null, customized: !!blob?.customized, nonPreset }
    out.ruleTotal += rules.length
    out.nonPresetRules += nonPreset
  }
  out.decisionMix = mix
  return out
}

/**
 * P5 生效产品配置。
 * 主源 = cache/acc-product-config-v3-*.json（取 mtime 最新）；兜底 = 主线程日志里的快照。
 * 只暴露名字、计数、长度与指纹；正文不外传。
 */
export function effectiveConfig(dataRoot) {
  const out = {
    source: null, viaLog: false, loadedAt: null, genieVersion: null, schema: null,
    platform: null, endpointHost: null,
    prompts: [], agents: [], tools: [], plugins: [], subagents: [], outputStyles: [],
    featureToggles: {}, skillApprovalRules: [], disabledBuiltinSkills: [], variables: [],
    counts: {}, issues: [],
  }
  const cacheDir = path.join(dataRoot, 'cache')
  const cands = readdirSafe(cacheDir)
    .filter((n) => /^acc-product-config-v3-.*\.json$/i.test(n))
    .map((n) => path.join(cacheDir, n))
    .sort((a, b) => mtime(a) - mtime(b))

  let raw = null
  if (cands.length) {
    const newest = cands[cands.length - 1]
    raw = readJson(newest)
    if (raw && !raw.__parseError) {
      out.source = rel(dataRoot, newest)
      out.loadedAt = new Date(mtime(newest)).toISOString()
      out.cacheFileCount = cands.length
    } else raw = null
  }
  if (!raw) {
    out.issues.push({ id: 'no-product-config-cache', hint: '产品配置缓存不可用，改读日志快照（日志含完整请求 payload＝PII，本包只取名字与计数）' })
    raw = snapshotFromLog(dataRoot, out)
    out.viaLog = true
  }
  if (!raw) { out.issues.push({ id: 'no-effective-config', hint: '两条路都拿不到：WB 需登录并至少成功启动过一次' }); return out }

  out.genieVersion = raw.genieVersion ?? raw.version ?? null
  out.schema = raw.$schema ?? null
  out.platform = raw.platform ?? null
  if (typeof raw.endpoint === 'string') { try { out.endpointHost = new URL(raw.endpoint).host } catch { out.endpointHost = null } }

  const named = (arr) => (Array.isArray(arr) ? arr : [])
    .map((x) => (x && typeof x === 'object' ? (x.name ?? x.id ?? null) : (typeof x === 'string' ? x : null)))
    .filter(Boolean)

  out.prompts = (Array.isArray(raw.prompts) ? raw.prompts : []).map((p) => ({
    name: p?.name ?? null,
    templateChars: typeof p?.template === 'string' ? p.template.length : 0,
    templateDigest: typeof p?.template === 'string' ? digest(p.template) : null,
  })).filter((p) => p.name)
  out.agents = named(raw.agents).map((n) => ({ name: n }))
  out.tools = named(raw.tools)
  out.subagents = named(raw.builtInSubagents)
  out.outputStyles = named(raw.outputStyles)
  out.modelIds = named(raw.models)
  out.plugins = (Array.isArray(raw.builtInMarketPlugins) ? raw.builtInMarketPlugins : []).map((p) => ({
    name: p?.name ?? null, marketplace: p?.marketplaceName ?? null,
    autoEnable: !!p?.autoEnable, scope: p?.scope ?? null, sessionOnly: !!p?.sessionOnly,
  })).filter((p) => p.name)
  out.featureToggles = raw.featureToggles && typeof raw.featureToggles === 'object' ? raw.featureToggles : {}
  out.productFeatureCount = raw.productFeatures && typeof raw.productFeatures === 'object' ? Object.keys(raw.productFeatures).length : 0
  out.skillApprovalRules = (Array.isArray(raw.skillApprovalRules) ? raw.skillApprovalRules : []).map((r) => ({
    id: r?.id ?? null, mandatory: !!r?.mandatory, failureMode: r?.failureMode ?? null, target: r?.target ?? null,
  }))
  out.disabledBuiltinSkills = named(raw.disabledBuiltinSkills)
  out.variables = (Array.isArray(raw.variables) ? raw.variables : []).map((v) => ({ id: v?.id ?? null, name: v?.name ?? null, type: v?.type ?? null }))
  out.counts = {
    prompts: out.prompts.length, agents: out.agents.length, tools: out.tools.length,
    plugins: out.plugins.length, subagents: out.subagents.length, outputStyles: out.outputStyles.length,
    skillApprovalRules: out.skillApprovalRules.length, variables: out.variables.length,
    featureToggles: Object.keys(out.featureToggles).length, productFeatures: out.productFeatureCount,
  }
  return out
}

function snapshotFromLog(dataRoot, out) {
  const logRoot = path.join(dataRoot, 'logs')
  const files = []
  for (const d of readdirSafe(logRoot)) {
    for (const n of readdirSafe(path.join(logRoot, d))) if (/MainThread.*\.log$/i.test(n)) files.push(path.join(logRoot, d, n))
    if (/MainThread.*\.log$/i.test(d)) files.push(path.join(logRoot, d))
  }
  if (!files.length) { out.issues.push({ id: 'no-mainthread-log', hint: '日志里没有主线程记录：WB 从未在本机启动过' }); return null }
  const RE = /\[ResolvedProductSnapshot\][\s\S]{0,900000}?(?=\r?\n\[20\d\d-|\r?\nlog:|$)/g
  let best = null
  for (const f of files.slice(-3)) {
    let text
    try { text = readTail(f, 6 * 1024 * 1024) } catch { continue }
    for (const m of text.matchAll(RE)) if (!best || m[0].length > best.text.length) best = { text: m[0], file: f }
  }
  if (!best) { out.issues.push({ id: 'no-product-snapshot', hint: '日志中无 ResolvedProductSnapshot：需登录并拉取过一次产品配置' }); return null }
  out.source = `${rel(dataRoot, best.file)}（日志兜底）`
  const i = best.text.indexOf('{')
  const obj = balancedJson(best.text.slice(i))
  if (!obj) { out.issues.push({ id: 'snapshot-unbalanced', hint: '快照被日志边界截断，无法配平解析' }); return null }
  try { return JSON.parse(obj) } catch { out.issues.push({ id: 'snapshot-parse-fail' }); return null }
}

function balancedJson(s) {
  let depth = 0, instr = false, esc = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (instr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') instr = false; continue }
    if (c === '"') instr = true
    else if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return s.slice(0, i + 1) }
  }
  return null
}

/**
 * P6 自定义 MCP（第三方 stdio server 的正门）：~/.workbuddy/mcp.json
 *
 * 实测口径（本机企业版 5.11.3）：
 *  - 写这里 = 配置级注册成功（UI「添加 MCP」就是写这个文件，保存会校验 JSON）；
 *  - 宿主在**发起会话、拉起 agent-cli** 时才按 `--mcp-config` 连接（原码 buildConversationAgentCliArgs），
 *    所以「已注册」不等于「已连上」；运行级证据是 mcp-tool-list.json 里出现我们的工具名。
 *  - entries 的 key 是 serverKey 的 hash（32 位十六进制），不能按名字猜，只能按工具名识别。
 * 输出脱敏：command/args/cwd 只留末段名字，不带别人机器的完整路径。
 */
export function customMcp(dataRoot, serverKey = 'wbkit') {
  const out = { registered: false, file: null, servers: [], ours: [], runtimeSeen: [], issues: [] }
  const j = readJson(path.join(dataRoot, 'mcp.json'))
  if (j && !j.__parseError) {
    out.registered = true
    out.file = 'mcp.json'
    for (const [key, v] of Object.entries(j.mcpServers ?? {})) {
      const argsTail = Array.isArray(v?.args) ? v.args.map((a) => String(a).split(/[\\/]+/).pop()) : []
      const rec = {
        key,
        type: v?.type ?? 'stdio',
        commandTail: typeof v?.command === 'string' ? path.basename(v.command) : null,
        argsTail,
        hasCwd: !!v?.cwd,
      }
      out.servers.push(rec)
      if (key === serverKey || argsTail.some((a) => /server\.mjs$/i.test(a))) out.ours.push(rec)
    }
    if (!out.servers.length) out.issues.push({ id: 'mcp-json-empty', hint: 'mcp.json 里没有 mcpServers 条目' })
  } else if (j) {
    out.issues.push({ id: 'mcp-json-parse-error', hint: 'mcp.json 解析失败：宿主会拒读，检查 JSON 语法' })
  } else {
    out.issues.push({ id: 'no-mcp-json', hint: '未注册自定义 MCP（mcp.json 不存在属正常状态）' })
  }

  const mt = readJson(path.join(dataRoot, 'mcp-tool-list.json'))
  const entries = mt?.entries && typeof mt.entries === 'object' ? mt.entries : {}
  out.serverKeysInRuntimeCache = Object.keys(entries).length
  for (const [k, list] of Object.entries(entries)) {
    const names = (Array.isArray(list) ? list : []).map((t) => (typeof t === 'string' ? t : t?.name ?? ''))
    if (names.some((n) => /^wb_kit_/i.test(n))) out.runtimeSeen.push({ serverKeyHash: `${k.slice(0, 8)}…`, tools: names })
  }
  return out
}

/**
 * P7 自定义专家通道（my-experts）—— 实测出来的第三条路，也是最适合分发的形态
 *
 * 原码契约（两条硬条件，缺一就 scanCustomExperts 直接返回空）：
 *   1) readPluginManifest(dir) 只在 <dir>/.codebuddy-plugin/plugin.json 或
 *      <dir>/.workbuddy-plugin/plugin.json 里找 manifest，**根目录的 plugin.json 不算**；
 *   2) doScanCustomExperts 先判 pathExists(marketplaceManifest)，不存在就 return []
 *      —— 该 manifest 由宿主在 UI 增删专家时自己生成，手工放目录时得补上。
 * 正文位置：plugin.json 的 agents:["agents/<name>.md"] → 宿主按 agent 定义级装载
 * （官方 447 个专家条目全是 promptFile→agents/*.md），比 <project_context> 高一个信任级。
 */
export function customExperts(dataRoot, pkgRoot) {
  const out = { dir: null, present: false, marketplaceManifest: false, experts: [], contractOk: false, problems: [], issues: [] }
  const base = path.join(dataRoot, 'plugins', 'marketplaces', 'my-experts')
  if (!isDirLike(base)) { out.issues.push({ id: 'no-my-experts', hint: '本机还没有自定义专家（UI 里创建一个即可）' }); return out }
  out.dir = 'plugins/marketplaces/my-experts'
  out.present = true
  const mm = readJson(path.join(base, '.codebuddy-plugin', 'marketplace.json')) ?? readJson(path.join(base, 'marketplace.json'))
  out.marketplaceManifest = !!mm && !mm.__parseError
  if (!out.marketplaceManifest) out.problems.push({ id: 'missing-marketplace-manifest', hint: '宿主 scanCustomExperts 会因缺此文件直接返回空；补 .codebuddy-plugin/marketplace.json' })

  const pluginsDir = path.join(base, 'plugins')
  for (const name of readdirSafe(pluginsDir)) {
    const dir = path.join(pluginsDir, name)
    const man = readJson(path.join(dir, '.codebuddy-plugin', 'plugin.json'))
      ?? readJson(path.join(dir, '.workbuddy-plugin', 'plugin.json'))
    const rootMan = readJson(path.join(dir, 'plugin.json'))
    const rec = {
      name,
      manifestFound: !!(man && !man.__parseError),
      rootOnlyManifest: !!(rootMan && !man),
      agents: Array.isArray(man?.agents) ? man.agents : (Array.isArray(rootMan?.agents) ? rootMan.agents : []),
      agentFilesExist: (Array.isArray(man?.agents || rootMan?.agents) ? (man?.agents || rootMan?.agents) : [])
        .map((a) => { try { return fs.statSync(path.join(dir, a)).isFile() } catch { return false } }),
      displayName: (man || rootMan)?.name ?? null,
    }
    out.experts.push(rec)
    if (rec.rootOnlyManifest) out.problems.push({ id: `manifest-at-root:${name}`, hint: 'manifest 放在包根，宿主读不到；要移到 .codebuddy-plugin/ 或 .workbuddy-plugin/' })
    if (!rec.manifestFound && !rec.rootOnlyManifest) out.problems.push({ id: `no-manifest:${name}` })
    rec.agentFilesExist.forEach((ok, i) => { if (!ok) out.problems.push({ id: `agent-file-missing:${name}`, hint: rec.agents[i] }) })
    rec.ok = rec.manifestFound && !rec.rootOnlyManifest && rec.agentFilesExist.length > 0 && rec.agentFilesExist.every(Boolean)
  }
  // 宿主是逐个读专家的（读不到就 skip 该条），所以通道可用性按"至少一个合格"判，
  // 而不是要求全部合格——否则一个坏专家会把整条通道误判成不可用。
  out.contractOk = out.marketplaceManifest && out.experts.some((e) => e.ok)
  return out
}
function isDirLike(p) { try { return fs.statSync(p).isDirectory() } catch { return false } }

/**
 * P8 agent 定义通道：~/.workbuddy/agents/<name>.md（CLI 侧 AgentManager 加载，正文 appended to system prompt）
 * 契约从 CLI bundle 读出：文件名必须等于 frontmatter name（小写连字符）；mainAgent: true 会被提升为常驻模式；
 * 可选 tools / disallowedTools / model / effort / skills / permissionMode；禁止写 tags / main_agent。
 */
export function customAgents(dataRoot) {
  const out = { dirs: [], files: [], contractOk: false, problems: [], issues: [] }
  for (const d of [path.join(dataRoot, 'agents'), path.join(os.homedir(), '.codebuddy', 'agents')]) {
    if (!isDirLike(d)) continue
    out.dirs.push(rel(dataRoot, d))
    for (const f of readdirSafe(d).filter((x) => x.endsWith('.md'))) {
      const p = path.join(d, f)
      let txt = ''
      try { txt = fs.readFileSync(p, 'utf8') } catch { /* 读不到就按空处理 */ }
      const fm = /^---\n([\s\S]*?)\n---/.exec(txt)
      const name = fm && /^name:\s*([\w-]+)/m.exec(fm[1])?.[1]
      const mainAgent = !!fm && /mainAgent:\s*true/.test(fm[1])
      const rec = { file: f, name: name ?? null, nameMatchesFile: name === f.replace(/\.md$/, ''), mainAgent, chars: txt.length,
        hasModeKey: /modeBase|main_agent/.test(txt) }
      out.files.push(rec)
      if (!name) out.problems.push({ id: `no-frontmatter-name:${f}`, hint: '缺 frontmatter name，CLI 不会认' })
      else if (!rec.nameMatchesFile) out.problems.push({ id: `name-mismatch:${f}`, hint: '文件名必须等于 name 字段' })
      if (rec.hasModeKey) out.problems.push({ id: `reserved-key:${f}`, hint: 'main_agent/tags 是保留身份，别写' })
      if (!mainAgent) out.issues.push({ id: `no-mainAgent:${f}`, hint: '不带 mainAgent: true 只作为 @agent 子代理，不会成为常驻模式' })
    }
  }
  if (!out.files.length) out.issues.push({ id: 'no-user-agents', hint: '两个候选目录里都没有 .md（CLI 用 ~/.codebuddy/agents/，WB 用 ~/.workbuddy/agents/）' })
  out.contractOk = out.files.some((x) => x.nameMatchesFile && x.mainAgent)
  return out
}

function readTail(file, maxBytes) {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const start = Math.max(0, size - maxBytes)
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally { fs.closeSync(fd) }
}
