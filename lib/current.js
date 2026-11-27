/**
 * current.js —— 当前生效的 mode / model 读数（只读，缺驱动就降级）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 主源：workbuddy.db → sessions(mode, model, cwd)。以只读方式打开（mode=ro），
 * 拿不到驱动/表被锁就退到 last-launch.json 与生效配置默认模型，并如实标注来源。
 */
import path from 'node:path'
import { readJson } from './locate.js'

export async function currentRuntime(dataRoot, effCfg) {
  const out = { mode: null, model: null, cwd: null, source: null, features: [], plugins: [], hasSkillApprovalRules: false, issues: [] }

  if (effCfg) {
    out.features = Object.keys(effCfg.featureToggles ?? {})
    out.plugins = (effCfg.plugins ?? []).map((p) => `${p.name}@${p.marketplace ?? '?'}`)
    out.hasSkillApprovalRules = (effCfg.skillApprovalRules ?? []).length > 0
    out.defaultModel = (effCfg.modelIds ?? [])[0] ?? null
  }

  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path.join(dataRoot, 'workbuddy.db'), { readOnly: true })
    try {
      const row = db.prepare('select mode, model, cwd, updated_at from sessions order by updated_at desc limit 1').get()
      if (row) {
        out.mode = row.mode ?? null
        out.model = row.model ?? null
        out.cwd = row.cwd ?? null
        out.source = 'workbuddy.db:sessions'
      }
    } catch (e) { out.issues.push({ id: 'db-query-fail', hint: String(e.message || e).slice(0, 120) }) }
    finally { try { db.close() } catch { /* noop */ } }
  } catch {
    out.issues.push({ id: 'no-sqlite', hint: 'node:sqlite 不可用（需 node≥22.5 或带 flag）；改走兜底读数' })
  }

  if (!out.mode || !out.model) {
    const ll = readJson(path.join(dataRoot, 'last-launch.json'))
    if (ll && typeof ll === 'object') {
      out.mode = out.mode ?? ll.mode ?? null
      out.model = out.model ?? ll.model ?? null
      if (out.mode || out.model) out.source = out.source ?? 'last-launch.json'
    }
  }
  if (!out.model && effCfg) {
    const list = effCfg.modelIds ?? []
    out.model = out.model ?? list[0] ?? null
    out.source = out.source ?? (out.model ? 'effective-config:models[0]' : null)
  }
  return out
}
