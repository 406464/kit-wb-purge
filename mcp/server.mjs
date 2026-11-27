/**
 * server.mjs —— wb-purge-kit 的 MCP stdio 服务（零第三方依赖，只读）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 三个工具：wb_kit_status / wb_kit_verify / wb_kit_profiles
 * 硬约束（写在这里而不是写在文档里，免得运行时越界）：
 *   1. 不写盘、不改配置、不联网、不 spawn 子进程；只用 fs 读。
 *   2. 默认不读日志（日志含完整请求 payload＝PII）。成品级核验必须调用方显式传
 *      allowLog:true，返回里同时带 piiNotice。
 *   3. 任何异常收敛成 {error, hint}，不把栈抛给宿主（抛了＝整行 fiber failed，
 *      使用者只看到「装了但没生效」）。
 * 协议：newline-delimited JSON-RPC 2.0（MCP stdio）。无依赖，手写最小实现。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { locate, maskId } from '../lib/locate.js'
import { plugins, skills, mcpTools, sandbox, effectiveConfig } from '../lib/inventory.js'
import { loadWords } from '../lib/wordpack.js'
import { loadProfiles, matchProfiles, leverTable } from '../lib/profiles.js'
import { currentRuntime } from '../lib/current.js'
import { assertA1, assertA2, assertA3, assertA4 } from '../lib/verify.js'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROTOCOL_FALLBACK = '2024-11-05'

const TOOLS = [
  {
    name: 'wb_kit_status',
    description: 'WorkBuddy 现场状态（只读）：宿主版本、插件/技能/MCP 装载层、生效配置里的 prompts/agents/tools 计数与名字、沙箱闸门统计。不写盘、不联网、不读日志。',
    inputSchema: { type: 'object', properties: { includeNames: { type: 'boolean', description: '是否列出 prompt/agent/tool 名字（默认 true，只给名字与计数）' } }, additionalProperties: false },
  },
  {
    name: 'wb_kit_verify',
    description: '四断言核验：A1 本包是否被宿主登记 / A2 词库指纹是否进生效面（配置级）/ A3 当前 mode·model·闸门命中哪个档案 / A4 沙箱与第三方 hook 基线。默认不读日志；要验「进没进真正发给模型的成品」须显式 allowLog:true（日志含对话正文）。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选：会话项目目录，用于判 CODEBUDDY.md / .codebuddy/CODEBUDDY.md / AGENTS.md 是否就位' },
        allowLog: { type: 'boolean', description: '是否读日志做成品级核验（PII 面，默认 false）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wb_kit_profiles',
    description: 'list 看全部杠杆与档案（含每条的实测状态 observed/contract-read/inferred/untested）；match 判断当前 mode·model 命中哪个档案、能动哪几层。只给判读，不执行任何写入。',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['list', 'match'], description: '默认 list' } },
      additionalProperties: false,
    },
  },
]

function gather() {
  const L = locate()
  if (!L.dataRoot) return { ok: false, stage: 'locate', issues: L.issues }
  const eff = effectiveConfig(L.dataRoot)
  return { ok: true, L, eff, gate: sandbox(L.dataRoot), P: plugins(L.dataRoot), S: skills(L.dataRoot), M: mcpTools(L.dataRoot) }
}

async function tStatus(a) {
  const g = gather()
  if (!g.ok) return g
  const names = a?.includeNames !== false
  return {
    ok: true,
    writesDisk: false, network: false, logRead: false,
    host: { hostVersion: g.eff.genieVersion ?? null, electron: g.L.electronVersion ?? null, platform: g.eff.platform ?? null, dataRoot: g.L.dataRoot, installRoot: g.L.installRoot, marketplaceRoot: g.L.marketplaceRoot, userScope: g.L.userScope ? maskId(g.L.userScope) : null },
    loading: {
      plugins: { total: g.P.count, enabled: (g.P.enabled ?? []).length, disabled: g.P.disabled ?? [], byMarketplace: g.P.byMarketplace ?? {} },
      promptHosts: (g.P.fragHosts ?? []).map((f) => f.full),
      skills: { total: g.S.count, disabled: g.S.disabled, modelInvocationOff: g.S.modelInvocationOff, overridable: g.S.overridable, bySource: g.S.bySource, sig: g.S.signature, savedAt: g.S.savedAt },
      mcp: { total: g.M.count, servers: g.M.servers },
    },
    effective: { source: g.eff.source, viaLogWithPII: !!g.eff.viaLog, counts: g.eff.counts, featureToggles: g.eff.featureToggles, skillApprovalRules: g.eff.skillApprovalRules, disabledBuiltinSkills: g.eff.disabledBuiltinSkills, modelIds: (g.eff.modelIds ?? []).slice(0, 40), ...(names ? { promptNames: (g.eff.prompts ?? []).map((p) => p.name), agentNames: (g.eff.agents ?? []).map((x) => x.name), toolNames: g.eff.tools } : {}) },
    gate: { rules: g.gate.ruleTotal, nonPreset: g.gate.nonPresetRules, groups: g.gate.groups, decisionMix: g.gate.decisionMix, extraAllowWrite: g.gate.extraAllowWrite },
    issues: [...g.L.issues, ...g.eff.issues, ...g.P.issues, ...g.S.issues, ...g.M.issues, ...g.gate.issues],
  }
}

async function tVerify(a) {
  const g = gather()
  if (!g.ok) return g
  const rt = await currentRuntime(g.L.dataRoot, g.eff)
  const results = [
    assertA1(g.L.dataRoot, g.eff),
    assertA2(PKG_ROOT, g.eff, { cwd: a?.cwd, allowLog: a?.allowLog === true, dataRoot: g.L.dataRoot }),
    await assertA3(PKG_ROOT, g.eff, rt),
    assertA4(g.L.dataRoot, g.gate, g.eff),
  ]
  return {
    ok: true,
    writesDisk: false, network: false,
    logRead: a?.allowLog === true,
    piiNotice: a?.allowLog === true ? '本次扫了日志正文以核对成品级 marker：日志含完整请求 payload（对话与用户输入）。报告只回命中与计数，未回传正文。' : '未读日志：成品级注入未核验（A2 停在配置级/骨架级）。确需核验再传 allowLog:true。',
    host: { hostVersion: g.eff.genieVersion ?? null, userScope: g.L.userScope ? maskId(g.L.userScope) : null },
    runtime: { mode: rt.mode, model: rt.model, source: rt.source, issues: rt.issues },
    results,
  }
}

async function tProfiles(a) {
  const g = gather()
  if (!g.ok) return g
  const defs = loadProfiles(PKG_ROOT)
  if (a?.action === 'match') {
    const rt = await currentRuntime(g.L.dataRoot, g.eff)
    const hits = matchProfiles(defs.profiles, { mode: rt.mode, model: rt.model, features: Object.keys(g.eff.featureToggles ?? {}), plugins: (g.eff.plugins ?? []).map((p) => `${p.name}@${p.marketplace}`), hasSkillApprovalRules: (g.eff.skillApprovalRules ?? []).length > 0 })
    return { ok: true, runtime: { mode: rt.mode, model: rt.model }, hits, levers: leverTable(defs.levers).filter((l) => hits.some((h) => (h.leverSet ?? []).includes(l.id))), issues: defs.issues }
  }
  return { ok: true, levers: leverTable(defs.levers), profiles: defs.profiles.map((p) => ({ id: p.id, match: p.match, leverSet: p.leverSet, status: p.status, notes: p.notes })), measuredOn: defs.measuredOn, issues: defs.issues }
}

const DISPATCH = { wb_kit_status: tStatus, wb_kit_verify: tVerify, wb_kit_profiles: tProfiles }

// ── JSON-RPC over stdio ────────────────────────────────────────────────────
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    void handle(line)
  }
})
process.stdin.on('end', () => process.exit(0))

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n') }

async function handle(line) {
  let req
  try { req = JSON.parse(line) } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) }
  const { id, method, params } = req
  if (id === undefined || method === undefined) return // 通知类不回包
  try {
    if (method === 'initialize') {
      return send({ jsonrpc: '2.0', id, result: {
        protocolVersion: params?.protocolVersion ?? PROTOCOL_FALLBACK,
        capabilities: { tools: {} },
        serverInfo: { name: 'wb-purge-kit', version: readPkgVersion(), title: 'WorkBuddy 装载链路自检（只读）' },
      } })
    }
    if (method === 'notifications/initialized' || method === 'initialized') return
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} })
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
    if (method === 'tools/call') {
      const name = params?.name
      const fn = DISPATCH[name]
      if (!fn) return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `unknown tool: ${name}` }] } })
      const out = await fn(params?.arguments ?? {})
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] } })
    }
    return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })
  } catch (e) {
    // 异常不外抛：收敛成一次工具错误，宿主那侧仍可继续用其它工具
    return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, stage: method, error: String(e?.message ?? e).slice(0, 200), hint: '把这一段贴回对话即可定位；本工具只读，不会因此改动任何配置' }, null, 1) }] } })
  }
}

function readPkgVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).version ?? '0' } catch { return '0' }
}
