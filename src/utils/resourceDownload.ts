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
    resource.registration_id,
  ])
}

/** 仅对宿主允许交付的单部 TMDb 电影生成请求。按白名单逐项复制，忽略所有展示属性。 */
export function resourceDownloadSelection(context: ResourceContext): ResourceDownloadSelection | null {
  if (!isResourceContext(context) || context.media_info_is_target === false) return null
  const { type_id, source_id, resource_id, media_source, media_type, media_id, season, episodes, can_download } =
    context.resource
  if (
    can_download !== true ||
    season != null ||
    (episodes && episodes.length) ||
    media_source !== 'themoviedb' ||
    media_type !== '电影' ||
    typeof media_id !== 'string' ||
    !/^[1-9]\d{0,8}$/.test(media_id) ||
    type_id.length > 128 ||
    source_id.length > 128 ||
    resource_id.length > 256
  )
    return null
  return { type_id, source_id, resource_id, media_source: 'themoviedb', media_type, media_id }
}

/** 保留秒数以便比较相近片长，未知时长不当成零秒。 */
export function resourceDuration(seconds?: number | null): string {
  if (!seconds || !Number.isSafeInteger(seconds) || seconds < 0) return ''
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${hours ? `${hours}:` : ''}${pad(minutes)}:${pad(seconds % 60)}`
}
