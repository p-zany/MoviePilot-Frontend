import type { ResourceContext, ResourceDownloadSelection, SearchResource } from '@/api/types'

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** 展示名称只读宿主返回的注册信息，兼容没有展示字段的旧搜索结果。 */
export function resourceSourceName({ source_id, source_name }: SearchResource): string {
  if (!nonempty(source_name) || source_name.trim() !== source_name || [...source_name].length > 128) return source_id
  return /[:=]/.test(source_name) || [...source_name].some(char => char < ' ' || char.charCodeAt(0) === 127)
    ? source_id
    : source_name
}

// 对齐宿主公开链接的路径和查询参数约定，不将播放器、下载入口或票据当作展示地址。
const privateSegment =
  /^(?:\.{1,2}|play|playback|videoplayback|stream|download|strm|token|ticket|passkey|signature|sig|secret|auth|authorization|cookie|password|api[_-]?key|access[_-]?token|credential|.*\.(?:strm|m3u8?|mpd|mp4|mkv|webm|ts|torrent))$/i
const displayParam = /^(id|v|list|video_id|item_id|clip_id|w|h|width|height)=[a-z0-9._~-]+$/

function validDisplayQuery(query: string) {
  const seen = new Set<string>()
  for (const pair of query.toLowerCase().split('&')) {
    const key = displayParam.exec(pair)?.[1]
    if (!key || seen.has(key)) return false
    seen.add(key)
  }
  return true
}

/** 先检查原文，再交给浏览器解析，避免凭据、反斜杠、控制字符及特殊 IP 写法被自动纠正。 */
export function resourceDisplayUrl(value: unknown): string | undefined {
  if (!nonempty(value) || value.length > 2048) return
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[a-z0-9._~/-]*)?(?:\?([a-z0-9._~=&-]+))?$/i.exec(value)
  if (!match) return
  const [, host, path = '', query] = match
  if (
    host.length > 253 ||
    !/\.[a-z]{2,63}$/i.test(host) ||
    host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
    /\.(?:localhost|local|localdomain|internal|lan|home|arpa)$/i.test(host) ||
    path.includes('//') ||
    path.split('/').some(segment => privateSegment.test(segment)) ||
    (query && !validDisplayQuery(query))
  )
    return
  try {
    const url = new URL(value)
    if (url.hostname === host.toLowerCase()) return url.href
  } catch {
    return
  }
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
export function formatResourceEpisode(season: number, episode: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `S${pad(season)} E${pad(episode)}`
}

/** 只显示候选自身的季集，不使用当前请求补全。 */
export function resourceEpisode(resource: SearchResource): string {
  return isSingleEpisode(resource) ? formatResourceEpisode(resource.season, resource.episodes[0]) : ''
}

/** 未声明集号时仅允许宿主明确列出的正整数，不从标题或查询参数猜测。 */
export function resourceEpisodeChoices({ resource }: ResourceContext): number[] {
  const { media_type, season, episodes, episode_choices, match_warning } = resource
  if (
    media_type !== '电视剧' ||
    season == null ||
    !Number.isSafeInteger(season) ||
    season < 0 ||
    (episodes != null && (!Array.isArray(episodes) || episodes.length)) ||
    !nonempty(match_warning) ||
    !Array.isArray(episode_choices) ||
    !episode_choices.every(number => Number.isSafeInteger(number) && number > 0)
  )
    return []
  return [...new Set(episode_choices)]
}

/** 只复制宿主允许的单部电影或单集身份；有明确集号时禁止覆盖。 */
export function resourceDownloadSelection(context: ResourceContext, choice?: number): ResourceDownloadSelection | null {
  if (!isResourceContext(context) || context.media_info_is_target === false) return null
  const { type_id, source_id, resource_id, media_source, media_type, media_id, season, episodes, can_download } =
    context.resource
  if (
    context.resource.view_only ||
    can_download !== true ||
    media_source !== 'themoviedb' ||
    typeof media_id !== 'string' ||
    !/^[1-9]\d{0,8}$/.test(media_id) ||
    type_id.length > 128 ||
    source_id.length > 128 ||
    resource_id.length > 256
  )
    return null
  if (context.resource.match_warning != null && !nonempty(context.resource.match_warning)) return null
  const identity = { type_id, source_id, resource_id, media_source: 'themoviedb', media_id } as const
  if (choice !== undefined) {
    if (season == null || !resourceEpisodeChoices(context).includes(choice)) return null
    return { ...identity, media_type: '电视剧', season, episodes: [choice] }
  }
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
