import type { InjectionKey } from 'vue'
import type { ResourceContext } from '@/api/types'
import {
  resourceDisplayUrl,
  resourceDownloadSelection,
  resourceDuration,
  resourceEpisode,
  resourceSourceName,
  resourceVersionKey,
} from '@/utils/resourceDownload'

/** 仅呈现公开属性，卡片和确认弹窗共用同一份版本信息。 */
export function describeVersion(context: ResourceContext) {
  const { resource, media_info } = context
  const channel = resource.attributes?.channel
  return {
    key: resourceVersionKey(context),
    source: resourceSourceName(resource),
    pageUrl: resourceDisplayUrl(resource.page_url),
    thumbnailUrl: resourceDisplayUrl(resource.thumbnail_url),
    resolution: resource.resolution,
    channel: typeof channel === 'string' ? channel : '',
    verified: resource.attributes?.verified === true,
    duration: resourceDuration(resource.duration_seconds),
    episode: resourceEpisode(resource),
    warning: typeof resource.match_warning === 'string' ? resource.match_warning.trim() : '',
    mediaTitle: media_info?.title_year || media_info?.title,
    title: resource.title,
    id: resource.resource_id,
    selection: resourceDownloadSelection(context),
  }
}

/** 只有当前搜索批次里的版本可以发起入库。回执保存在结果页，虚拟滚动回收卡片时不会丢失。 */
export type ResourceOutcome = 'success' | 'failed' | 'denied'
interface ResourceCardState {
  version: ReturnType<typeof describeVersion>
  canSubmit: boolean
  disabled: boolean
  pending: boolean
  outcome?: ResourceOutcome
  openConfirmation: () => void
}

export const resourceCardKey: InjectionKey<(key: string) => ResourceCardState | undefined> = Symbol('resource-card')
