import { describe, expect, it } from 'vitest'
import type { ResourceContext, SearchResource } from '@/api/types'
import { appendAuthorResults, groupResources, playlistOptions, resourceAuthorKey } from '@/utils/resourceGroups'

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
    const grouped = groupResources(entries, false, false, false)
    expect(grouped.heads).toEqual([entries[0], ...entries.slice(2)])
    expect(grouped.groups.size).toBe(5)
    expect(grouped.groups.get(resourceAuthorKey(entries[0]))).toEqual(entries.slice(0, 2))
    expect(groupResources(entries, false, true, false).heads).toEqual(entries)
  })

  it('同级匹配按单集排序，未知靠后；切换来源顺序能重现原序', () => {
    const entries = [
      video('unknown', { episodes: [], source_order: 2 }),
      video('18', { episodes: [18], source_order: 1 }),
      video('1a', { source_order: 0 }),
      video('1b', { source_order: 4 }),
      video('high', { episodes: [3], match_level: 'high', source_order: 3 }),
    ]
    const order = (original: boolean) =>
      groupResources(entries, original, false, false)
        .groups.get(resourceAuthorKey(entries[0]))
        ?.map(item => item.resource.resource_id)
    expect(order(false)).toEqual(['high', '1a', '1b', '18', 'unknown'])
    expect(order(true)).toEqual(['1a', '18', 'unknown', 'high', '1b'])
    expect(groupResources(entries, false, true, false).heads.map(item => item.resource.resource_id)).toEqual(
      order(false),
    )
    expect(groupResources(entries, true, true, false).heads.map(item => item.resource.resource_id)).toEqual(order(true))
    expect(entries[0].resource.resource_id).toBe('unknown')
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
})
