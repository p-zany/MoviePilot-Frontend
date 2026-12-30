import type { ResourceContext, ResourceGroup, SearchResource } from '@/api/types'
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

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim())
}

/** 只使用来源声明的成员关系。不可见成员只用于验证补查结果，不能生成卡片或授权操作。 */
function memberships({ media_type, media_source, media_id, season, groups }: SearchResource): ResourceGroup[] {
  if (
    media_type !== '电视剧' ||
    !media_id ||
    !media_source ||
    season == null ||
    !Number.isSafeInteger(season) ||
    season < 0 ||
    !Array.isArray(groups)
  )
    return []
  return groups.filter(group => nonempty(group?.id) && nonempty(group.title) && nonempty(group.label))
}

function visible(group: ResourceGroup) {
  return group.visible === true || group.visible === undefined
}

/** 初次搜索中同一候选只追加新组，不覆盖交付身份、已有组的权限与显示信息。 */
function mergeMemberships(old: ResourceContext, incoming: ResourceContext) {
  const groups = new Map(memberships(old.resource).map(group => [group.id, group]))
  const before = groups.size
  for (const group of memberships(incoming.resource)) {
    if (!groups.has(group.id)) groups.set(group.id, group)
  }
  if (groups.size === before) return old
  return { ...old, resource: { ...old.resource, groups: [...groups.values()] } }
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

/** 只识别来源提供的明确高度，旧来源的空值或其他清晰度标记原样保留。 */
function resolutionHeight({ resolution }: SearchResource) {
  if (typeof resolution !== 'string') return
  const match = /^([1-9]\d{0,4})p$/i.exec(resolution.trim())
  return match ? Number(match[1]) : undefined
}

/** 在线视频在 720p 以下默认折叠，手动展开后仍可逐条选择入库。 */
export function isLowResolution(resource: SearchResource) {
  const height = resolutionHeight(resource)
  return height !== undefined && height < 720
}

/** 先按视频计数，再聚合成卡片。两个开关独立生效，重叠的隐藏视频只计一次。 */
export function filterOnline(items: ResourceContext[], showLow: boolean, showLowResolution: boolean) {
  let lowCount = 0
  let lowResolutionCount = 0
  const visible = items.filter(({ resource }) => {
    const weak = resource.match_level === 'low'
    const lowResolution = isLowResolution(resource)
    if (weak) lowCount++
    if (lowResolution) lowResolutionCount++
    return (!weak || showLow) && (!lowResolution || showLowResolution)
  })
  return { visible, lowCount, lowResolutionCount, hiddenCount: items.length - visible.length }
}

/** 根据当前组内可见成员的清晰度展示范围；缺少数据时不能把最高值当成全组清晰度。 */
export function groupResolution(items: ResourceContext[]) {
  const heights = items.map(item => resolutionHeight(item.resource)).filter(height => height !== undefined)
  if (!heights.length) return
  const min = Math.min(...heights)
  const max = Math.max(...heights)
  return { range: min === max ? `${min}p` : `${min}p–${max}p`, partial: heights.length !== items.length }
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

/** 展示时用复合键隔离不同来源和剧季；一个候选可能同时属于多个分组。 */
export interface ResourceGroupView {
  key: string
  items: ResourceContext[]
  info: ResourceGroup
}

function member(group: ResourceGroupView, item: ResourceContext) {
  if (group.key !== JSON.stringify([resourceScope(item.resource), group.info.id])) return
  return memberships(item.resource).find(entry => entry.id === group.info.id && visible(entry))
}

/** 同一候选在不同组中的批量许可相互独立。 */
export function batchMembers(group: ResourceGroupView) {
  return group.items.filter(item => member(group, item)?.can_batch === true)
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

/** 每个操作单独选择可见且已获准的成员。客户端只提交搜索锚点，不提交授权范围。 */
export function groupRequest(group: ResourceGroupView, action: 'expand' | 'subscribe' | 'manage' = 'expand') {
  for (const anchor of group.items) {
    const { media_source, media_type, media_id, season, source_id, type_id, resource_id, registration_id } =
      anchor.resource
    const info = member(group, anchor)
    if (!info || !registration_id || anchor.media_info_is_target === false) continue
    if (action === 'expand') {
      if (!nonempty(info.expand_label)) continue
    } else {
      if (media_source !== 'themoviedb' || !nonempty(info.scope_id) || info.scope_id !== group.info.scope_id) continue
      if (action === 'subscribe' && info.can_subscribe !== true) continue
    }
    const path = action === 'expand' ? 'search/resource/group' : 'subscribe/resource/group'
    const body = {
      media_source,
      media_type,
      media_id,
      season,
      source_id,
      type_id,
      resource_id,
      registration_id,
      group_id: info.id,
    }
    return { anchor, info, path, body }
  }
}

/** 补查只覆盖旧候选的完整分组关系。是否还有后续页由宿主单独返回，即使本页为空也要更新。 */
export function appendGroupResults(
  items: ResourceContext[],
  request: NonNullable<ReturnType<typeof groupRequest>>,
  response: unknown,
) {
  if (
    !response ||
    typeof response !== 'object' ||
    !('items' in response) ||
    !Array.isArray(response.items) ||
    !('has_more' in response) ||
    typeof response.has_more !== 'boolean'
  )
    throw new Error('Invalid group response')
  const { anchor, info } = request
  const scope = resourceScope(anchor.resource)
  const matches = (item: ResourceContext) => resourceScope(item.resource) === scope
  const incoming = new Map<string, ResourceContext>()
  for (const item of response.items) {
    if (!isResourceContext(item) || !matches(item) || !memberships(item.resource).some(group => group.id === info.id))
      continue
    incoming.set(item.resource.resource_id, item)
  }
  if (response.items.length && !incoming.size) throw new Error('Invalid group membership')
  let changed = false
  const merged = items.map(item => {
    if (!matches(item)) return item
    const { resource } = item
    const update = incoming.get(resource.resource_id)
    if (!update) return item
    incoming.delete(resource.resource_id)
    const groups = update.resource.groups
    if (JSON.stringify(groups) === JSON.stringify(resource.groups)) return item
    changed = true
    return { ...item, resource: { ...resource, groups } }
  })
  const results = [...merged, ...incoming.values()].map(item => {
    if (!matches(item)) return item
    const { resource } = item
    if (!resource.groups?.some(group => group.id === info.id && visible(group))) return item
    const groups = resource.groups.map(group =>
      group.id === info.id && visible(group)
        ? { ...group, expand_label: response.has_more ? info.expand_label : undefined }
        : group,
    )
    return { ...item, resource: { ...resource, groups } }
  })
  return { results, changed: changed || incoming.size > 0, hasMore: response.has_more }
}

/** 先筛选再聚合。展示行用独立对象，让同一首条视频在各分组中拥有不同的虚拟网格键。 */
export function groupResources(items: ResourceContext[], original: boolean, single: boolean) {
  const groups = new Map<ResourceContext, ResourceGroupView>()
  const byKey = new Map<string, ResourceGroupView>()
  const heads: ResourceContext[] = []
  const sorted = sortOnline(items, original)
  const seen = new Set<string>()

  function append(item: ResourceContext, info: ResourceGroup) {
    const key = JSON.stringify([resourceScope(item.resource), info.id])
    const identity = JSON.stringify([key, item.resource.type_id, item.resource.resource_id])
    if (seen.has(identity)) return
    seen.add(identity)
    const group = byKey.get(key)
    if (group) {
      group.items.push(item)
      return
    }
    const head = { ...item }
    const created = { key, items: [item], info: { ...info, page_url: resourceDisplayUrl(info.page_url) } }
    byKey.set(key, created)
    groups.set(head, created)
    heads.push(head)
  }

  for (const item of sorted) {
    const groups = memberships(item.resource).filter(visible)
    if (groups.length) for (const group of groups) append(item, group)
    else heads.push(item)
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
