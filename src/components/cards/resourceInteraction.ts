import type { InjectionKey } from 'vue'
import type { ResourceContext } from '@/api/types'
import type { ResourceGroup } from '@/utils/resourceGroups'
import {
  resourceDisplayUrl,
  resourceDownloadSelection,
  resourceDuration,
  resourceEpisode,
  resourceEpisodeChoices,
  formatResourceEpisode,
  resourceSourceName,
  resourceVersionKey,
} from '@/utils/resourceDownload'

/** 仅呈现公开属性，卡片和确认弹窗共用同一份版本信息。 */
export function describeVersion(context: ResourceContext) {
  const { resource, media_info } = context
  const channel = resource.author_name || resource.attributes?.channel
  const choices = resourceEpisodeChoices(context)
  const canChoose = choices.length > 0 && Boolean(resourceDownloadSelection(context, choices[0]))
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
    mediaId: resource.media_id,
    selection: resourceDownloadSelection(context),
    level: resource.match_level,
    viewOnly: resource.view_only,
    choices: canChoose ? choices.map(value => ({ value, title: formatResourceEpisode(resource.season!, value) })) : [],
    choose: (choice: number) => resourceDownloadSelection(context, choice),
  }
}

/** 只有当前搜索批次里的版本可以发起入库。回执保存在结果页，虚拟滚动回收卡片时不会丢失。 */
export type ResourceOutcome = 'success' | 'failed' | 'denied' | 'expired'
interface ResourceCardState {
  version: ReturnType<typeof describeVersion>
  canSubmit: boolean
  disabled: boolean
  pending: boolean
  outcome?: ResourceOutcome
  openConfirmation: () => void
}

export const resourceCardKey: InjectionKey<(key: string) => ResourceCardState | undefined> = Symbol('resource-card')

/** 整季操作由结果页统一托管，卡片被虚拟网格回收不会重复提交或关闭交付进度。 */
export type GroupAction = 'batch' | 'subscribe'
export const groupActionKey: InjectionKey<
  (
    group: ResourceGroup,
    title: string,
  ) =>
    | {
        batch: boolean
        subscribe: boolean
        manage: boolean
        disabled: boolean
        open: (action: GroupAction) => void
      }
    | undefined
> = Symbol('group-action')
