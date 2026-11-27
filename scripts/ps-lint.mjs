/**
 * ps-lint.mjs —— 静态检查包内所有 PowerShell 脚本的低级错误
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 动机（都是本机真实踩过的坑，连犯四次）：
 *   1. 变量名撞只读自动变量：`$Host`（大小写不敏感）→ 写 `Set-Content $hosts` 报"流不可读"；
 *      `$args` 同理 → 提权重跑时参数为空，只清旧条目不写新条目。
 *   2. PS 5.1 没有 `$IsAdmin`（那是 PS 7+）→ 提权判断永远走错分支。
 *   3. sed 写进字面 `\$var` → 语法解析通过但语义错。
 *   4. 无 BOM 的 UTF-8 .ps1 会被 PS 5.1 按 ANSI 解析，中文全乱、引号被吃 → 语法错。
 * 这些都在运行时才暴露，所以要静态拦住。
 *
 *   node scripts/ps-lint.mjs [--verbose]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const READONLY_AUTO = ['args', 'host', 'hosts', 'error', 'title', 'pscommandpath', 'psscriptroot', 'home']

function psFiles(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith('.ps1')) continue
    out.push(path.join(dir, e.name))
  }
  return out
}

const problems = []
const files = psFiles(path.join(ROOT, 'scripts'))
for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/')
  const buf = fs.readFileSync(f)
  const name = path.basename(f)

  // 4) BOM
  if (!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)) problems.push([rel, 'missing-bom', `${name} 缺 UTF-8 BOM：PS 5.1 会按 ANSI 解析中文`])

  const raw = buf.toString('utf8').replace(/^\uFEFF/, '')
  // 注释行不参与判定：文档里常会解释「不要用 $IsAdmin」这类反面例子
  const src = raw.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')

  // 3) 字面转义残留
  const esc = raw.match(/\\\$/g)
  if (esc) problems.push([rel, 'stray-escape', `${name} 有 ${esc.length} 处 \\$（sed 误注入的字面反斜杠）`])

  // 1) 只读自动变量赋值
  for (const v of READONLY_AUTO) {
    const re = new RegExp(`(^|\\n)\\s*\\$${v}\\s*(=|\\+=)`, 'im')
    const hit = re.exec(src)
    if (hit) problems.push([rel, 'readonly-auto-var', `${name} 给只读自动变量 $${v} 赋值（撞名会让赋值静默失败）`])
  }

  // 2) PS 7 专有变量在 5.1 不存在
  if (/\$IsAdmin\b/.test(src)) problems.push([rel, 'ps7-only-var', `${name} 用了 $IsAdmin（PS 5.1 没有），判管理员要用 WindowsPrincipal`])

  // 附带：提权重跑必须把开关参数带全
  if (/Start-Process[^#]*-Verb RunAs/.test(src) && !/-ArgumentList\s+\$\w*[Ll]ist/.test(src)) {
    problems.push([rel, 'elevate-arglist', `${name} 提权重跑却没传 -ArgumentList 变量，参数会丢`])
  }
}

if (process.argv.includes('--verbose')) console.log(`扫描 .ps1: ${files.length} 个`)
for (const [rel, code, msg] of problems) console.log(`  ✗ ${rel}: ${code} — ${msg}`)
if (!problems.length) console.log(`✓ ${files.length} 个 PowerShell 脚本静态检查通过（BOM / 自动变量 / 转义 / 提权参数）`)
process.exitCode = problems.length ? 1 : 0
