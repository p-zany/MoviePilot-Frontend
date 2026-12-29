import type { ResourceContext } from '@/api/types'
import { resourceDownloadSelection, resourceEpisodeChoices, resourceVersionKey } from './resourceDownload'
import { batchMembers, resourceScope, type ResourceGroupView } from './resourceGroups'

/** 一行对应一个真实集号。已识别的版本与需要人工指定的版本分开。 */
export interface EpisodeRow {
  episode: number
  inLibrary: boolean
  matched: string[]
  manual: string[]
  viewOnly: boolean
}

function validNumbers(numbers?: number[]): numbers is number[] {
  return Boolean(
    Array.isArray(numbers) &&
    numbers.length &&
    numbers.length <= 1000 &&
    numbers.every(n => Number.isSafeInteger(n) && n > 0),
  )
}

/** 只允许手动搜索中的实际集号，不以 season_episode_count 推算范围。 */
export function batchNumbers(group: ResourceGroupView) {
  const items = batchMembers(group)
  const numbers = items[0]?.resource.season_episode_numbers
  if (!validNumbers(numbers)) return []
  const scope = resourceScope(items[0].resource)
  const allowed = new Set(numbers)
  if (
    allowed.size !== numbers.length ||
    !items.every(({ resource }) => {
      const other = resource.season_episode_numbers
      return (
        Boolean(resource.registration_id) &&
        resource.media_source === 'themoviedb' &&
        resource.media_type === '电视剧' &&
        resourceScope(resource) === scope &&
        validNumbers(other) &&
        other.length === numbers.length &&
        new Set(other).size === numbers.length &&
        other.every(n => allowed.has(n))
      )
    })
  )
    return []
  return [...allowed].sort((a, b) => a - b)
}

/** 仅接收组内当前可见、宿主允许入库的版本；缺集可从宿主批准的手动选集范围补齐。 */
export function planEpisodes(group: ResourceGroupView, all: ResourceContext[], delivered: ReadonlyMap<string, number>) {
  const numbers = batchNumbers(group)
  if (!numbers.length) return []
  const scope = resourceScope(group.items[0].resource)
  const library = new Set<number>()
  for (const item of all) {
    if (resourceScope(item.resource) !== scope) continue
    if (validNumbers(item.resource.library_episodes)) {
      for (const n of item.resource.library_episodes) library.add(n)
    }
    const done = delivered.get(resourceVersionKey(item))
    if (done) library.add(done)
  }
  const rows = new Map<number, EpisodeRow>()
  for (const episode of numbers)
    rows.set(episode, { episode, inLibrary: library.has(episode), matched: [], manual: [], viewOnly: false })
  for (const item of batchMembers(group)) {
    const key = resourceVersionKey(item)
    if (delivered.has(key)) continue
    const selection = resourceDownloadSelection(item)
    if (selection?.media_type === '电视剧') {
      rows.get(selection.episodes[0])?.matched.push(key)
      continue
    }
    if (item.resource.view_only && item.resource.episodes?.length === 1) {
      const row = rows.get(item.resource.episodes[0])
      if (row) row.viewOnly = true
      continue
    }
    const choices = resourceEpisodeChoices(item)
    if (choices.length && resourceDownloadSelection(item, choices[0])) {
      for (const n of choices) rows.get(n)?.manual.push(key)
    }
  }
  return [...rows.values()]
}
