#!/usr/bin/env node
/**
 * verify.mjs —— 四断言现场核验（只读）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 *   node scripts/verify.mjs                     默认（不读日志＝不碰 PII）
 *   node scripts/verify.mjs --cwd <项目目录>     加判项目 guidance 文件（CODEBUDDY.md/AGENTS.md）
 *   node scripts/verify.mjs --allow-log          允许扫日志找成品级 marker（日志含对话正文，自行权衡）
 *   node scripts/verify.mjs --json
 */
import { locate } from '../lib/locate.js'
import { plugins, skills, mcpTools, sandbox, effectiveConfig } from '../lib/inventory.js'
import { currentRuntime } from '../lib/current.js'
import { assertA1, assertA2, assertA3, assertA4 } from '../lib/verify.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (n) => argv.includes(n)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }

const L = locate()
if (!L.dataRoot) {
  console.log('A1 装载断言  SKIP  找不到数据根：' + (L.issues[0]?.hint ?? ''))
  process.exit(0)
}
const eff = effectiveConfig(L.dataRoot)
const rt = await currentRuntime(L.dataRoot, eff)
const gate = sandbox(L.dataRoot)

const results = [
  assertA1(L.dataRoot, eff),
  assertA2(PKG_ROOT, eff, { cwd: val('--cwd'), allowLog: flag('--allow-log'), dataRoot: L.dataRoot }),
  await assertA3(PKG_ROOT, eff, rt),
  assertA4(L.dataRoot, gate, eff),
]

if (flag('--json')) {
  console.log(JSON.stringify({ host: { hostVersion: eff.genieVersion ?? null, electronVersion: L.electronVersion ?? null, dataRoot: L.dataRoot, userScope: L.userScope ? 'masked' : null }, runtime: { mode: rt.mode, model: rt.model, source: rt.source }, results }, null, 1))
  process.exit(0)
}

const mark = { PASS: '✓', FAIL: '✗', PENDING: '…', SKIP: '–' }
console.log('\nwb-purge-kit · 四断言核验（只读；本次不写盘、不改规则）')
console.log('═'.repeat(74))
console.log(`宿主 ${eff.genieVersion ?? '?'} · Electron ${L.electronVersion ?? '?'} · 数据根 ${L.dataRoot}`)
console.log(`当前 runtime：mode=${rt.mode ?? '?'} model=${rt.model ?? '?'}（源 ${rt.source ?? '?'}）${rt.issues?.length ? ' ⚠ ' + rt.issues.map((i) => i.id).join(',') : ''}`)
console.log()
for (const a of results) {
  console.log(`${a.id} ${a.title}  ${mark[a.verdict] ?? '?'} ${a.verdict}`)
  const keys = Object.entries(a.evidence ?? {}).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length))
  for (const [k, v] of keys.slice(0, 9)) {
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    console.log(`     ${k}: ${s.length > 150 ? s.slice(0, 150) + '…' : s}`)
  }
  if (a.next) console.log(`     ↳ ${a.next}`)
  if (a.levers?.length) console.log(`     可用杠杆: ${a.levers.join(' / ')}`)
  console.log()
}
const bad = results.filter((a) => a.verdict === 'FAIL')
console.log(bad.length ? `FAIL ${bad.length} 项：先按上面 ↳ 补前提，再重跑。` : '无 FAIL。PENDING 表示机制在但本轮未验证，不等于生效。')
if (results[1].evidence?.wordSource?.startsWith('骨架')) console.log('注：当前用结构骨架（words/ 为空）——只验链路，不含任何内容改写意图。')
