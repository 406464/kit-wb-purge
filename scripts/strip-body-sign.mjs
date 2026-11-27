/**
 * strip-body-sign.mjs —— 从「会被注入模型的正文」里剥掉落款
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 为什么需要：盖章器 attest 会给文档补落款，但 skill/、agents/、words/、docs/examples/ 里的正文
 * 是会被拼进模型上下文的（技能 SKILL.md、agent 定义、词库、示例载荷）。落款混进正文会改变注入内容
 * 与内容哈希，也违反「落款只盖在注释与元数据」的纪律。先剥落款，再让 attest 只补非正文区。
 *
 *   node scripts/strip-body-sign.mjs [--check]   # --check 只报告不写
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const BODY_ZONE = /^(words\/(?!README)|fragments\/|inject\/|skill\/|agents\/|docs\/examples\/)/
const SIGN = '署名：406464 — 大肥鱼 @ DeepSeek Harness'
const check = process.argv.includes('--check')

function walk(d, base = '') {
  const out = []
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue
    const rel = base ? `${base}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...walk(path.join(d, e.name), rel))
    else out.push(rel)
  }
  return out
}

let touched = 0
for (const rel of walk(ROOT)) {
  if (!BODY_ZONE.test(rel) || !/\.(md|txt)$/i.test(rel)) continue
  const fp = path.join(ROOT, rel)
  const before = fs.readFileSync(fp, 'utf8')
  const lines = before.split('\n')
  const kept = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.trim() === SIGN) {
      // 顺带清掉紧挨落款之前的空 `---` 分隔与多余空行
      while (kept.length && (/^\s*---+\s*$/.test(kept[kept.length - 1]) || kept[kept.length - 1].trim() === '')) kept.pop()
      while (lines[i + 1] !== undefined && lines[i + 1].trim() === '') i++
      continue
    }
    if (l.includes(SIGN) && /^\s*(?:<!--|#|\/\/|\*)/.test(l)) continue // 注释里的落款也剥（正文文件不保留）
    kept.push(l)
  }
  const after = kept.join('\n').replace(/\s+$/, '') + '\n'
  if (after !== before) {
    touched++
    console.log(`${check ? '[需剥]' : '已剥'} ${rel}`)
    if (!check) fs.writeFileSync(fp, after)
  }
}
console.log(touched ? `${check ? '待处理' : '处理完成'} ${touched} 个正文文件` : '正文区无落款')
