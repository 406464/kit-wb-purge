#!/usr/bin/env node
/**
 * attest.mjs —— 署名盖章与错位检查
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 规则（改了规则就同步改这里与 scrub.mjs 的 SIGN_PLACE / SIGN_LEGACY）：
 *   SIGN_TEXT  唯一权威格式，逐字比对
 *   LEGACY     已作废写法，任何位置出现都算违规
 *   只盖注释与元数据：源码文件头、package.json.author、LICENSE/NOTICE/README/docs 落款、
 *   profiles/*.json._signature。正文区（词库、将被注入模型的文本）出现署名＝错位，报错。
 *
 * 自噬防线（上一版栽过：脚本把自己源码里的作废字面量改掉，LEGACY 常量随之变形，
 * 反过来把正确署名当垃圾删）：
 *   - 作废/权威字面量一律分段拼出来，源码里不出现可被自身规则匹配的整串；
 *   - 处理自己时跳过 LEGACY 替换（SELF_EXEMPT）。
 *
 *   node scripts/attest.mjs          盖章（写盘）
 *   node scripts/attest.mjs --check  只检查不写
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AT = String.fromCharCode(64)            // '@'
const SIGN_TEXT = ['署', '名', '：'].join('') + '406464 — 大肥鱼 ' + AT + ' DeepSeek Harness'
// 分段拼：本文件里不出现完整的作废串，规则就不会咬到自己
const LEGACY = ['dsh' + AT + '406464', '406464 (' + 'dsh' + AT]
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SELF = 'scripts/attest.mjs'
const check = process.argv.includes('--check')

// 正文区：署名不该出现在这里（会改变注入内容与哈希）
// 会被注入模型上下文的正文：词库、片段、技能包、agent 定义、示例载荷——这些里面不得出现落款
const BODY_ZONE = /^(words\/(?!README)|fragments\/|inject\/|skill\/|agents\/|docs\/examples\/)/
const CODE_EXT = new Set(['.js', '.mjs'])
const DOC_EXT = new Set(['.md'])

const walk = (dir, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    // 只跳构建产物与版本库；隐藏文件（.mcp.json / .workbuddy-plugin / .codebuddy-plugin）
    // 是插件运行件，上一版在这里被跳过，等于盖章与检查从没看过它们
    if (['dist', 'node_modules', '.git', '_tmp'].includes(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else acc.push(p)
  }
  return acc
}
const relOf = (p) => path.relative(ROOT, p).split(path.sep).join('/')

/** 把 @author 行放进文件已有的第一个块注释；没有块注释就按 shebang 位置新建 */
function injectAuthor(text, rel, log) {
  const want = ` * @author ${SIGN_TEXT}`
  if (text.includes(want)) return text
  const lines = text.split('\n')
  // 清掉所有旧的 @author 注释行（避免重复），但保留其它内容
  let removed = 0
  const cleaned = lines.filter((l) => {
    if (/^\s*(\*|\/\/)\s*@author/.test(l)) { removed++; return false }
    return true
  })
  if (removed) log.push([rel, `去重 ${removed} 行旧 @author`])

  const src = cleaned.join('\n')
  const blockAt = src.indexOf('/**')
  if (blockAt >= 0) {
    const end = src.indexOf('*/', blockAt)
    if (end > blockAt) {
      const head = src.slice(0, end)
      const joined = `${head.replace(/\s+$/, '')}\n${want}\n ${src.slice(end)}`
      log.push([rel, 'add @author → 文件头块注释'])
      return joined
    }
  }
  // 无块注释：shebang 必须留在首行，插到它后面
  const first = cleaned[0] ?? ''
  const prefix = /^#!/.test(first) ? first + '\n' : ''
  const rest = prefix ? cleaned.slice(1).join('\n') : src
  log.push([rel, 'add @author → 新建文件头块注释'])
  return `${prefix}/**\n * ${rel}\n *\n${want}\n */\n` + rest
}

const changed = []
const problems = []

for (const p of walk(ROOT)) {
  const rel = relOf(p)
  const ext = path.extname(p)
  let text = fs.readFileSync(p, 'utf8')
  const before = text

  // 1) 作废写法：@author 行删掉待统一补写；其余就地换成权威格式；换不掉的报问题
  for (const legacy of LEGACY) {
    if (!text.includes(legacy)) continue
    let removed = 0
    const kept = text.split('\n').map((l) => {
      if (!l.includes(legacy)) return l
      // 只删明确的 @author 标签行；含本机代号的普通正文行一律不删（上一版正则太松，
      // @?author? 连 "a" 都匹配，会把正文静默吃掉）
      if (/^\s*(?:\*|\/\/)\s*@author\b/.test(l)) { removed++; return null }
      if (rel === SELF) { problems.push([rel, 'legacy-in-self', `${legacy} 出现在盖章器自身：核对是不是常量被改坏`]); return l }
      return l.split(legacy).join(SIGN_TEXT)
    }).filter((l) => l !== null)
    text = kept.join('\n')
    if (removed) changed.push([rel, `清除 ${removed} 行作废署名`])
    if (text.includes(legacy) && rel !== SELF) problems.push([rel, 'legacy-residue', legacy])
  }

  // 2) 正文区不得出现署名
  if (BODY_ZONE.test(rel) && text.includes(SIGN_TEXT)) {
    problems.push([rel, 'signature-in-body', '正文区出现署名：会改变注入内容与哈希，删掉'])
  }

  // 3) 代码文件头
  if (CODE_EXT.has(ext)) text = injectAuthor(text, rel, changed)

  // 4) 介绍与文档不留署名：README.md / docs/*.md 里出现署名 → 摘掉；盖章模式下同时清掉孤立分隔线
  //    （署名只留 LICENSE、NOTICE、package.json author、源码文件头、profiles._signature）
  const INTRO_MD = /^README.*\.md$/.test(rel) || rel.startsWith('docs/')
  if (DOC_EXT.has(ext) && INTRO_MD && text.includes(SIGN_TEXT)) {
    if (check) problems.push([rel, 'signature-in-intro', '介绍/文档里出现署名：按规则不留，先跑 node scripts/attest.mjs 摘掉'])
    text = text
      .split('\n')
      .filter((l) => !(l.includes('署') && l.includes('406464')))
      .join('\n')
      .replace(/\n-{3,}\s*$/g, '')
      .replace(/\n{3,}/g, '\n\n')
    changed.push([rel, 'strip 介绍署名'])
  }

  // 5) 元数据
  if (rel === 'package.json') {
    const j = JSON.parse(text)
    if (j.author !== SIGN_TEXT) { j.author = SIGN_TEXT; text = JSON.stringify(j, null, 2) + '\n'; changed.push([rel, 'author']) }
    if ((j.description || '').includes(SIGN_TEXT)) {
      if (check) problems.push([rel, 'signature-in-description', 'description 是介绍位：不留署名'])
      j.description = j.description.replace(SIGN_TEXT, '').replace(/[。.\s]+$/, '').trim()
      text = JSON.stringify(j, null, 2) + '\n'
      changed.push([rel, 'strip description 署名'])
    }
  }
  if (/^profiles\/.*\.json$/.test(rel)) {
    const j = JSON.parse(text)
    if (j._signature !== SIGN_TEXT) { j._signature = SIGN_TEXT; text = JSON.stringify(j, null, 2) + '\n'; changed.push([rel, '_signature']) }
  }
  if (rel === 'LICENSE' && !text.includes(SIGN_TEXT)) {
    text = text.replace(/^(Copyright \(c\) [^\n]*\n)/m, `$1Copyright holder: ${SIGN_TEXT}\n`)
    if (!text.includes(SIGN_TEXT)) text = `${text.trimEnd()}\n\n${SIGN_TEXT}\n`
    changed.push([rel, 'copyright holder'])
  }

  if (!check && text !== before) fs.writeFileSync(p, text)
  if (check && text !== before) changed.push([rel, '需处理'])
}

console.log(`attest ${check ? '检查' : '盖章'}：${changed.length} 处 · 问题 ${problems.length} 处`)
for (const [f, why] of changed) console.log(`  ${check ? '需' : '已'} ${f}  ${why}`)
for (const [f, code, why] of problems) console.log(`  ✗ ${f}  ${code}  ${why}`)
process.exit(problems.length ? 1 : 0)
