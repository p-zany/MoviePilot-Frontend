import { describe, expect, it } from 'vitest'
import type { ResourceContext, SearchResource } from '@/api/types'
import {
  appendGroupResults,
  episodeCoverage,
  groupRequest,
  groupResources,
  uniqueResources,
} from '@/utils/resourceGroups'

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
      author_id: 'author',
      author_name: '同名发布者',
      can_expand: true,
      can_download: true,
      match_level: 'possible',
      ...patch,
    },
  }
}
const playlist = { id: 'A', title: '同名列表', page_url: 'https://video.example/playlist?list=A' }

const more = { ...playlist, can_expand: true }

function groupsFor(entries: ResourceContext[]) {
  return [...groupResources(entries, false, false).groups.values()]
}

describe('播放列表优先与频道聚合', () => {
  it('按来源、稳定发布者、媒体和季分组，电影与缺失频道的条目不折叠', () => {
    const entries = [
      video('1'),
      video('2'),
      video('3', { author_id: 'other' }),
      video('4', { source_id: 'second' }),
      video('5', { season: 1 }),
      video('6', { media_id: '1397' }),
      video('7', { author_id: null }),
      video('8', { author_id: null }),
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

  it('区分同名的跨来源、跨剧和跨季播放列表，同一视频可分别作为不同列表的封面', () => {
    const lists = [playlist, playlist, { ...playlist, id: 'B' }]
    const entries = [
      video('first', { playlists: lists }),
      video('second', { author_id: 'other', playlists: [playlist] }),
      video('third', { source_id: 'second', playlists: [playlist] }),
      video('fourth', { season: 2, playlists: [playlist] }),
      video('fifth', { media_id: '1397', playlists: [playlist] }),
      video('unlisted'),
    ]
    const { heads, groups } = groupResources(entries, false, false)
    expect(heads).toHaveLength(6)
    expect(heads[0]).not.toBe(heads[1])
    expect(new Set([...groups.values()].map(group => group.key)).size).toBe(6)
    expect(groups.get(heads[0])?.items).toEqual(entries.slice(0, 2))
    expect(groups.get(heads[1])?.items).toEqual([entries[0]])
    expect(groups.get(heads[5])?.items).toEqual([entries[5]])
    expect(groups.get(heads[5])?.playlist).toBeUndefined()
  })

  it('先按视频身份合并不同收录关系，保留发布者与入库目标，同名和缺失编号不推断收录', () => {
    const first = video('one', { playlists: [playlist] })
    const second = video('one', { author_id: 'different', episodes: [5], playlists: [{ ...playlist, id: 'B' }] })
    const channel = video('two', { playlists: [{ ...playlist, id: ' ' }] })
    const isolated = video('three', { author_id: null, playlists: [{ ...playlist, id: '' }] })
    const merged = uniqueResources([first, second, first, channel, isolated])
    expect(merged).toHaveLength(3)
    expect(merged[0].resource).toMatchObject({ author_id: 'author', episodes: [1] })
    const { heads, groups } = groupResources(merged, false, false)
    expect(heads).toHaveLength(4)
    expect(groups.get(heads[0])?.items).toEqual([merged[0]])
    expect(groups.get(heads[1])?.items).toEqual([merged[0]])
    expect(groups.get(heads[2])?.items).toEqual([channel])
    expect(heads[3]).toBe(isolated)
    expect(first.resource.playlists).toEqual([playlist])
  })

  it('列表外链使用白名单校验，列表和频道不能相互借用权限', () => {
    const badLink = { ...playlist, page_url: 'https://video.example/playlist?list=A&token=B' }
    const groups = groupsFor([
      video('1', { playlists: [badLink] }),
      video('2', { playlists: [more], source_id: 'other', can_expand: false, author_id: null }),
      video('3', { can_expand: false }),
      video('4', { registration_id: undefined, playlists: [more] }),
    ])
    expect(groups[0].playlist?.url).toBeUndefined()
    expect(groups[1].playlist?.url).toBe(playlist.page_url)
    expect(groups.map(group => groupRequest(group)?.path)).toEqual([
      undefined,
      'search/resource/playlist',
      undefined,
      undefined,
    ])
  })

  it('频道补查只补充同注册批次、同作者和同季的收录，不重开已读列表或改变已有视频', () => {
    const anchor = video('old', { episodes: [], episode_choices: [3], match_warning: '原标题未知' })
    const listed = video('listed', { playlists: [playlist] })
    const entries = [anchor, listed]
    const request = groupRequest(groupsFor(entries)[0])!
    const update = video('old', {
      playlists: [more, { ...more, id: 'B' }],
      episodes: [10],
      title: '新标题',
      can_download: false,
    })
    const { results, changed } = appendGroupResults(entries, request, [
      update,
      update,
      video('unregistered', { registration_id: 'expired' }),
      video('other', { author_id: 'other' }),
      video('wrongType', { type_id: 'other' }),
      video('season', { season: 1 }),
      null,
    ])
    expect(changed).toBe(true)
    expect(results).toHaveLength(2)
    expect(results[0].resource).toEqual({
      ...anchor.resource,
      can_expand: false,
      playlists: [
        { ...more, can_expand: false },
        { ...more, id: 'B' },
      ],
    })
    expect(anchor.resource.playlists).toBeUndefined()
    expect(groupsFor(results).map(group => groupRequest(group)?.path)).toEqual([undefined, 'search/resource/playlist'])
    expect(appendGroupResults(entries, request, [anchor]).changed).toBe(false)
  })

  it('仅接受目标列表内的同季视频，补读时跨频道合并并按本次结果统一更新该列表状态', () => {
    const anchor = video('first', { playlists: [more, { ...more, id: 'B' }] })
    const old = video('other', { author_id: 'channel2', can_download: false })
    const entries = [anchor, old]
    const request = groupRequest(groupsFor(entries)[0])!
    const outside = [
      video('none'),
      video('different', { playlists: [{ ...more, id: 'C' }] }),
      video('expired', { playlists: [more], registration_id: 'old' }),
      video('otherShow', { playlists: [more], media_id: 'another' }),
      video('otherSource', { playlists: [more], source_id: 'other' }),
    ]
    expect(() => appendGroupResults(entries, request, outside)).toThrow()
    const { results } = appendGroupResults(entries, request, [
      ...outside,
      video('other', { playlists: [playlist], episodes: [8], match_warning: '误改' }),
      video('second', { playlists: [more] }),
    ])
    expect(results).toHaveLength(3)
    expect(results[1].resource).toEqual({ ...old.resource, playlists: [more] })
    const [first, second] = groupsFor(results)
    expect(first.items).toHaveLength(3)
    expect(second.items).toHaveLength(1)
    const closed = appendGroupResults(results, groupRequest(first)!, [])
    expect(closed.changed).toBe(false)
    expect(groupsFor(closed.results).map(group => groupRequest(group)?.body)).toEqual([
      undefined,
      expect.objectContaining({ playlist_id: 'B' }),
    ])
    expect(closed.results.every(item => item.resource.can_expand)).toBe(true)
  })
})
