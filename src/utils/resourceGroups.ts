import type { ResourceContext, ResourcePlaylist, SearchResource } from '@/api/types'
import { isResourceContext, resourceDisplayUrl } from './resourceDownload'

/** 同一来源、注册批次和剧季中的视频共享分组与补查范围。 */
export function resourceScope({
  media_source,
  media_type,
  media_id,
  season,
  source_id,
  type_id,
  registration_id,
}: SearchResource) {
  return JSON.stringify([media_source, media_type, media_id, season, source_id, type_id, registration_id])
}

function groupKey(resource: SearchResource, kind: 'channel' | 'playlist', id?: string | null) {
  const { media_source, media_type, media_id, season } = resource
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
  return JSON.stringify([resourceScope(resource), kind, id])
}

/** 未经校验的外链不能用于展示或补查，分组只认稳定编号。 */
function resourcePlaylists(resource: SearchResource): ResourcePlaylist[] {
  if (!Array.isArray(resource.playlists)) return []
  return resource.playlists.filter(
    list => groupKey(resource, 'playlist', list?.id) && typeof list.title === 'string' && list.title.trim(),
  )
}

/** 相同视频只追加收录关系，保留第一条的交付身份、权限、标题与入库目标。 */
function mergeMemberships(old: ResourceContext, incoming: ResourceContext) {
  const known = resourcePlaylists(old.resource)
  const lists = new Map(known.map(list => [list.id, list]))
  const before = lists.size
  for (const list of resourcePlaylists(incoming.resource)) {
    if (!lists.has(list.id)) lists.set(list.id, list)
  }
  if (lists.size === before) return old
  return { ...old, resource: { ...old.resource, playlists: [...lists.values()] } }
}

/** 在筛选和计数前合并同一剧季中重复出现的视频，电影继续沿用原始结果。 */
export function uniqueResources(items: ResourceContext[]) {
  const results: ResourceContext[] = []
  const byVideo = new Map<string, number>()
  for (const item of items) {
    const { resource } = item
    const key = resource.media_type === '电视剧' && JSON.stringify([resourceScope(resource), resource.resource_id])
    const index = key ? byVideo.get(key) : undefined
    if (index === undefined) {
      if (key) byVideo.set(key, results.length)
      results.push(item)
    } else results[index] = mergeMemberships(results[index], item)
  }
  return results
}

interface Playlist {
  id: string
  title: string
  url?: string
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

/** 补查和授权分别查找同组内允许当前操作的锚点。已读完的列表也能作为订阅来源。 */
export function groupRequest(
  { items, playlist, key }: ResourceGroup,
  action: 'expand' | 'subscribe' | 'manage' = 'expand',
) {
  const anchor = items.find(({ resource, media_info_is_target }) => {
    if (!resource.registration_id || media_info_is_target === false) return false
    if (action !== 'expand' && resource.media_source !== 'themoviedb') return false
    if (action === 'subscribe' && resource.can_subscribe !== true) return false
    // 关闭自动交付后，仅保留既有指定来源的查看和解除操作。
    if (action === 'manage' && !resource.season_episode_numbers?.length) return false
    if (playlist)
      return resourcePlaylists(resource).some(
        list => list.id === playlist.id && (action !== 'expand' || list.can_expand === true),
      )
    return (
      (action !== 'expand' || resource.can_expand === true) && groupKey(resource, 'channel', resource.author_id) === key
    )
  })
  if (!anchor) return
  const { media_source, media_type, media_id, season, source_id, type_id, resource_id, author_id, registration_id } =
    anchor.resource
  const base = { media_source, media_type, media_id, season, source_id, type_id, resource_id, registration_id }
  const path =
    action !== 'expand' ? 'subscribe/resource/group' : playlist ? 'search/resource/playlist' : 'search/resource/author'
  return playlist
    ? { anchor, path, body: { ...base, playlist_id: playlist.id } }
    : { anchor, path, body: { ...base, author_id } }
}

/** 合并同批次同剧季的补查结果。频道只查一次，列表按这次返回的剩余状态继续。 */
export function appendGroupResults(
  items: ResourceContext[],
  request: NonNullable<ReturnType<typeof groupRequest>>,
  added: unknown[],
) {
  const { anchor, body } = request
  const target = resourceScope(anchor.resource)
  const listId = 'playlist_id' in body ? body.playlist_id : undefined
  const matches = ({ resource }: ResourceContext) => resourceScope(resource) === target
  const incoming = added
    .filter(isResourceContext)
    .filter(
      item =>
        matches(item) &&
        (listId
          ? resourcePlaylists(item.resource).some(list => list.id === listId)
          : item.resource.author_id === anchor.resource.author_id),
    )
  if (added.length && !incoming.length) throw new Error('Invalid group response')

  // 其他组的新成员沿用已有列表状态，避免频道补查重新打开已读完的列表。
  const unread = new Map<string, boolean>()
  for (const item of items) {
    if (!matches(item)) continue
    for (const list of resourcePlaylists(item.resource)) {
      unread.set(list.id, unread.get(list.id) || list.can_expand === true)
    }
  }
  if (listId)
    unread.set(
      listId,
      incoming.some(item =>
        resourcePlaylists(item.resource).some(list => list.id === listId && list.can_expand === true),
      ),
    )

  const merged = uniqueResources([...items, ...incoming])
  const changed = merged.length > items.length || merged.some((item, index) => item !== items[index])
  const results = merged.map(item => {
    if (!matches(item)) return item
    const { resource } = item
    const closeChannel = !listId && resource.author_id === anchor.resource.author_id
    const playlists = resourcePlaylists(resource).map(list =>
      unread.has(list.id) ? { ...list, can_expand: unread.get(list.id) } : list,
    )
    return { ...item, resource: { ...resource, can_expand: closeChannel ? false : resource.can_expand, playlists } }
  })
  return { results, changed }
}

/** 先筛选再聚合。展示行用独立对象，让同一首条视频在各列表中拥有不同的虚拟网格键。 */
export function groupResources(items: ResourceContext[], original: boolean, single: boolean) {
  const groups = new Map<ResourceContext, ResourceGroup>()
  const byKey = new Map<string, ResourceGroup>()
  const heads: ResourceContext[] = []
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
    const lists = resourcePlaylists(item.resource)
    if (lists.length) {
      for (const { id, title, page_url } of lists) {
        const key = groupKey(item.resource, 'playlist', id)
        append(item, key, { id, title, url: resourceDisplayUrl(page_url) })
      }
    } else {
      const key = groupKey(item.resource, 'channel', item.resource.author_id)
      if (key) append(item, key)
      else heads.push(item)
    }
  }

  if (!original && !single) {
    for (const group of groups.values()) orderEpisodes(group.items)
  }
  if (original && single) {
    for (const { items: members } of groups.values()) {
      const index = members.reduce((best, item, idx) => (priority(item) < priority(members[best]) ? idx : best), 0)
      if (index > 0) members.unshift(...members.splice(index, 1))
    }
  }
  return { heads, groups }
}
