import type { ResourceContext, ResourceDownloadSelection, SearchResource } from '@/api/types'

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** 卡片和站点筛选共用宿主返回的来源标识，忽略插件自定义展示字段。 */
export function resourceSourceName({ source_id }: SearchResource): string {
  return source_id === 'youtube' ? 'YouTube' : source_id
}

/** 种子也可能携带 resource，必须先核对种子字段与内置类型。 */
export function isResourceContext(value: unknown): value is ResourceContext {
  if (!value || typeof value !== 'object' || !('resource' in value)) return false
  if ('torrent_info' in value && value.torrent_info != null) return false
  if (!value.resource || typeof value.resource !== 'object') return false
  const resource = value.resource as Partial<SearchResource>
  return (
    nonempty(resource.title) &&
    nonempty(resource.resource_id) &&
    nonempty(resource.source_id) &&
    resource.source_id.length <= 128 &&
    /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/.test(resource.source_id) &&
    resource.source_id !== 'builtin.bt' &&
    nonempty(resource.type_id) &&
    resource.type_id !== 'bt.torrent'
  )
}

/** 不使用序号、标题或频道名作为状态键，避免同名版本和不同搜索批次共用回执。 */
export function resourceVersionKey({ resource }: ResourceContext): string {
  return JSON.stringify([
    resource.type_id,
    resource.source_id,
    resource.resource_id,
    resource.media_source,
    resource.media_type,
    resource.media_id,
    resource.season,
    resource.episodes,
    resource.registration_id,
  ])
}

/** 单集身份必须来自资源本身。第零季为特别篇，不能当作未指定。 */
function isSingleEpisode(resource: SearchResource): resource is SearchResource & {
  media_type: '电视剧'
  season: number
  episodes: [number]
} {
  const { media_type, season, episodes } = resource
  return (
    media_type === '电视剧' &&
    season != null &&
    Number.isSafeInteger(season) &&
    season >= 0 &&
    Array.isArray(episodes) &&
    episodes.length === 1 &&
    Number.isSafeInteger(episodes[0]) &&
    episodes[0] > 0
  )
}

/** 与种子的季集筛选值共用 “S01 E01” 格式。 */
export function resourceEpisode(resource: SearchResource): string {
  if (!isSingleEpisode(resource)) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `S${pad(resource.season)} E${pad(resource.episodes[0])}`
}

/** 仅对宿主允许交付的单部电影或单集生成请求。按白名单逐项复制，忽略所有展示属性。 */
export function resourceDownloadSelection(context: ResourceContext): ResourceDownloadSelection | null {
  if (!isResourceContext(context) || context.media_info_is_target === false) return null
  const { type_id, source_id, resource_id, media_source, media_type, media_id, season, episodes, can_download } =
    context.resource
  if (
    can_download !== true ||
    media_source !== 'themoviedb' ||
    typeof media_id !== 'string' ||
    !/^[1-9]\d{0,8}$/.test(media_id) ||
    type_id.length > 128 ||
    source_id.length > 128 ||
    resource_id.length > 256
  )
    return null
  const identity = { type_id, source_id, resource_id, media_source: 'themoviedb', media_id } as const
  if (isSingleEpisode(context.resource)) {
    return {
      ...identity,
      media_type: '电视剧',
      season: context.resource.season,
      episodes: [context.resource.episodes[0]],
    }
  }
  if (media_type !== '电影' || season != null || (episodes != null && (!Array.isArray(episodes) || episodes.length)))
    return null
  return { ...identity, media_type }
}

/** 保留秒数以便比较相近片长，未知时长不当成零秒。 */
export function resourceDuration(seconds?: number | null): string {
  if (!seconds || !Number.isSafeInteger(seconds) || seconds < 0) return ''
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${hours ? `${hours}:` : ''}${pad(minutes)}:${pad(seconds % 60)}`
}
