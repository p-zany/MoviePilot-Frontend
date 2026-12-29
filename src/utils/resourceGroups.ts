import type { ResourceContext, SearchResource } from '@/api/types'
import { isResourceContext, resourceDisplayUrl, resourceSourceName } from './resourceDownload'

/** 频道和列表共享媒体与季边界，分组维度也参与身份，避免重名或切换视图时串组。 */
function groupKey(resource: SearchResource, kind: 'channel' | 'playlist', id?: string | null) {
  const { media_source, media_type, media_id, source_id, season } = resource
  if (
    media_type !== '电视剧' ||
    typeof id !== 'string' ||
    !id.trim() ||
    !media_id ||
    !media_source ||
    season == null ||
    !Number.isSafeInteger(season) ||
    season < 0
  )
    return ''
  return JSON.stringify([kind, media_source, media_id, source_id, season, id])
}

/** 只按实际发布者的稳定编号分组。 */
export function resourceAuthorKey({ resource }: ResourceContext) {
  return groupKey(resource, 'channel', resource.author_id)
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
      key: groupKey(resource, 'playlist', id),
      title,
      url: resourceDisplayUrl(page_url),
    }))
    .filter(list => list.key)
}

/** 同一条目进入多个列表时，分别统计各列表，不复制搜索结果。 */
export function playlistOptions(items: ResourceContext[], visible?: ReadonlySet<ResourceContext>) {
  const lists = new Map<string, { key: string; title: string; url?: string; source: string; count: number }>()
  const seen = new Set<string>()
  for (const item of items) {
    if (item.resource.media_type !== '电视剧') continue
    // 仅有低匹配的列表也保留选中项，方便恢复显示。数量按当前可见的不同视频统计。
    const count = visible && !visible.has(item) ? 0 : 1
    for (const list of resourcePlaylists(item)) {
      const key = JSON.stringify([list.key, item.resource.type_id, item.resource.resource_id])
      if (seen.has(key)) continue
      seen.add(key)
      const entry = lists.get(list.key)
      if (entry) entry.count += count
      else lists.set(list.key, { ...list, source: resourceSourceName(item.resource), count })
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

/** 结果页只改变浏览方式，原候选身份和交付状态始终按视频保留。 */
export type ResourceView = 'channel' | 'playlist' | 'videos'
type Playlist = ReturnType<typeof resourcePlaylists>[number]

/** 同一个视频可以出现在多个播放列表中。列表卡片不借用成员的频道查询能力。 */
export interface ResourceGroup {
  key: string
  items: ResourceContext[]
  playlist?: Playlist
}

/** 已识别的单集与候选条数分别统计。总数冲突或缺失时只显示已识别数。 */
export function episodeCoverage(items: ResourceContext[]) {
  const numbers = new Set<number>()
  const totals = new Set<number>()
  for (const { resource } of items) {
    const { episodes, season_episode_count: total } = resource
    if (total != null && Number.isSafeInteger(total) && total > 0) totals.add(total)
    if (resource.view_only || resource.match_level === 'low' || !Array.isArray(episodes)) continue
    if (episodes.length === 1 && Number.isSafeInteger(episodes[0]) && episodes[0] > 0) numbers.add(episodes[0])
  }
  const total = totals.size === 1 ? [...totals][0] : undefined
  return { count: numbers.size, total: total && total >= numbers.size ? total : undefined }
}

function orderEpisodes(group: ResourceContext[]) {
  const number = (item: ResourceContext) =>
    item.resource.episodes?.length === 1 ? item.resource.episodes[0] : Number.MAX_SAFE_INTEGER
  group.sort((a, b) => priority(a) - priority(b) || number(a) - number(b))
}

/** 先筛选再聚合。展示行用独立对象，让同一首条视频在各列表中拥有不同的虚拟网格键。 */
export function groupResources(items: ResourceContext[], original: boolean, view: ResourceView, single: boolean) {
  const groups = new Map<ResourceContext, ResourceGroup>()
  const byKey = new Map<string, ResourceGroup>()
  const heads: ResourceContext[] = []
  const unlisted: ResourceContext[] = []
  const sorted = sortOnline(items, original)
  const seen = new Set<string>()

  function append(item: ResourceContext, key: string, playlist?: Playlist) {
    const identity = JSON.stringify([key, item.resource.type_id, item.resource.resource_id])
    if (seen.has(identity)) return
    seen.add(identity)
    const group = byKey.get(key)
    if (group) {
      group.items.push(item)
      return
    }
    const head = { ...item }
    const created = { key, items: [item], playlist }
    byKey.set(key, created)
    groups.set(head, created)
    heads.push(head)
  }

  for (const item of sorted) {
    if (view === 'playlist') {
      const lists = resourcePlaylists(item)
      if (!lists.length) unlisted.push(item)
      for (const list of lists) append(item, list.key, list)
      continue
    }
    const key = view === 'channel' && resourceAuthorKey(item)
    if (key) append(item, key)
    else heads.push(item)
  }

  if (!original && !single) {
    for (const group of groups.values()) orderEpisodes(group.items)
    if (view === 'videos') orderEpisodes(heads)
  }
  if (original && single) {
    for (const { items: members } of groups.values()) {
      const index = members.reduce((best, item, idx) => (priority(item) < priority(members[best]) ? idx : best), 0)
      if (index > 0) members.unshift(...members.splice(index, 1))
    }
  }
  return { heads: heads.concat(unlisted), groups }
}
