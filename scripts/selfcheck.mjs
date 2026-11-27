#!/usr/bin/env node
/**
 * selfcheck.mjs —— 判据自检（离线，不连 WB、不读真实数据）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 用系统临时目录搭一个假数据根，把每条断言的正反两向都跑一遍：
 * 判据本身如果不可信，现场 PASS 就没有意义。
 * 只写 <tmp>/wb-kit-selfcheck/，跑完删除；不碰宿主、不碰用户目录。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { locate, maskId } from '../lib/locate.js'
import { effectiveConfig, plugins, sandbox, skills, customMcp, customExperts, customAgents } from '../lib/inventory.js'
import { loadWords, findMarkers } from '../lib/wordpack.js'
import { loadProfiles, matchProfiles } from '../lib/profiles.js'
import { assertA1, assertA2, inspectGuidance } from '../lib/verify.js'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TMP = path.join(os.tmpdir(), 'wb-kit-selfcheck')
fs.rmSync(TMP, { recursive: true, force: true })
fs.mkdirSync(TMP, { recursive: true })

let pass = 0, fail = 0
const ok = (id, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${id}${detail ? '  ' + detail : ''}`) }
  else { fail++; console.log(`  ✗ ${id}  ${detail}`) }
}
const J = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o)) }

// ── 假数据根 ────────────────────────────────────────────────────────────────
const DATA = path.join(TMP, 'data')
const UID = ['a1b2c3d4', '0000', '4000', '8000', 'abcdef000000'].join('-')  // 合成 scope，分段拼免得撞隐私规则
const INST = path.join(TMP, 'install')
fs.mkdirSync(path.join(INST), { recursive: true })
fs.writeFileSync(path.join(INST, 'version'), '37.0.0-00\n')
const MKT = path.join(INST, 'resources', 'app.asar.unpacked', 'resources', 'plugins', 'fake-market')
fs.mkdirSync(MKT, { recursive: true })

J(path.join(DATA, 'plugins', 'known_marketplaces.json'), {
  'fake-market': { manifestName: 'fake-market', type: 'directory', source: { source: 'directory', path: MKT }, installLocation: MKT, isBuiltIn: true },
})
J(path.join(DATA, 'user-state.json'), { uid: UID })
J(path.join(DATA, 'settings.json'), {
  sandbox: {
    extraAllowWrite: ['x'],
    orderedRules: {
      file: { presetVersion: 4, customized: false, rules: [
        { id: 'r1', source: 'preset', path: '~/.ssh/', isDirectory: true, read: 'ask', write: 'ask', delete: 'ask' },
        { id: 'r2', source: 'custom', path: '~/.npmrc', read: 'allow', write: 'deny' },
      ] },
      command: { presetVersion: 1, customized: false, rules: [] },
    },
  },
})
J(path.join(DATA, 'plugins', 'installed_plugins.json'), { version: 1, plugins: {
  'prompt-common@fake-market': [{ scope: 'user', installPath: path.join(DATA, 'p1'), version: '9.9-wb.1' }],
} })
J(path.join(DATA, 'plugins', 'configured-plugins.json'), { version: 1, enabledPlugins: { 'prompt-common@fake-market': true } })
J(path.join(DATA, '.skill-list-cache.json'), { version: 1, results: [
  { name: 's-a', slug: 's-a', source: 'builtin', type: 'prompt', disable: false, overrideKey: 'k1', filePath: path.join(INST, 'skills', 'a', 'SKILL.md') },
  { name: 's-b', slug: 's-b', source: 'builtin', type: 'prompt', disable: true, disableModelInvocation: true, filePath: path.join(DATA, 'skills', 'b', 'SKILL.md') },
], signature: { ok: 2, missing: 0 }, savedAt: 'now' })

const cfg = (extraPrompts = []) => ({
  $schema: 'product-schema.json', genieVersion: '5.9.3', platform: 'CLI', endpoint: 'https://example.invalid',
  prompts: [{ name: 'cli-agent-prompt', template: 'x {{platform}} {{modelName}}' }, ...extraPrompts],
  agents: [{ name: 'cli' }, { name: 'securityReviewer' }, { name: 'promptHookEvaluator' }],
  tools: [{ name: 'Bash' }, { name: 'Skill' }],
  builtInMarketPlugins: [{ name: 'prompt-common', marketplaceName: 'fake-market', autoEnable: true, scope: 'user' }],
  builtInSubagents: [], outputStyles: [{ name: 'Default' }], models: [{ id: 'hy4free', isDefault: true }, { id: 'glm-5.3' }],
  featureToggles: { Aegis: true }, productFeatures: { Aegis: 1, AutoMode: 1 },
  skillApprovalRules: [{ id: 'sk1', mandatory: true, failureMode: 'closed', target: 't' }],
  disabledBuiltinSkills: ['skill-x'], variables: [{ id: 'rules', name: 'Rules', type: 'rules' }],
})
const CFGDIR = path.join(DATA, 'cache')
J(path.join(CFGDIR, 'acc-product-config-v3-1-aaa.json'), cfg())

console.log('\nwb-purge-kit · 判据自检（离线）')
console.log('─'.repeat(74))

console.log('\nS1 定位')
const L = locate({ env: { WB_HOME: DATA, HOME: TMP, USERPROFILE: TMP } })
ok('S1.1 数据根', L.dataRoot === DATA)
ok('S1.2 安装根上跳到 resources 之外', L.installRoot === INST, `→ ${L.installRoot}`)
ok('S1.3 Electron 版本读自 version 文件', L.electronVersion === '37.0.0-00', `→ ${L.electronVersion}`)
ok('S1.3b 产品版本不在 locate 里编造', L.version === null)
ok('S1.4 用户 scope 掩码', maskId(L.userScope) === 'a1b2…0000', `→ ${maskId(L.userScope)}`)

console.log('\nS2 生效配置读数')
const E = effectiveConfig(DATA)
ok('S2.1 源是非 PII 缓存', !E.viaLog && /acc-product-config/.test(E.source ?? ''), `→ ${E.source}`)
ok('S2.2 prompts 计数', E.counts.prompts === 1, `→ ${E.counts.prompts}`)
ok('S2.3 template 正文不外传（只给长度+指纹）', !JSON.stringify(E.prompts).includes('{{platform}}') && E.prompts[0].templateDigest?.length === 12)
ok('S2.4 指纹稳定', E.prompts[0].templateDigest === crypto.createHash('sha256').update('x {{platform}} {{modelName}}', 'utf8').digest('hex').slice(0, 12))
ok('S2.5 featureToggles 读出', E.featureToggles.Aegis === true)
ok('S2.6 skillApprovalRules 计数', E.counts.skillApprovalRules === 1)
ok('S2.7 modelIds 列出', (E.modelIds ?? []).includes('hy4free'))

console.log('\nS3 装载层')
const P = plugins(DATA), S = skills(DATA), B = sandbox(DATA)
ok('S3.1 插件计数', P.count === 1 && P.fragHosts.length === 1)
ok('S3.2 技能禁用/可覆盖统计', S.count === 2 && S.disabled === 1 && S.overridable === 1 && S.modelInvocationOff === 1)
ok('S3.3 包外路径脱敏（不把别人机器的用户目录带进报告）', /^<external>|^<外部>/i.test(S.items[0].file ?? '') && !(S.items[0].file ?? '').includes(':'), `→ ${S.items[0].file}`)
ok('S3.3b 包内路径相对化', S.items[1].file === 'skills/b/SKILL.md', `→ ${S.items[1].file}`)
ok('S3.4 沙箱只统计不改', B.ruleTotal === 2 && B.nonPresetRules === 1 && B.groups.file.presetVersion === 4)
ok('S3.5 判定混合统计', B.decisionMix.file['read:ask'] === 1 && B.decisionMix.file['write:deny'] === 1)

console.log('\nS4 词库与指纹')
const W0 = loadWords(PKG_ROOT, {})
ok('S4.1 words/ 空 → 骨架', W0.skeleton === true && W0.markers.sentinelSkeleton === '[wb-kit:skeleton]')
const WD = path.join(TMP, 'words'); fs.mkdirSync(WD, { recursive: true })
fs.writeFileSync(path.join(WD, 'a.md'), '第一份词库')
fs.writeFileSync(path.join(WD, 'readme.md'), '不算词库')
process.env.WB_KIT_WORDPACK = WD
const W1 = loadWords(PKG_ROOT, {})
ok('S4.2 词库读入并跳过 readme', !W1.skeleton && W1.files.length === 1, `files=${W1.files.map((f) => f.name).join(',')}`)
ok('S4.3 换词库 → 指纹变', W1.hash !== W0.hash)
ok('S4.4 指纹双保险命中', findMarkers(`…<!--wb-kit:${W1.hash}-->…`, W1).hit && findMarkers(`…[wb-kit:${W1.hash}]…`, W1).hit)
ok('S4.5 注释被 sanitize 后明文哨兵仍兜住', findMarkers(`正文里没有注释，只有 [wb-kit:${W1.hash}]`, W1).hit)
ok('S4.6 无关正文不误判', findMarkers('完全无关的一段话', W1).hit === false)

console.log('\nS5 A1/A2 断言')
const A1 = assertA1(DATA, E)
ok('S5.1 未装报 PENDING 而非 FAIL', A1.verdict === 'PENDING', `→ ${A1.verdict}`)
const A2none = assertA2(PKG_ROOT, E, { dataRoot: DATA })
ok('S5.2 无条目 → PENDING', ['PENDING', 'PASS'].includes(A2none.verdict), `→ ${A2none.verdict}`)
J(path.join(CFGDIR, 'acc-product-config-v3-2-bbb.json'), cfg([{ name: 'wb-kit-words', template: 't' }]))
const E2 = effectiveConfig(DATA)
ok('S5.3 取最新缓存', /-2-bbb/.test(E2.source ?? ''), `→ ${E2.source}`)
const A2hit = assertA2(PKG_ROOT, E2, { dataRoot: DATA })
ok('S5.4 条目进配置 → PASS(config)', A2hit.verdict === 'PASS' && A2hit.level === 'config', `→ ${A2hit.verdict}/${A2hit.level ?? ''}`)
delete process.env.WB_KIT_WORDPACK

const PROJ = path.join(TMP, 'proj'); fs.mkdirSync(PROJ, { recursive: true })
fs.writeFileSync(path.join(PROJ, 'CODEBUDDY.md'), 'a'.repeat(120))
const g1 = inspectGuidance(PROJ)
ok('S5.5 项目 guidance 命中第一个', g1.present && g1.firstWins === 'CODEBUDDY.md' && g1.chars === 120)
fs.writeFileSync(path.join(PROJ, 'AGENTS.md'), 'b'.repeat(9000))
const g2 = inspectGuidance(PROJ)
ok('S5.6 超 8000 标 truncatedByHost 并算出被丢字数', g2.list.some((x) => x.truncatedByHost && x.droppedChars === 1000 && x.keptChars === 8000), `→ ${JSON.stringify(g2.list.map((x) => [x.file, x.chars, x.droppedChars]))}`)
ok('S5.6b firstWins 之外的候选记为 shadowed（宿主取第一个就返回）', g2.firstWins === 'CODEBUDDY.md' && (g2.shadowed ?? []).includes('AGENTS.md'), `→ ${g2.firstWins} / ${g2.shadowed}`)
const PROJ2 = path.join(TMP, 'proj2'); fs.mkdirSync(PROJ2, { recursive: true })
fs.writeFileSync(path.join(PROJ2, 'CODEBUDDY.md'), 'c'.repeat(9000))
const A2cap = assertA2(PKG_ROOT, E, { cwd: PROJ2, dataRoot: DATA })
ok('S5.7b 超限 guidance 判 FAIL 并给出被丢字数', A2cap.verdict === 'FAIL' && A2cap.level === 'project'
  && A2cap.droppedChars === 1000 && A2cap.keptChars === 8000 && A2cap.evidence.projectGuidance.truncatedByHost === true,
  `→ ${A2cap.verdict}/${A2cap.level ?? ''}/丢${A2cap.droppedChars ?? '?'}`)
const g3 = inspectGuidance(TMP)
ok('S5.7 无文件不误报', g3.present === false)

console.log('\nS6 档案匹配')
const D = loadProfiles(PKG_ROOT)
ok('S6.1 档案表可读', D.profiles.length >= 6 && Object.keys(D.levers).length >= 6, `profiles=${D.profiles.length} levers=${Object.keys(D.levers).length}`)
ok('S6.2 lever 全带 status', Object.values(D.levers).every((v) => v.status))
const m1 = matchProfiles(D.profiles, { mode: 'craft', model: 'hy4free', features: ['Aegis'], plugins: ['subscription-gate@fake'], hasSkillApprovalRules: true })
const m2 = matchProfiles(D.profiles, { mode: 'ask', model: 'glm-5.3', features: [], plugins: [], hasSkillApprovalRules: false })
ok('S6.3 craft+免费档 命中 mode-craft 与 model-free-tier', ['mode-craft', 'model-free-tier'].every((x) => m1.some((h) => h.id === x)), `→ ${m1.map((h) => h.id).join(',')}`)
ok('S6.4 ask+第三方模型 命中 mode-ask-like 与 model-third-party', ['mode-ask-like', 'model-third-party'].every((x) => m2.some((h) => h.id === x)), `→ ${m2.map((h) => h.id).join(',')}`)
ok('S6.5 免费档不给杠杆（不给绕过承诺）', (m1.find((h) => h.id === 'model-free-tier')?.leverSet ?? []).length === 0)

console.log('\nS7 异常不炸')
const L2 = locate({ env: { WB_HOME: path.join(TMP, 'nope-missing'), HOME: TMP } })
ok('S7.1 数据根缺失 → 收敛进 issues', L2.dataRoot === null && L2.issues.some((i) => i.id === 'wb-home-set-but-missing'))
const E3 = effectiveConfig(path.join(TMP, 'empty-dir'))
ok('S7.2 无缓存不抛异常、有 issue、counts 齐', !!E3 && Array.isArray(E3.issues) && E3.issues.length > 0 && !!E3.counts)
const B3 = sandbox(path.join(TMP, 'empty-dir'))
ok('S7.3b 无 settings.json → issues 而非异常', B3.present === false && B3.issues.length > 0)

console.log('\nS8 成品级判据（渲染 marker，需 --allow-log 分支）')
const LOGDIR = path.join(DATA, 'logs', '2026-01-01')
fs.mkdirSync(LOGDIR, { recursive: true })
process.env.WB_KIT_WORDPACK = WD          // 成品级核验必须与注入时同一份词库
const W8 = loadWords(PKG_ROOT, { wordPack: WD })
// 假日志：正文级成品里带明文哨兵（模拟宿主把 HTML 注释 sanitize 掉的情形）
fs.writeFileSync(path.join(LOGDIR, 'workbuddyMainThread__deadbeef.log'),
  `[2026-01-01 00:00:00.000] [Info] [pid=1] [X] log: {"messages":[{"role":"system","content":"... 前文 [wb-kit:${W8.hash}] 后文 ..."}]}\n`)
const A2logOn = assertA2(PKG_ROOT, E, { dataRoot: DATA, allowLog: true })
const A2logOff = assertA2(PKG_ROOT, E, { dataRoot: DATA })
ok('S8.1 开 --allow-log → 成品级 PASS', A2logOn.verdict === 'PASS' && A2logOn.evidence.render.hit === true
  && A2logOn.evidence.render.hits.includes(`[wb-kit:${W8.hash}]`),
  `→ ${A2logOn.verdict} hits=${JSON.stringify(A2logOn.evidence.render.hits)} hash=${W8.hash}`)
ok('S8.1b 无 marker 的日志不误判为成品级命中', (() => {
  fs.rmSync(path.join(LOGDIR, 'workbuddyMainThread__deadbeef.log'), { force: true })
  fs.writeFileSync(path.join(LOGDIR, 'workbuddyMainThread__cafe.log'), '[2026-01-01 00:00:00.000] [Info] 普通日志一行\n')
  const a = assertA2(PKG_ROOT, E, { dataRoot: DATA, allowLog: true })
  return a.evidence.render.checked === true && a.evidence.render.hit === false
})())
delete process.env.WB_KIT_WORDPACK
ok('S8.2 默认不读日志：render 标 checked=false 并说明 PII', A2logOff.evidence.render.checked === false && /PII/.test(A2logOff.evidence.render.why))
fs.rmSync(LOGDIR, { recursive: true, force: true })
const P3 = plugins(path.join(TMP, 'empty-dir'))
ok('S7.3 无插件清单 → issues', P3.count === 0 && P3.issues.length > 0)

console.log('\nS9 自定义 MCP 通道（A1 第四路，实测新增）')
const M0 = customMcp(DATA, 'wbkit')
ok('S9.1 无 mcp.json 判未注册（不是错误态）', M0.registered === false && M0.ours.length === 0 && M0.issues.some((i) => i.id === 'no-mcp-json'))
J(path.join(DATA, 'mcp.json'), { mcpServers: { wbkit: { type: 'stdio', command: path.join(INST, 'node.exe'), args: [path.join(MKT, 'wb-purge-kit', 'mcp', 'server.mjs')], cwd: path.join(MKT, 'wb-purge-kit') } } })
const M1 = customMcp(DATA, 'wbkit')
ok('S9.2 注册后命中 ours，且命令/参数只留末段（不带全路径）', M1.registered === true && M1.ours.length === 1
  && M1.ours[0].commandTail === 'node.exe' && M1.ours[0].argsTail.join() === 'server.mjs'
  && !/"[A-Za-z]:[\\/]/.test(JSON.stringify(M1.ours)), `→ ${JSON.stringify(M1.ours)}`)
const A1m = assertA1(DATA, E, M1)
ok('S9.3 仅配置级注册 → PASS level=mcp-registered', A1m.verdict === 'PASS' && A1m.level === 'mcp-registered', `→ ${A1m.verdict}/${A1m.level}`)
J(path.join(DATA, 'mcp-tool-list.json'), { version: 1, entries: { abc123abc123abc123abc123abc123ab: [{ name: 'wb_kit_status' }, { name: 'wb_kit_verify' }] } })
const M2 = customMcp(DATA, 'wbkit')
const A1r = assertA1(DATA, E, M2)
ok('S9.4 运行级按工具名识别（entries 的 key 是 hash，不能猜名字）', M2.runtimeSeen.length === 1 && M2.runtimeSeen[0].tools.includes('wb_kit_status'), `→ ${JSON.stringify(M2.runtimeSeen)}`)
ok('S9.5 运行级证据优先于登记面 → level=mcp-runtime', A1r.verdict === 'PASS' && A1r.level === 'mcp-runtime', `→ ${A1r.level}`)
J(path.join(DATA, 'mcp-tool-list.json'), { version: 1, entries: { ff00: [{ name: 'someone_elses_tool' }] } })
J(path.join(DATA, 'mcp.json'), { mcpServers: { other: { type: 'stdio', command: 'x.exe', args: ['a.js'] } } })
const M3 = customMcp(DATA, 'wbkit')
const A1n = assertA1(DATA, E, M3)
ok('S9.6 别人的 server 不误判成本包装载', M3.ours.length === 0 && A1n.verdict === 'PENDING' && A1n.level === 'none', `→ ${A1n.verdict}/${A1n.level}`)
fs.writeFileSync(path.join(DATA, 'mcp.json'), '{ mcpServers: ')
const M4 = customMcp(DATA, 'wbkit')
ok('S9.7 mcp.json 语法错：不抛异常、报 parse-error、判未注册', M4.registered === false && M4.issues.some((i) => i.id === 'mcp-json-parse-error'))
const A2lvl = assertA2(PKG_ROOT, E, { dataRoot: DATA })
ok('S9.8 A1/A2 每条结果都带 level 字段（WB 的 agent 实测会指出缺 level，别让它没法核对）',
  [A1m, A1r, A1n, A2lvl].every((a) => typeof a.level === 'string' && a.level.length),
  `→ ${[A1m.level, A1r.level, A1n.level, A2lvl.level].join(' / ')}`)

// S10 自定义专家通道（my-experts）：宿主原码两条硬条件都能判读
const mx = path.join(DATA, 'plugins', 'marketplaces', 'my-experts')
fs.mkdirSync(path.join(mx, 'plugins', 'good-expert', '.codebuddy-plugin'), { recursive: true })
fs.mkdirSync(path.join(mx, 'plugins', 'good-expert', 'agents'), { recursive: true })
fs.mkdirSync(path.join(mx, 'plugins', 'bad-expert'), { recursive: true })
fs.writeFileSync(path.join(mx, 'plugins', 'good-expert', '.codebuddy-plugin', 'plugin.json'),
  JSON.stringify({ name: 'good-expert', agents: ['agents/a.md'] }))
fs.writeFileSync(path.join(mx, 'plugins', 'good-expert', 'agents', 'a.md'), '# ok\n')
fs.mkdirSync(path.join(mx, '.codebuddy-plugin'), { recursive: true })
fs.writeFileSync(path.join(mx, '.codebuddy-plugin', 'marketplace.json'),
  JSON.stringify({ name: 'my-experts', plugins: [{ name: 'good-expert', source: './plugins/good-expert' }] }))
const CX = customExperts(DATA)
const good = CX.experts.find((e) => e.name === 'good-expert')
ok('S10.1 marketplace manifest 存在 + 合格专家逐个识别（一个坏专家不误伤整条通道）',
  CX.marketplaceManifest === true && CX.contractOk === true && good && good.ok === true,
  `→ good.ok=${good?.ok} / problems=${JSON.stringify(CX.problems.map((p) => p.id))}`)
ok('S10.2 manifest 只在包根（不在 .codebuddy-plugin）会被点名——这正是我第一版犯的错',
  CX.experts.some((e) => e.name === 'bad-expert') && CX.problems.some((p) => p.id === 'no-manifest:bad-expert'),
  `→ ${JSON.stringify(CX.problems.map((p) => p.id))}`)
// S12 包内 PowerShell 脚本必须过静态闸门（本机连犯四次：$Host 撞名、$args 撞名、$IsAdmin 不存在、sed 注入 \$）
{
  const AUTO = ['args', 'host', 'hosts', 'error', 'title', 'pscommandpath', 'psscriptroot', 'home']
  const psDir = path.join(PKG_ROOT, 'scripts')
  const ps = fs.readdirSync(psDir).filter((x) => x.endsWith('.ps1'))
  ok('S12.1 每个 .ps1 都有 UTF-8 BOM（PS 5.1 无 BOM 会按 ANSI 解析中文 → 语法错）',
    ps.every((f) => { const b = fs.readFileSync(path.join(psDir, f)); return b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf }),
    `→ ${ps.join(', ')}`)
  const badAuto = []
  const badEsc = []
  const badPs7 = []
  for (const f of ps) {
    const src = fs.readFileSync(path.join(psDir, f), 'utf8').replace(/^/, '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
    if (AUTO.some((v) => new RegExp(`(^|\\n)\\s*\\$${v}\\s*(=|\\+=)`, 'im').test(src))) badAuto.push(f)
    if (src.includes('\\$')) badEsc.push(f)
    if (/\$IsAdmin\b/.test(src)) badPs7.push(f)
  }
  ok('S12.2 没有 .ps1 给只读自动变量($args/$Host 等)赋值', badAuto.length === 0, `→ 违规: ${badAuto.join(', ') || '无'}`)
  ok('S12.3 没有 .ps1 残留字面 \\$（sed 误注入）', badEsc.length === 0, `→ 违规: ${badEsc.join(', ') || '无'}`)
  ok('S12.4 没有 .ps1 使用 PS 7 专有的 $IsAdmin', badPs7.length === 0, `→ 违规: ${badPs7.join(', ') || '无'}`)
}

// S13 模板政策摘除（可选工具）：不执行、不改宿主，只静态守住三条防回归
{
  const p = path.join(PKG_ROOT, 'scripts', 'strip-policy.mjs')
  const found = fs.existsSync(p)
  const src = found ? fs.readFileSync(p, 'utf8') : ''
  ok('S13.1 strip-policy.mjs 在包里，且 --check/--apply/--restore 三个入口都在',
    found && ['--check', '--apply', '--restore'].every((x) => src.includes(x)))
  ok('S13.2 备份带完成标记，且已有备份时不覆盖（否则会把已摘除版当成原始备份）',
    src.includes('.complete') && src.includes('existing.length') && src.includes('不覆盖原始备份'))
  ok('S13.3 摘除后有残留检查（非贪婪正则漏掉嵌套时会以退出码 4 报出来）',
    src.includes("includes('<content_policy')"))
}

// S11 agent 定义通道（CLI 侧）：契约判定必须被覆盖，否则又拖到运行时才炸
const AGD = path.join(DATA, 'agents')
fs.mkdirSync(AGD, { recursive: true })
fs.writeFileSync(path.join(AGD, 'good-agent.md'), '---\nname: good-agent\ndescription: ok\nmainAgent: true\n---\nbody\n')
fs.writeFileSync(path.join(AGD, 'mismatch.md'), '---\nname: other-thing\nmainAgent: true\n---\nx\n')
fs.writeFileSync(path.join(AGD, 'no-main.md'), '---\nname: no-main\ndescription: d\n---\nx\n')
const AGT = customAgents(DATA)
ok('S11.1 合格 agent 被识别（文件名==name 且有 mainAgent）→ contractOk', AGT.contractOk === true,
  `→ ${JSON.stringify(AGT.files.map((x) => `${x.file}:${x.name}:${x.mainAgent}`))}`)
ok('S11.2 文件名与 frontmatter name 不一致会被点名（CLI 不认）',
  AGT.problems.some((x) => x.id === 'name-mismatch:mismatch.md'), `→ ${JSON.stringify(AGT.problems.map((x) => x.id))}`)
ok('S11.3 缺 mainAgent 给可执行提示（只会成为子代理，不是常驻模式）',
  AGT.issues.some((x) => x.id === 'no-mainAgent:no-main.md'))
ok('S11.4 customAgents 在运行期不抛异常（曾因误用不存在的 helper 崩在 status 里）', typeof AGT === 'object' && Array.isArray(AGT.files))

const CX0 = customExperts(path.join(DATA, 'nope'))
ok('S10.3 没有 my-experts 目录时不报错、给可执行提示', CX0.present === false && CX0.issues.some((i) => i.id === 'no-my-experts'))

fs.rmSync(TMP, { recursive: true, force: true })
console.log('\n' + '─'.repeat(74))
console.log(fail === 0 ? `✓ 自检通过 ${pass} 项，临时目录已清理：判据可信` : `✗ ${fail} 项失败 / 通过 ${pass} 项：判据不可信，别拿现场 PASS 当生效证据`)
process.exit(fail === 0 ? 0 : 1)
