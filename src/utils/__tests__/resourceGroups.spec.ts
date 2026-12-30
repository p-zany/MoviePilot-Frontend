import { describe, expect, it } from 'vitest'
import { resourceVersionKey } from '@/utils/resourceDownload'
import { batchNumbers, planEpisodes } from '@/utils/resourceEpisodes'
import type { ResourceContext, SearchResource } from '@/api/types'
import {
  appendGroupResults,
  episodeCoverage,
  filterOnline,
  groupResolution,
  groupRequest,
  groupResources,
  uniqueResources,
} from '@/utils/resourceGroups'

const standard = { id: 'standard', title: '标准版', label: '版本', expand_label: '查找更多版本', can_batch: true }
const edition = {
  id: 'edition',
  title: '同名版本',
  label: '语言',
  page_url: 'https://video.example/edition?id=A',
  scope_id: 'speaking-de',
  can_batch: true,
}
const more = { ...edition, expand_label: '查看后续' }
function video(id: string, patch: Partial<SearchResource> = {}): ResourceContext {
  return {
    resource: {
      source_id: 'first',
      type_id: 'video',
      resource_id: id,
      media_type: '电视剧',
      media_source: 'themoviedb',
      media_id: '1396',
      season: 0,
      episodes: [1],
      title: '标题 ' + id,
      registration_id: 'batch',
      byline: '同名发布者',
      groups: [standard],
      can_download: true,
      match_level: 'possible',
      ...patch,
    },
  }
}
function groupsFor(entries: ResourceContext[]) {
  return [...groupResources(entries, false, false).groups.values()]
}

describe('在线清晰度', () => {
  it('只折叠已知低于 720p 的视频，保留未知或其他格式，并独立统计低匹配', () => {
    const hd = video('hd', { resolution: '720p' })
    const legacy = video('legacy', { resolution: '4K' })
    const unknown = video('unknown', { resolution: null })
    const sd = video('sd', { resolution: '719p' })
    const both = video('both', { resolution: '360P', match_level: 'low' })
    const items = [hd, legacy, unknown, sd, both]
    expect(filterOnline(items, false, false)).toEqual({
      visible: [hd, legacy, unknown],
      lowCount: 1,
      lowResolutionCount: 2,
      hiddenCount: 2,
    })
    expect(filterOnline(items, true, false).visible).toEqual([hd, legacy, unknown])
    expect(filterOnline(items, false, true).visible).toEqual([hd, legacy, unknown, sd])
    expect(filterOnline(items, true, true).visible).toEqual(items)
  })

  it('组内只汇总明确的清晰度，混合来源不能把最高分辨率当成全部', () => {
    const hd = video('hd', { resolution: '1080p' })
    const unknown = video('unknown')
    expect(groupResolution([unknown])).toBeUndefined()
    expect(groupResolution([hd, unknown])).toEqual({ range: '1080p', partial: true })
    expect(groupResolution([hd, video('other', { resolution: '720p' })])).toEqual({
      range: '720p–1080p',
      partial: false,
    })
  })
})

describe('来源声明的分组', () => {
  it('按来源、稳定组号、媒体和季分组，电影与缺失分组的条目不折叠', () => {
    const entries = [
      video('1'),
      video('2'),
      video('3', { groups: [{ ...standard, id: 'other' }] }),
      video('4', { source_id: 'second' }),
      video('5', { season: 1 }),
      video('6', { media_id: '1397' }),
      video('7', { groups: [] }),
      video('8', { groups: [] }),
      video('9', { media_type: '电影' }),
      video('10', { media_type: '电影' }),
    ]
    const grouped = groupResources(entries, false, false)
    expect(grouped.heads).toEqual([entries[0], ...entries.slice(2)])
    expect(grouped.groups.size).toBe(5)
    expect(grouped.groups.get(grouped.heads[0])?.items).toEqual(entries.slice(0, 2))
  })

  it('同级匹配按单集排序，未知靠后；切换来源顺序能重现原序', () => {
    const entries = [
      video('unknown', { episodes: [], source_order: 2 }),
      video('18', { episodes: [18], source_order: 1 }),
      video('1a', { source_order: 0 }),
      video('1b', { source_order: 4 }),
      video('high', { episodes: [3], match_level: 'high', source_order: 3 }),
    ]
    const order = (original: boolean) => {
      const grouped = groupResources(entries, original, false)
      return grouped.groups.get(grouped.heads[0])?.items.map(item => item.resource.resource_id)
    }
    expect(order(false)).toEqual(['high', '1a', '1b', '18', 'unknown'])
    expect(order(true)).toEqual(['1a', '18', 'unknown', 'high', '1b'])
    expect(entries[0].resource.resource_id).toBe('unknown')
  })

  it('以分集资料为分母，识别集数去重并排除低匹配、未知、多集和只读项', () => {
    const entries = Array.from({ length: 35 }, (_, i) =>
      video(String(i), {
        season_episode_count: 32,
        episodes: [(i % 28) + 1],
      }),
    )
    entries.push(
      video('low', { episodes: [29], match_level: 'low' }),
      video('unknown', { episodes: [], episode_choices: [30] }),
      video('bundle', { episodes: [29, 30] }),
      video('trailer', { episodes: [31], view_only: true }),
      video('invalid', { episodes: [0] }),
    )
    expect(episodeCoverage(entries)).toEqual({ count: 28, total: 32 })
    expect(episodeCoverage([video('missing', { episodes: [5] })])).toEqual({ count: 1, total: undefined })
    expect(episodeCoverage([...entries, video('conflict', { season_episode_count: 36 })])).toEqual({
      count: 28,
      total: undefined,
    })
  })

  it('区分同名的跨来源、跨剧和跨季分组，同一视频可以同时作为两个组的封面', () => {
    const lists = [edition, edition, { ...edition, id: 'B' }]
    const entries = [
      video('first', { groups: lists }),
      video('second', { byline: '异名', groups: [edition] }),
      video('third', { source_id: 'second', groups: [edition] }),
      video('fourth', { season: 2, groups: [edition] }),
      video('fifth', { media_id: '1397', groups: [edition] }),
      video('unlisted'),
    ]
    const { heads, groups } = groupResources(entries, false, false)
    expect(heads).toHaveLength(6)
    expect(heads[0]).not.toBe(heads[1])
    expect(new Set([...groups.values()].map(group => group.key)).size).toBe(6)
    expect(groups.get(heads[0])?.items).toEqual(entries.slice(0, 2))
    expect(groups.get(heads[1])?.items).toEqual([entries[0]])
    expect(groups.get(heads[5])?.items).toEqual([entries[5]])
    expect(groups.get(heads[5])?.info).toEqual(expect.objectContaining(standard))
  })

  it('同一视频追加收录但不改写版本，组名与署名相同也不会触发自动聚合', () => {
    const first = video('one', { groups: [edition] })
    const second = video('one', { byline: '另一署名', episodes: [5], groups: [{ ...edition, id: 'B' }] })
    const standalone = video('two', { groups: [{ ...edition, id: '' }] })
    const hidden = video('three', { groups: [{ ...more, visible: false, can_subscribe: true }] })
    const merged = uniqueResources([first, second, first, standalone, hidden])
    expect(merged).toHaveLength(3)
    expect(merged[0].resource).toMatchObject({ byline: '同名发布者', episodes: [1] })
    const { heads, groups } = groupResources(merged, false, false)
    expect(heads).toHaveLength(4)
    expect(groups.size).toBe(2)
    expect(groups.get(heads[0])?.items).toEqual([merged[0]])
    expect(groups.get(heads[1])?.items).toEqual([merged[0]])
    expect(heads[2]).toBe(standalone)
    expect(heads[3]).toBe(hidden)
    expect(first.resource.groups).toEqual([edition])
  })

  it('分组外链使用白名单校验，不能借用其他组的补查权限', () => {
    const badLink = { ...edition, page_url: 'https://video.example/edition?id=A&token=B' }
    const groups = groupsFor([
      video('1', { groups: [badLink] }),
      video('2', { groups: [more], source_id: 'other' }),
      video('3', { groups: [{ ...standard, expand_label: ' ' }] }),
      video('4', { registration_id: undefined, groups: [more] }),
    ])
    expect(groups[0].info.page_url).toBeUndefined()
    expect(groups[1].info.page_url).toBe(edition.page_url)
    expect(groups.map(group => groupRequest(group)?.path)).toEqual([
      undefined,
      'search/resource/group',
      undefined,
      undefined,
    ])
  })

  it('补查可将旧组隐藏而保留原始入库目标，重新分组只使用宿主返回的完整成员关系', () => {
    const anchor = video('old', { episodes: [], episode_choices: [3], match_warning: '原标题未知' })
    const listed = video('listed', { groups: [edition] })
    const entries = [anchor, listed]
    const request = groupRequest(groupsFor(entries)[0])!
    const groups = [{ ...standard, visible: false }, edition, { ...more, id: 'B' }]
    const update = video('old', { groups, episodes: [10], title: '新标题', can_download: false })
    const { results, changed } = appendGroupResults(entries, request, {
      items: [
        update,
        update,
        video('unregistered', { registration_id: 'expired' }),
        video('other', { groups: [edition] }),
        video('wrongType', { type_id: 'other' }),
        video('season', { season: 1 }),
        null,
      ],
      has_more: false,
    })
    expect(changed).toBe(true)
    expect(results).toHaveLength(2)
    expect(results[0].resource).toEqual({ ...anchor.resource, groups })
    expect(anchor.resource.groups).toEqual([standard])
    expect(groupsFor(results).map(group => groupRequest(group)?.path)).toEqual([undefined, 'search/resource/group'])
    expect(appendGroupResults(entries, request, { items: [anchor], has_more: false }).changed).toBe(false)
  })

  it('补查只接受同一来源、类型、剧季和注册中的目标组，空页也按 has_more 更新', () => {
    const anchor = video('first', { groups: [more, { ...more, id: 'B' }] })
    const old = video('other', { can_download: false })
    const entries = [anchor, old]
    const request = groupRequest(groupsFor(entries)[0])!
    const outside = [
      video('none'),
      video('different', { groups: [{ ...more, id: 'C' }] }),
      video('expired', { groups: [more], registration_id: 'old' }),
      video('otherShow', { groups: [more], media_id: 'another' }),
      video('otherSource', { groups: [more], source_id: 'other' }),
    ]
    for (const invalid of [
      [],
      null,
      { items: outside, has_more: false },
      { items: [] },
      { items: [], has_more: 'false' },
    ]) {
      expect(() => appendGroupResults(entries, request, invalid)).toThrow()
    }
    const { results } = appendGroupResults(entries, request, {
      items: [
        ...outside,
        video('other', { groups: [edition], episodes: [8], match_warning: '误改' }),
        video('second', { groups: [more] }),
      ],
      has_more: true,
    })
    expect(results).toHaveLength(3)
    expect(results[1].resource).toEqual({ ...old.resource, groups: [more] })
    const [first, second] = groupsFor(results)
    expect(first.items).toHaveLength(3)
    expect(second.items).toHaveLength(1)
    const pending = appendGroupResults(results, groupRequest(first)!, { items: [], has_more: true })
    expect(groupRequest(groupsFor(pending.results)[0])?.body.group_id).toBe('edition')
    const closed = appendGroupResults(pending.results, groupRequest(first)!, { items: [], has_more: false })
    expect(closed.changed).toBe(false)
    expect(groupsFor(closed.results).map(group => groupRequest(group)?.body)).toEqual([
      undefined,
      expect.objectContaining({ group_id: 'B' }),
    ])
  })
})

describe('整季选择与指定来源', () => {
  function episode(id: string, patch: Partial<SearchResource> = {}) {
    return video(id, { season_episode_numbers: [8, 1, 3], ...patch })
  }

  it('仅展示授权的真实集号，不从标题、顺序和总数推算，跨组可见当前季的回执', () => {
    const done = episode('done', { groups: [{ ...standard, id: 'other' }], episodes: [3] })
    const available = episode('version', { season_episode_numbers: [1, 3, 8] })
    const manual = episode('manual', { episodes: [], episode_choices: [1, 8, 9], match_warning: '未标注集号' })
    const items = [
      available,
      manual,
      episode('wrong', { episodes: [2] }),
      episode('preview', { episodes: [8], view_only: true }),
      episode('other', { episodes: [8], can_download: false }),
      episode('library', { episodes: [8], library_episodes: [1] }),
      episode('hidden', { episodes: [], episode_choices: [8], view_only: true, match_warning: '预告' }),
    ]
    const [group] = groupsFor(items)
    const rows = planEpisodes(
      group,
      [...items, done, episode('elsewhere', { season: 1, library_episodes: [8] })],
      new Map([[resourceVersionKey(done), 3]]),
    )
    expect(rows).toEqual([
      {
        episode: 1,
        inLibrary: true,
        matched: [resourceVersionKey(available)],
        manual: [resourceVersionKey(manual)],
        viewOnly: false,
      },
      { episode: 3, inLibrary: true, matched: [], manual: [], viewOnly: false },
      {
        episode: 8,
        inLibrary: false,
        matched: [resourceVersionKey(items[5])],
        manual: [resourceVersionKey(manual)],
        viewOnly: true,
      },
    ])
  })

  it('集号凭据缺失、冲突或越界时拒绝批量选集', () => {
    expect(batchNumbers(groupsFor([video('empty', { season_episode_count: 8 })])[0])).toEqual([])
    for (const patch of [
      { season_episode_numbers: [8, 8, 1] },
      { season_episode_numbers: [1, 2, 8] },
      { season_episode_numbers: [1, 3, 0] },
      { season_episode_numbers: Array.from({ length: 1001 }, (_, i) => i + 1) },
      { registration_id: '' },
    ]) {
      const group = groupsFor([episode('invalid', patch), episode('first')])[0]
      expect(batchNumbers(group)).toEqual([])
    }
  })

  it('每个操作从本组选择获准成员，隐藏或未声明持久范围不可绑定或管理', () => {
    const entries = [
      episode('readable', { groups: [more] }),
      episode('subscribable', { groups: [{ ...edition, can_subscribe: true }] }),
      episode('noScope', { groups: [{ ...standard, can_subscribe: true }] }),
    ]
    const [group, other] = groupsFor(entries)
    expect(groupRequest(group)?.anchor).toBe(entries[0])
    expect(groupRequest(group, 'subscribe')).toMatchObject({
      path: 'subscribe/resource/group',
      anchor: entries[1],
      body: { resource_id: 'subscribable', group_id: edition.id, registration_id: 'batch' },
    })
    expect(groupRequest(group, 'manage')?.anchor).toBe(entries[0])
    expect(groupRequest(other, 'subscribe')).toBeUndefined()
    expect(groupRequest(other, 'manage')).toBeUndefined()
    expect(groupRequest(groupsFor([{ ...entries[1], media_info_is_target: false }])[0], 'subscribe')).toBeUndefined()
  })
  it('同一候选跨组的批量许可独立，组内没有许可的候选也不能参与批量', () => {
    const enabled = { ...edition, can_batch: true }
    const disabled = { ...standard, can_batch: false }
    const sample = episode('a', { groups: [enabled, disabled] })
    const excluded = episode('b', { groups: [{ ...enabled, can_batch: false }], episodes: [3] })
    const [allowed, denied] = groupsFor([sample, excluded])
    expect(batchNumbers(allowed)).toEqual([1, 3, 8])
    expect(planEpisodes(allowed, [sample, excluded], new Map())[1].matched).toEqual([])
    expect(batchNumbers(denied)).toEqual([])
  })
})
