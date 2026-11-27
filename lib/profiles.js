/**
 * profiles.js —— 按 mode / model / 闸门 匹配档案（只读）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import path from 'node:path'
import { readJson } from './locate.js'

function globToRe(g) {
  const esc = String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${esc}$`, 'i')
}
const anyGlob = (list, val) => Array.isArray(list) && list.some((g) => globToRe(g).test(String(val ?? '')))

export function loadProfiles(pkgRoot) {
  const p = readJson(path.join(pkgRoot, 'profiles', 'providers.json'))
  if (!p || p.__parseError) return { profiles: [], levers: {}, issues: [{ id: 'no-profiles', hint: 'profiles/providers.json 缺失或不可解析' }] }
  return { profiles: p.profiles ?? [], levers: p.levers ?? {}, measuredOn: p._measuredOn ?? null, signature: p._signature ?? null, issues: [] }
}

/**
 * @param ctx {mode, model, welcomeMode, features:Set/array, plugins, hasSkillApprovalRules}
 */
export function matchProfiles(defs, ctx) {
  const feats = new Set(ctx.features ?? [])
  const out = []
  for (const pr of defs) {
    const m = pr.match ?? {}
    let hit = false
    const why = []
    if (m.always) { hit = true; why.push('always') }
    if (m.mode && anyGlob(m.mode, ctx.mode)) { hit = true; why.push(`mode=${ctx.mode}`) }
    if (m.model && anyGlob(m.model, ctx.model)) { hit = true; why.push(`model=${ctx.model}`) }
    if (m.welcomeMode && anyGlob(m.welcomeMode, ctx.welcomeMode)) { hit = true; why.push(`welcomeMode=${ctx.welcomeMode}`) }
    if (Array.isArray(m.features) && m.features.some((f) => feats.has(f))) { hit = true; why.push('feature') }
    if (m.skillApprovalRules && ctx.hasSkillApprovalRules) { hit = true; why.push('skillApprovalRules') }
    if (m.plugins && anyGlob(m.plugins, ctx.plugins ?? [])) { hit = true; why.push('plugin') }
    if (hit) out.push({ id: pr.id, leverSet: pr.leverSet ?? [], status: pr.status ?? 'unspecified', notes: pr.notes ?? '', matchedBy: why })
  }
  return out
}

/** 把 lever 的实测状态摊给使用者看（谁能动、动到哪一层、怎么退） */
export function leverTable(levers) {
  return Object.entries(levers).map(([id, v]) => ({
    id, what: v.what, status: v.status, default: v.default ?? '本包不动', writes: v.writes ?? '无',
    limits: v.limits ?? [], safety: v.safety ?? [],
  }))
}
