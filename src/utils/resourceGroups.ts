import type { ResourceContext, SearchResource } from '@/api/types'
import { isResourceContext, resourceDisplayUrl, resourceSourceName } from './resourceDownload'

/** 剧集发布频道的稳定分组，不根据作者显示名或播放列表推断身份。 */
export function resourceAuthorKey({ resource }: ResourceContext) {
  const { media_source, media_type, media_id, source_id, author_id, season } = resource
  if (
    media_type !== '电视剧' ||
    typeof author_id !== 'string' ||
    !author_id.trim() ||
    !media_id ||
    !media_source ||
    season == null ||
    !Number.isSafeInteger(season) ||
    season < 0
  )
    return ''
  return JSON.stringify([media_source, media_id, source_id, season, author_id])
}

/** 追查频道只发锚点身份，不能由用户指定链接、标题或改写检索意图。 */
export function authorRequest(item: ResourceContext) {
  const {
    media_source,
    media_type,
    media_id,
    season,
    source_id,
    type_id,
    resource_id,
    author_id,
    registration_id,
    can_expand,
  } = item.resource
  if (can_expand !== true || !resourceAuthorKey(item) || !registration_id) return null
  return { media_source, media_type, media_id, season, source_id, type_id, resource_id, author_id, registration_id }
}

/** 同一批次的同季视频只更新列表归属。不能用补充响应改写原有标题、入库目标或交付权限。 */
export function appendAuthorResults(items: ResourceContext[], anchor: ResourceContext, added: unknown[]) {
  const key = resourceAuthorKey(anchor)
  const { registration_id } = anchor.resource
  if (!key || !registration_id || !items.includes(anchor)) return { results: items, changed: false }
  const belongs = (item: ResourceContext) =>
    resourceAuthorKey(item) === key &&
    item.resource.registration_id === registration_id &&
    item.resource.type_id === anchor.resource.type_id
  const identity = (item: ResourceContext) => JSON.stringify([item.resource.type_id, item.resource.resource_id])
  const byVideo = new Map<string, number>()
  const results = items.map((item, index) => {
    if (!belongs(item)) return item
    byVideo.set(identity(item), index)
    return { ...item, resource: { ...item.resource, can_expand: false } }
  })
  let changed = false
  for (const item of added) {
    if (!isResourceContext(item) || !belongs(item)) continue
    const id = identity(item)
    const index = byVideo.get(id)
    if (index === undefined) {
      byVideo.set(id, results.length)
      results.push({ ...item, resource: { ...item.resource, can_expand: false } })
      changed = true
      continue
    }
    if (!Array.isArray(item.resource.playlists)) continue
    const old = results[index].resource
    const playlists = new Map((old.playlists || []).map(list => [list.id, list]))
    for (const list of item.resource.playlists) {
      if (!list?.id || playlists.has(list.id)) continue
      playlists.set(list.id, list)
      changed = true
    }
    results[index] = { ...results[index], resource: { ...old, playlists: [...playlists.values()] } }
  }
  return { results, changed }
}

/** 列表的外链先经过与原视频相同的白名单校验，缺失链接仍允许按列表筛选。 */
export function resourcePlaylists({ resource }: ResourceContext) {
  const lists = Array.isArray(resource.playlists) ? resource.playlists : []
  return lists
    .filter(list => typeof list?.id === 'string' && list.id && typeof list.title === 'string' && list.title.trim())
    .map(({ id, title, page_url }) => ({
      key: JSON.stringify([resource.source_id, id]),
      title,
      url: resourceDisplayUrl(page_url),
    }))
}

/** 同一条目进入多个列表时，分别统计各列表，不复制搜索结果。 */
export function playlistOptions(items: ResourceContext[]) {
  const lists = new Map<string, { key: string; title: string; url?: string; source: string; count: number }>()
  for (const item of items) {
    if (item.resource.media_type !== '电视剧') continue
    const seen = new Set<string>()
    for (const list of resourcePlaylists(item)) {
      if (seen.has(list.key)) continue
      seen.add(list.key)
      const entry = lists.get(list.key)
      if (entry) entry.count++
      else lists.set(list.key, { ...list, source: resourceSourceName(item.resource), count: 1 })
    }
  }
  return Array.from(lists.values())
}

const matchPriority = { high: 0, possible: 1, low: 2 }
function priority({ resource }: ResourceContext) {
  return (resource.view_only ? 4 : 0) + (resource.match_level ? (matchPriority[resource.match_level] ?? 3) : 3)
}

/** 仅对展示副本排序。按平台原序时保留各来源首次出现次序，缺失原序的候选保持相对顺序。 */
function sortOnline(items: ResourceContext[], original: boolean) {
  if (!original) return [...items].sort((a, b) => priority(a) - priority(b))
  const sources = new Map<string, number>()
  for (const { resource } of items) if (!sources.has(resource.source_id)) sources.set(resource.source_id, sources.size)
  const order = (resource: SearchResource) =>
    resource.source_order != null && Number.isSafeInteger(resource.source_order) && resource.source_order >= 0
      ? resource.source_order
      : Number.MAX_SAFE_INTEGER
  return [...items].sort(
    ({ resource: a }, { resource: b }) => sources.get(a.source_id)! - sources.get(b.source_id)! || order(a) - order(b),
  )
}

/** 先筛选再聚合。列表视图跨发布频道，频道视图在指定单集时仍保留最佳候选作入口。 */
export function groupResources(items: ResourceContext[], original: boolean, byPlaylist: boolean, single: boolean) {
  const groups = new Map<string, ResourceContext[]>()
  const heads: ResourceContext[] = []
  for (const item of sortOnline(items, original)) {
    const key = byPlaylist ? '' : resourceAuthorKey(item)
    if (key) {
      const group = groups.get(key)
      if (group) {
        group.push(item)
        continue
      }
      groups.set(key, [item])
    }
    heads.push(item)
  }
  // 默认按等级再按单集号浏览。同一集的多个版本相邻，缺少集号时排到本档末尾。
  if (!original && !single) {
    const number = (item: ResourceContext) =>
      item.resource.episodes?.length === 1 ? item.resource.episodes[0] : Number.MAX_SAFE_INTEGER
    const orderedGroups = byPlaylist ? [heads] : groups.values()
    for (const group of orderedGroups) group.sort((a, b) => priority(a) - priority(b) || number(a) - number(b))
  }
  if (original && single) {
    for (const group of groups.values()) {
      const index = group.reduce((best, item, idx) => (priority(item) < priority(group[best]) ? idx : best), 0)
      if (index > 0) group.unshift(...group.splice(index, 1))
    }
  }
  return { heads, groups }
}
