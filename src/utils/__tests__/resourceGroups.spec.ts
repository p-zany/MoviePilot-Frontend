import { describe, expect, it } from 'vitest'
import type { ResourceContext, SearchResource } from '@/api/types'
import { appendAuthorResults, episodeCoverage, groupResources, playlistOptions } from '@/utils/resourceGroups'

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

describe('频道聚合与播放列表', () => {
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
    const grouped = groupResources(entries, false, 'channel', false)
    expect(grouped.heads).toEqual([entries[0], ...entries.slice(2)])
    expect(grouped.groups.size).toBe(5)
    expect(grouped.groups.get(grouped.heads[0])?.items).toEqual(entries.slice(0, 2))
    expect(groupResources(entries, false, 'videos', false).heads).toEqual(entries)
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
      const grouped = groupResources(entries, original, 'channel', false)
      return grouped.groups.get(grouped.heads[0])?.items.map(item => item.resource.resource_id)
    }
    expect(order(false)).toEqual(['high', '1a', '1b', '18', 'unknown'])
    expect(order(true)).toEqual(['1a', '18', 'unknown', 'high', '1b'])
    expect(groupResources(entries, false, 'videos', false).heads.map(item => item.resource.resource_id)).toEqual(
      order(false),
    )
    expect(groupResources(entries, true, 'videos', false).heads.map(item => item.resource.resource_id)).toEqual(
      order(true),
    )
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
    const { heads, groups } = groupResources(entries, false, 'playlist', false)
    expect(heads).toHaveLength(6)
    expect(heads[0]).not.toBe(heads[1])
    expect(new Set([...groups.values()].map(group => group.key)).size).toBe(5)
    expect(groups.get(heads[0])?.items).toEqual(entries.slice(0, 2))
    expect(groups.get(heads[1])?.items).toEqual([entries[0]])
    expect(heads[5]).toBe(entries[5])
  })

  it('同一视频补充列表时保留交付身份、权限和疑点；拒绝过期及跨作者返回', () => {
    const anchor = video('old', {
      episodes: [],
      episode_choices: [3],
      match_warning: '原标题未知',
      playlists: [playlist],
    })
    const added = video('old', {
      playlists: [playlist, { ...playlist, id: 'B' }],
      episodes: [10],
      title: '新标题',
      can_download: false,
    })
    const { results, changed } = appendAuthorResults([anchor], anchor, [
      added,
      added,
      video('unregistered', { registration_id: 'expired' }),
      video('other', { author_id: 'other' }),
      video('wrongType', { type_id: 'other' }),
      video('season', { season: 1 }),
      null,
    ])
    expect(changed).toBe(true)
    expect(results).toEqual([
      { resource: { ...anchor.resource, can_expand: false, playlists: added.resource.playlists } },
    ])
    expect(anchor.resource.playlists).toHaveLength(1)
    expect(playlistOptions(results).map(list => list.count)).toEqual([1, 1])
    expect(appendAuthorResults([anchor], anchor, [anchor]).changed).toBe(false)
    expect(appendAuthorResults([anchor], video('old'), [added]).results).toEqual([anchor])
  })

  it('按来源和列表编号统计相关视频，跨发布者但不重复统计单个视频所属的同一列表', () => {
    const entries = [
      video('1', { playlists: [playlist, playlist] }),
      video('2', { author_id: 'other', playlists: [playlist] }),
      video('3', {
        source_id: 'other',
        playlists: [{ ...playlist, page_url: 'https://video.example/playlist?list=A&token=B' }],
      }),
    ]
    expect(playlistOptions(entries)).toMatchObject([
      { count: 2, url: playlist.page_url },
      { count: 1, url: undefined },
    ])
  })

  it('列表选项按可见视频去重计数，只有低匹配的选项仍可恢复', () => {
    const high = video('good', { playlists: [playlist] })
    const low = video('weak', { match_level: 'low', playlists: [playlist, { ...playlist, id: 'B' }] })
    const entries = [high, high, low]
    expect(playlistOptions(entries, new Set([high])).map(list => list.count)).toEqual([1, 0])
    expect(playlistOptions(entries, new Set(entries)).map(list => list.count)).toEqual([2, 1])
    expect(
      [...groupResources(entries, false, 'playlist', false).groups.values()].map(group => group.items.length),
    ).toEqual([2, 1])
  })
})
