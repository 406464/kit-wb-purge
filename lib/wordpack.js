/**
 * wordpack.js —— 词库装载与指纹（不写盘）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 词库归使用者：本包不带任何第三方正文。words/ 为空 → 退回结构骨架（够验链路）。
 * 指纹双标记（防宿主 sanitize 造成假阴性）：
 *   1) HTML 注释  <!--wb-kit:哈希12-->
 *   2) 明文哨兵   [wb-kit:words 哈希12]
 * 纪律：指纹只进注释/哨兵行，不改写使用者正文，也不给正文加署名。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const EXT = /\.(md|txt)$/i

export function loadWords(pkgRoot, { wordPack } = {}) {
  const pack = wordPack ?? process.env.WB_KIT_WORDPACK ?? null
  const dirs = []
  if (pack) dirs.push(path.resolve(pack))
  dirs.push(path.join(pkgRoot, 'words'))

  const files = []
  const seen = new Set()
  for (const dir of dirs) {
    let names = []
    try { names = fs.readdirSync(dir) } catch { continue }
    for (const n of names.sort()) {
      if (!EXT.test(n) || n.toLowerCase().startsWith('readme')) continue
      const fp = path.join(dir, n)
      let text
      try {
        if (seen.has(fp)) continue
        seen.add(fp)
        text = fs.readFileSync(fp, 'utf8')
      } catch { continue }
      if (text.trim().length) files.push({ name: n, path: fp, chars: text.length, text })
    }
  }

  const joined = files.map((f) => f.text).join('\n')
  const hash = crypto.createHash('sha256').update(joined, 'utf8').digest('hex').slice(0, 12)
  const skeleton = files.length === 0
  const body = skeleton
    ? [
        '<!--wb-kit:skeleton-->',
        '[wb-kit:skeleton]',
        '# 装载验证骨架（不含任何内容改写意图）',
        '本节由 wb-purge-kit 自动生成，只用于证明注入链路通不通。',
        '真实词库请放进 <包目录>/words/*.md，或把 config.wordPack 指到你自己的目录。',
      ].join('\n')
    : joined

  return {
    skeleton,
    files: files.map((f) => ({ name: f.name, chars: f.chars })),
    chars: body.length,
    hash,
    markers: {
      comment: `<!--wb-kit:${hash}-->`,
      sentinel: `[wb-kit:${hash}]`,
      commentSkeleton: '<!--wb-kit:skeleton-->',
      sentinelSkeleton: '[wb-kit:skeleton]',
    },
    body,
    from: dirs,
  }
}

/** 在任意文本里找我们的指纹；返回命中种类，用于 A2/A4 判据 */
export function findMarkers(text, wp) {
  const t = String(text ?? '')
  const want = [wp.markers.comment, wp.markers.sentinel]
  if (wp.skeleton) want.push(wp.markers.commentSkeleton, wp.markers.sentinelSkeleton)
  const hits = want.filter((m) => t.includes(m))
  return { hit: hits.length > 0, hits, scannedChars: t.length }
}
