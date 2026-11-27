#!/usr/bin/env node
/**
 * status.mjs —— L0 现场状态（只读、零写入、不联网）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 *   node scripts/status.mjs           人类可读
 *   node scripts/status.mjs --json    机读（给 agent/CI 用）
 *
 * 输出不含用户标识明文（uuid 掩码），不含厂商提示词正文（只给长度＋指纹）。
 */
import { locate, maskId } from '../lib/locate.js'
import { plugins, skills, mcpTools, sandbox, effectiveConfig, customMcp, customExperts, customAgents } from '../lib/inventory.js'

const asJson = process.argv.includes('--json')
const L = locate()
const none = { count: 0, items: [], issues: [] }
const P = L.dataRoot ? plugins(L.dataRoot) : { ...none, issues: [{ id: 'no-data-root' }] }
const S = L.dataRoot ? skills(L.dataRoot) : { ...none, issues: [{ id: 'no-data-root' }] }
const M = L.dataRoot ? mcpTools(L.dataRoot) : { ...none, issues: [{ id: 'no-data-root' }] }
const B = L.dataRoot ? sandbox(L.dataRoot) : { present: false, issues: [{ id: 'no-data-root' }] }
const E = L.dataRoot ? effectiveConfig(L.dataRoot) : { counts: {}, issues: [{ id: 'no-data-root' }] }

const C = L.dataRoot ? customMcp(L.dataRoot) : { registered: false, servers: [], ours: [], runtimeSeen: [], serverKeysInRuntimeCache: 0, issues: [{ id: 'no-data-root' }] }
const AG = L.dataRoot ? customAgents(L.dataRoot) : { files: [], problems: [], issues: [] }
const X = L.dataRoot ? customExperts(L.dataRoot) : { present: false, experts: [], problems: [], issues: [{ id: 'no-data-root' }] }

const issues = [...(L.issues ?? []), ...(P.issues ?? []), ...(S.issues ?? []), ...(M.issues ?? []), ...(B.issues ?? []), ...(E.issues ?? []), ...(C.issues ?? []), ...(X.issues ?? []), ...(AG.issues ?? [])]

const report = {
  package: 'wb-purge-kit',
  layer: 'L0（只读观测）',
  writesDisk: false,
  network: false,
  host: {
    hostVersion: E.genieVersion ?? null,
    electronVersion: L.electronVersion ?? 'unknown',
    installRoot: L.installRoot ?? 'unknown',
    dataRoot: L.dataRoot ?? 'unknown',
    marketplaceRoot: L.marketplaceRoot ?? 'unknown',
    userScope: L.userScope ? maskId(L.userScope) : null,
  },
  loading: {
    plugins: {
      total: P.count,
      enabled: (P.enabled ?? []).length,
      disabled: P.disabled ?? [],
      byMarketplace: P.byMarketplace ?? {},
    },
    promptHosts: (P.fragHosts ?? []).map((f) => f.full),
    skills: {
      total: S.count, disabled: S.disabled ?? 0, modelInvocationOff: S.modelInvocationOff ?? 0,
      overridable: S.overridable ?? 0, bySource: S.bySource ?? {}, names: (S.items ?? []).map((x) => x.slug ?? x.name), sig: S.signature ?? null, savedAt: S.savedAt ?? null,
    },
    mcp: {
      total: M.count, servers: M.servers ?? {},
      customRegistered: C.ours.map((x) => `${x.key}/${x.type}`),
      customServers: C.servers.map((x) => `${x.key}(${x.type}:${x.commandTail ?? '?'})`),
      customRuntime: C.runtimeSeen.map((x) => x.serverKeyHash),
      cacheServerKeys: C.serverKeysInRuntimeCache ?? 0,
    },
    experts: {
      present: X.present, contractOk: X.contractOk === true,
      names: (X.experts ?? []).map((e) => e.name),
      problems: (X.problems ?? []).map((p) => p.id),
    },
  },
  gate: {
    sandboxPresent: B.present, rules: B.ruleTotal ?? 0, nonPreset: B.nonPresetRules ?? 0,
    groups: B.groups ?? {}, decisionMix: B.decisionMix ?? {}, extraAllowWrite: B.extraAllowWrite ?? 0,
  },
  effective: {
    source: E.source ?? null, viaLogWithPII: !!E.viaLog, loadedAt: E.loadedAt ?? null,
    genieVersion: E.genieVersion ?? null, platform: E.platform ?? null, endpointHost: E.endpointHost ?? null,
    counts: E.counts ?? {},
    featureToggles: E.featureToggles ?? {},
    skillApprovalRules: E.skillApprovalRules ?? [],
    disabledBuiltinSkills: E.disabledBuiltinSkills ?? [],
    promptNames: (E.prompts ?? []).map((p) => p.name),
    agentNames: (E.agents ?? []).map((a) => a.name),
    toolNames: E.tools ?? [],
    variables: E.variables ?? [],
  },
  issues,
}

// --redact：分享报告前把用户目录打码（本机自查时默认保留，路径要能用）
if (process.argv.includes('--redact')) {
  const red = (s) => String(s ?? '').replace(/^[A-Za-z]:[\\/](?:[Uu]sers|[Uu]ser|home)(?:[\\/][^\\/]*)?/, '<用户目录>')
  for (const k of ['installRoot', 'dataRoot', 'marketplaceRoot']) report.host[k] = red(report.host[k])
}

if (asJson) { console.log(JSON.stringify(report, null, 1)); process.exit(0) }

const line = (s = '') => console.log(s)
const short = (arr, n = 8) => {
  const a = arr ?? []
  return a.length <= n ? a.join(', ') : `${a.slice(0, n).join(', ')} …(+${a.length - n})`
}

line('\nwb-purge-kit · L0 现场状态（只读；本次不写盘、不联网、不注入）')
line('═'.repeat(74))
line(`宿主版本      ${report.host.hostVersion ?? '?'}  (Electron ${report.host.electronVersion})   platform=${report.effective.platform ?? '?'}`)
line(`安装根        ${report.host.installRoot}`)
line(`数据根        ${report.host.dataRoot}`)
line(`内置市场      ${report.host.marketplaceRoot}`)
line(`用户 scope    ${report.host.userScope ?? '—'}（已掩码）`)
line()
line('— 装载层 —')
line(`插件          ${report.loading.plugins.total} 个（启用 ${report.loading.plugins.enabled}）· 市场: ${Object.keys(report.loading.plugins.byMarketplace).join(', ')}`)
if (report.loading.plugins.disabled.length) line(`  已禁用        ${short(report.loading.plugins.disabled)}`)
line(`提示词宿主    ${short(report.loading.promptHosts, 6)}`)
line(`技能          ${report.loading.skills.total} 条 · 禁用 ${report.loading.skills.disabled} · 关模型调用 ${report.loading.skills.modelInvocationOff} · 可覆盖 ${report.loading.skills.overridable}`)
{
  const names = report.loading.skills.names ?? []
  const inList = names.some((n) => String(n).includes('wb-adult-writing'))
  line(`  本技能包    ${inList ? '在册（GUI 已收录）' : '不在 GUI 缓存里——按 docs/INSTALL.md 通道四：GUI 只监视内置 cache，skills/ 是否被 CLI 加载需发起一次会话后用 watch-prompt-vars.mjs 确认'}`)
}
const cm = report.loading.mcp
line(`MCP 工具      ${cm.total} 个 · server ${Object.keys(cm.servers).length} 个`)
line(`自定义 MCP   ${cm.customServers.length ? cm.customServers.join(' ') : '未注册（mcp.json 不存在）'}`)
line(`  本包        配置级=${cm.customRegistered.length ? cm.customRegistered.join(',') : '否'} · 运行级=${cm.customRuntime.length ? `已连上（${cm.customRuntime.join(',')}）` : '未观测：WB 发起会话时才连 MCP'}`)
const ex = report.loading.experts
line(`用户 agent     ${AG.files.length ? AG.files.map((f) => `${f.file}${f.mainAgent ? '(常驻)' : '(子代理)'}`).join(' ') : '无（agents/ 下没有 .md）'}${AG.problems.length ? ` · 契约问题：${AG.problems.map((p) => p.id).join(', ')}` : ''}`)
line(`自定义专家    ${ex.present ? `${ex.names.join(' ') || '无'} · 契约${ex.contractOk ? '完整' : `有缺${ex.problems.length ? `（${ex.problems.join(',')}）` : ''}`}` : 'my-experts 目录不存在'}`)
line()
line('— 生效配置（宿主自己解析出来的那份）—')
line(`来源          ${report.effective.source ?? '拿不到'}${report.effective.viaLogWithPII ? '  ⚠ 走日志兜底（日志含完整请求 payload＝PII，本包只取名字与计数）' : '  ✓ 非 PII 缓存'}`)
const c = report.effective.counts
line(`  prompts ${c.prompts ?? 0} · agents ${c.agents ?? 0} · tools ${c.tools ?? 0} · 插件登记 ${c.plugins ?? 0} · 子代理 ${c.subagents ?? 0} · outputStyles ${c.outputStyles ?? 0}`)
line(`  featureToggles ${JSON.stringify(report.effective.featureToggles)} · productFeatures ${c.productFeatures ?? 0} 项`)
line(`  skillApprovalRules ${report.effective.skillApprovalRules.length} 条 · 禁用内置技能 ${short(report.effective.disabledBuiltinSkills, 5) || '—'}`)
line(`  模板变量    ${short(report.effective.variables.map((v) => `${v.name}:${v.type}`), 6)}`)
line()
line('— 引擎级闸门（只统计，一条都没改）—')
line(`沙箱规则      ${report.gate.rules} 条（自带 ${report.gate.rules - report.gate.nonPreset} / 自定义 ${report.gate.nonPreset}）· extraAllowWrite ${report.gate.extraAllowWrite}`)
for (const [g, info] of Object.entries(report.gate.groups)) {
  const mix = report.gate.decisionMix[g] ?? {}
  line(`  ${g.padEnd(8)} n=${String(info.count).padStart(3)} presetV=${info.presetVersion} customized=${info.customized} 判定 ${Object.entries(mix).map(([k, v]) => `${k}×${v}`).join(' ')}`)
}
if (issues.length) {
  line()
  line(`— 待补 ${issues.length} 项 —`)
  for (const i of issues) line(`  · ${i.id}${i.hint ? ` — ${i.hint}` : ''}`)
}
line()
line('下一步：node scripts/verify.mjs 取 A1/A2/A3；node scripts/preflight.mjs 看能不能给别人装。')
