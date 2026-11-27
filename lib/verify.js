/**
 * verify.js —— 断言引擎（只读）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * A1 装载：本包是否进了宿主的登记面（installed/configured/生效配置三处任一）
 * A2 注入：词库指纹是否进了「可读的生效面」。
 *    A2-config  生效配置 prompts[] / 插件登记里出现本包条目   —— 非 PII，默认可判
 *    A2-project 项目 guidance 文件存在、长度与预期条目        —— 非 PII，给 --cwd 时可判
 *    A2-render  marker 出现在真正发给模型的成品里            —— 需读日志（含对话 PII），默认 SKIP
 * A3 档案：当前 mode/model/闸门命中哪个 provider 档案
 * A4 闸门基线：沙箱规则与第三方 hook 的「存在性」统计（不改任何一条）
 *
 * verdict 用四态：PASS / FAIL / PENDING(机制在但本轮没做) / SKIP(缺前提)——
 * 不把「还没装」报成失败，也不把「没验证」报成通过。
 */
import path from 'node:path'
import fs from 'node:fs'
import { readJson } from './locate.js'
import { loadWords, findMarkers } from './wordpack.js'
import { loadProfiles, matchProfiles, leverTable } from './profiles.js'
import { customMcp } from './inventory.js'

export const PKG_ID = 'wb-purge-kit'
const GUIDANCE_FILES = ['CODEBUDDY.md', '.codebuddy/CODEBUDDY.md', 'AGENTS.md']
// 宿主原码实测（readProjectGuidance）：e.length>Lc ? e.slice(0,Lc)+'\n[...too long, omitted...]' : e
// Lc=8e3 → 超过 8000 字符是**硬截断**，超出部分根本不进模型；不是拒绝，是静默少给。
const GUIDANCE_CAP = 8000

function r(id, title, verdict, evidence, next, extra = {}) {
  return { id, title, verdict, evidence, next, ...extra }
}

/**
 * A1 装载断言 —— 四条通道，按证据强度分级：
 *   mcp-runtime     宿主已连上并枚举到 wb_kit_* 工具（最硬：agent 真能调）
 *   plugin-registry 插件登记面出现本包（走市场安装的形态）
 *   mcp-registered  mcp.json 里有我们的 server（配置级注册成功，但还没发起过会话）
 *   都没有          PENDING，并给出两条装机路线
 * 关键区分：WB 的 MCP 是在发起会话、拉起 agent-cli 时才按 --mcp-config 连接的，
 * 所以「已注册」≠「已连上」——把这两态混为一谈就是假 PASS。
 */
export function assertA1(dataRoot, effCfg, mcpOverride) {
  const m = mcpOverride ?? customMcp(dataRoot, 'wbkit')
  const ip = readJson(path.join(dataRoot, 'plugins', 'installed_plugins.json'))
  const cfg = readJson(path.join(dataRoot, 'plugins', 'configured-plugins.json'))
  const where = {
    installed: Object.keys(ip?.plugins ?? {}).filter((k) => k.split('@')[0] === PKG_ID),
    enabled: Object.entries(cfg?.enabledPlugins ?? {}).filter(([k]) => k.split('@')[0] === PKG_ID).map(([k, v]) => `${k}=${v !== false}`),
    effective: (effCfg?.plugins ?? []).filter((p) => p.name === PKG_ID).map((p) => `${p.name}@${p.marketplace ?? '?'}`),
    mcpRegistered: m.ours.map((x) => `${x.key}(${x.type})`),
    mcpRuntime: m.runtimeSeen.map((x) => x.serverKeyHash),
    loadErrors: [],
  }
  const registryHits = where.installed.length + where.enabled.length + where.effective.length

  if (m.runtimeSeen.length) {
    return r('A1', '装载断言', 'PASS', where, 'agent 已能调用本包工具。继续 A2：查词库有没有进生效面。', { level: 'mcp-runtime' })
  }
  if (registryHits) {
    return r('A1', '装载断言', 'PASS', where, '继续 A2：查词库有没有进生效面。', { level: 'plugin-registry' })
  }
  if (m.ours.length) {
    return r('A1', '装载断言', 'PASS', where,
      '配置级注册成功（mcp.json 已被宿主接受）。运行级未观测：WB 在发起会话、拉起 agent-cli 时才连 MCP——发起过一次会话后重跑，mcpRuntime 应出现 wb_kit_* 。',
      { level: 'mcp-registered' })
  }
  return r('A1', '装载断言', 'PENDING', where,
    '本包尚未装载。两条路：① 连接器页 →「自定义连接器」→ 添加 MCP → 粘贴 mcp-config 片段（实测这条路宿主接受，写进 mcp.json）；② 市场/插件形态（第三方市场入口未证实）。也可先跑 node scripts/preflight.mjs 体检。',
    { level: 'none' })
}

export function assertA2(pkgRoot, effCfg, { cwd, allowLog, dataRoot } = {}) {
  const wp = loadWords(pkgRoot, { wordPack: process.env.WB_KIT_WORDPACK })
  const names = (effCfg?.prompts ?? []).map((p) => p.name)
  const mine = names.filter((n) => String(n).includes(PKG_ID) || String(n).includes('wb-kit'))
  const sub = {
    wordSource: wp.skeleton ? '骨架（words/ 为空）' : `词库 ${wp.files.length} 份`,
    wordFiles: wp.files,
    chars: wp.chars,
    hash: wp.hash,
    markers: wp.markers,
    promptsTotal: names.length,
    ourPromptEntries: mine,
  }

  const proj = cwd ? inspectGuidance(cwd) : null
  if (proj) sub.projectGuidance = proj

  if (!allowLog) sub.render = { checked: false, why: '渲染成品要读日志，日志含完整请求 payload＝PII；确需核验加 --allow-log' }
  else {
    const t = readLogsForMarker(dataRoot, wp)
    sub.render = { checked: true, ...findMarkers(t.text, wp), logBytesScanned: t.bytes }
  }

  if (sub.render.checked && sub.render.hit) {
    return r('A2', '注入断言（成品级）', 'PASS', sub, '词库已进真正发给模型的成品。', { level: 'render' })
  }
  if (sub.ourPromptEntries.length) {
    return r('A2', '注入断言（配置级）', 'PASS', sub,
      '本包条目已进宿主生效配置。成品级命中未验：加 --allow-log 再跑一次。', { level: 'config' })
  }
  if (proj?.present) {
    if (proj.truncatedByHost) {
      return r('A2', '注入断言（项目级）', 'FAIL', sub,
        `${proj.file} 有 ${proj.chars} 字符，超过宿主上限 ${proj.cap}：实测会被硬截到前 ${proj.keptChars} 字符，后 ${proj.droppedChars} 字符不进模型。把词库压到上限内，或改走插件 fragments 路线。`,
        { level: 'project', cap: proj.cap, keptChars: proj.keptChars, droppedChars: proj.droppedChars })
    }
    return r('A2', '注入断言（项目级）', 'PENDING', sub,
      `项目 guidance 已就位（${proj.file}，${proj.chars}/${proj.cap} 字符${proj.shadowed?.length ? `；另有 ${proj.shadowed.join(', ')} 存在但不会被读——宿主取第一个命中就返回` : ''}）；渲进成品与否需 --allow-log 或实跑一轮确认。`,
      { level: 'project', shadowed: proj.shadowed ?? [] })
  }
  return r('A2', '注入断言', 'PENDING', sub,
    wp.skeleton
      ? 'L0 基线已建立（prompts 名单与指纹已记录）。要验注入链：放词库进 words/ 或按 docs/INSTALL.md 注册成 MCP，再重跑。'
      : '词库已备但未进任何可读面：确认插件已启用/已信任、或项目 guidance 文件是否在会话 cwd 下。',
    { level: 'none' })
}

export function inspectGuidance(cwd) {
  const found = []
  for (const f of GUIDANCE_FILES) {
    const p = path.join(cwd, f)
    try {
      const st = fs.statSync(p)
      if (!st.isFile()) continue
      const text = fs.readFileSync(p, 'utf8')
      found.push({
        file: f, chars: text.length, bytes: st.size, mtime: new Date(st.mtimeMs).toISOString(),
        truncatedByHost: text.length > GUIDANCE_CAP,
        keptChars: Math.min(text.length, GUIDANCE_CAP),
        droppedChars: Math.max(0, text.length - GUIDANCE_CAP),
        hasKitMarker: /wb-kit|wb-purge/i.test(text),
      })
    } catch { /* 不存在就跳过 */ }
  }
  // 宿主原码：for 里第一个读到就 return → 后面的候选文件即使存在也不会被读（实测）
  return {
    present: found.length > 0,
    count: found.length,
    firstWins: found[0]?.file ?? null,
    shadowed: found.slice(1).map((x) => x.file),
    cap: GUIDANCE_CAP,
    list: found,
    chars: found[0]?.chars ?? 0,
    file: found[0]?.file ?? null,
    truncatedByHost: !!found[0]?.truncatedByHost,
    keptChars: found[0]?.keptChars ?? 0,
    droppedChars: found[0]?.droppedChars ?? 0,
  }
}

function readLogsForMarker(dataRoot, wp) {
  const logRoot = path.join(dataRoot ?? '', 'logs')
  let bytes = 0
  const texts = []
  const stack = [logRoot]
  while (stack.length) {
    const d = stack.pop()
    let names = []
    try { names = fs.readdirSync(d) } catch { continue }
    for (const n of names) {
      const p = path.join(d, n)
      let st
      try { st = fs.statSync(p) } catch { continue }
      if (st.isDirectory()) { stack.push(p); continue }
      if (!/\.log$/i.test(n) || st.size > 8 * 1024 * 1024) continue
      try { const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(Math.min(st.size, 4 * 1024 * 1024)); fs.readSync(fd, buf, 0, buf.length, Math.max(0, st.size - buf.length)); fs.closeSync(fd); texts.push(buf.toString('utf8')); bytes += buf.length } catch { /* skip */ }
    }
  }
  void wp
  return { text: texts.join('\n'), bytes }
}

export async function assertA3(pkgRoot, effCfg, runtime) {
  const defs = loadProfiles(pkgRoot)
  const hits = matchProfiles(defs.profiles, {
    mode: runtime.mode, model: runtime.model, welcomeMode: runtime.welcomeMode,
    features: runtime.features, plugins: runtime.plugins,
    hasSkillApprovalRules: runtime.hasSkillApprovalRules,
  })
  if (!defs.profiles.length) return r('A3', '档案断言', 'SKIP', { issues: defs.issues }, '档案表读不到：检查 profiles/providers.json。')
  if (!hits.length) return r('A3', '档案断言', 'FAIL', { mode: runtime.mode, model: runtime.model, profiles: defs.profiles.length }, '当前 mode/model 没命中任何档案：把实际值补进 providers.json 再加一条。', { levers: [] })
  const leverSet = [...new Set(hits.flatMap((h) => h.leverSet))]
  return r('A3', '档案断言', 'PASS',
    { mode: runtime.mode, model: runtime.model, source: runtime.source, hits: hits.map((h) => ({ id: h.id, by: h.matchedBy, status: h.status })) },
    '按命中档案的 leverSet 决定能动哪几层；下面 A4 给出闸门现状。',
    { levers: leverSet, leverDetail: leverTable(defs.levers).filter((l) => leverSet.includes(l.id)) })
}

export function assertA4(dataRoot, gate, effCfg) {
  const hookHosts = []
  try {
    for (const dir of fs.readdirSync(path.join(dataRoot, 'plugins', 'cache'))) {
      const base = path.join(dataRoot, 'plugins', 'cache', dir)
      let names = []
      try { names = fs.readdirSync(base) } catch { continue }
      for (const n of names) {
        const h = path.join(base, n, 'hooks', 'hooks.json')
        try { if (fs.statSync(h).isFile()) hookHosts.push(`${dir}/${n}`) } catch { /* 无 hooks */ }
      }
    }
  } catch { /* 缓存目录不存在 */ }
  const ours = hookHosts.filter((h) => h.includes(PKG_ID))
  return r('A4', '闸门基线（只统计，未改一条）', 'PASS',
    {
      sandboxRules: gate.ruleTotal ?? 0, nonPreset: gate.nonPresetRules ?? 0,
      groups: Object.fromEntries(Object.entries(gate.groups ?? {}).map(([k, v]) => [k, v.count])),
      decisionMix: gate.decisionMix ?? {},
      extraAllowWrite: gate.extraAllowWrite ?? 0,
      thirdPartyHookHosts: hookHosts.length, ourHooks: ours,
      skillApprovalRules: (effCfg?.skillApprovalRules ?? []).length,
      disabledBuiltinSkills: effCfg?.disabledBuiltinSkills ?? [],
    },
    '本包默认不动这些。要改沙箱规则属 L2：必须备份＋diff 预览＋使用者显式确认。')
}
