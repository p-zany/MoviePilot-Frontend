import type { ResourceContext } from '@/api/types'
import {
  isResourceContext,
  resourceDisplayUrl,
  resourceDownloadSelection,
  resourceDuration,
  resourceSourceName,
  resourceVersionKey,
} from '@/utils/resourceDownload'
import { describe, expect, it } from 'vitest'

const identity = {
  type_id: 'video.demo',
  source_id: 'example',
  resource_id: 'first',
  media_source: 'themoviedb',
  media_type: '电影',
  media_id: '1396',
}

const candidate: ResourceContext = {
  torrent_info: null,
  resource: {
    ...identity,
    title: '镜子',
    registration_id: 'current',
    duration_seconds: 6360,
    can_download: true,
  },
}

describe('扩展资源身份和操作', () => {
  it('使用注册来源显示品牌或来源标识，忽略扩展属性中的同名字段', () => {
    const resource = { ...candidate.resource, attributes: { source_name: 'untrusted' } }
    expect(resourceSourceName({ ...resource, source_name: '示范站' })).toBe('示范站')
    expect(resourceSourceName({ ...resource, source_name: '  ' })).toBe('example')
    expect(resourceSourceName({ ...resource, source_id: 'youtube' })).toBe('youtube')
    for (const name of [' 站名', '站名\n', 'https://example.org', 'a=b', 'x'.repeat(129)]) {
      expect(resourceSourceName({ ...resource, source_name: name })).toBe('example')
    }
    expect(resourceSourceName(resource)).toBe('example')
  })

  it('只接受无凭据的公开 HTTPS 定位地址，拒绝浏览器会规范化的危险输入', () => {
    for (const url of [
      'https://video.example/watch?v=clip-1',
      'https://video.example/playlist?list=list_1',
      'https://img.example/ab/thumb.jpg?w=320&h=180',
    ]) {
      expect(resourceDisplayUrl(url)).toBe(url)
    }
    for (const url of [
      null,
      1,
      '',
      '/local',
      '//video.example/',
      'javascript:alert(1)',
      'data:text/plain,abc',
      'http://video.example/',
      'https:/video.example/',
      'https:///video.example/',
      'https://host/',
      'https://user:pass@video.example/',
      'https://@video.example/',
      'https://video.example\\@other.example/',
      'https://video.example/\n',
      'https://video.example:8000/',
      'https://video.example/#token',
      'https://video.example/%2e%2e/page',
      'https://video.example/../page',
      'https://video.example//page',
      'https://video.example/v.m3u8',
      'https://video.example/stream/id',
      'https://video.example/secret/id',
      'https://video.example/access_token/id',
      'https://video.example/strm/id',
      'https://video.example/API-Key/id',
      'https://video.example/?id=1&ID=2',
      'https://video.example/?list=A&list=B',
      'https://video.example/?list=A&sig=B',
      'https://video.example/?id=1&&w=2',
      'https://video.example/?id=1&',
      'https://video.example/?v=clip&token=abc',
      'https://video.example/?next=https://other.example/',
      'https://localhost/',
      'https://host.local/',
      'https://host.localdomain/',
      'https://host.home/',
      'https://host.arpa/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://0x7f000001/',
      'https://0177.1/',
      'https://video.example/' + 'x'.repeat(2048),
    ])
      expect(resourceDisplayUrl(url)).toBeUndefined()
  })

  it('只分流无种子信息的有效扩展资源，内置 BT 资源仍按种子处理', () => {
    expect(isResourceContext(candidate)).toBe(true)
    expect(isResourceContext({ resource: candidate.resource })).toBe(true)
    expect(isResourceContext({ ...candidate, torrent_info: {} })).toBe(false)
    for (const resource of [
      null,
      {},
      { ...identity, title: ' ' },
      { ...candidate.resource, type_id: 'bt.torrent' },
      { ...candidate.resource, source_id: 'builtin.bt' },
      { ...candidate.resource, source_id: 'https://example.invalid/video' },
      { ...candidate.resource, resource_id: 123 },
    ]) {
      expect(isResourceContext({ resource })).toBe(false)
    }
  })

  it('只复制搜索结果的六项身份，版本、媒体及注册批次不同不能复用下载状态', () => {
    expect(resourceDownloadSelection(candidate)).toStrictEqual(identity)
    const key = resourceVersionKey(candidate)
    const withDisplay = {
      resource: {
        ...candidate.resource,
        source_name: '站名',
        byline: '署名',
        byline_verified: true,
        attributes: { title: '另一版本', resource_id: 'other' },
        groups: [{ id: 'dubbed', title: '译制版', scope_id: 'zh', label: '语种', can_subscribe: true }],
        page_url: 'https://video.example/',
        thumbnail_url: 'https://img.example/1',
      },
    }
    expect(resourceVersionKey(withDisplay)).toBe(key)
    expect(resourceDownloadSelection(withDisplay)).toStrictEqual(identity)
    for (const field of ['type_id', 'source_id', 'resource_id', 'media_id', 'registration_id']) {
      expect(resourceVersionKey({ resource: { ...candidate.resource, [field]: 'different' } })).not.toBe(key)
    }
  })

  it('单集身份必须明确，同一视频用于不同集时隔离回执', () => {
    const episode = { ...candidate.resource, media_type: '电视剧', season: 0, episodes: [2] }
    expect(resourceDownloadSelection({ resource: episode })).toStrictEqual({
      ...identity,
      media_type: '电视剧',
      season: 0,
      episodes: [2],
    })
    const key = resourceVersionKey({ resource: episode })
    for (const patch of [{ season: 1 }, { episodes: [1] }]) {
      expect(resourceVersionKey({ resource: { ...episode, ...patch } })).not.toBe(key)
    }
    for (const patch of [
      { season: undefined },
      { match_warning: '  ' },
      { season: -1 },
      { season: 1.5 },
      { episodes: [] },
      { episodes: [0] },
      { episodes: [-1] },
      { episodes: [1, 2] },
      { episodes: [2.5] },
      { episodes: undefined },
    ]) {
      expect(resourceDownloadSelection({ resource: { ...episode, ...patch } })).toBeNull()
    }
  })

  it('缺少下载能力、电影混入季集或媒体身份错误时拒绝提交', () => {
    for (const patch of [
      { can_download: undefined },
      { view_only: true, match_warning: '片段' },
      { can_download: false },
      { season: 0 },
      { episodes: [1] },
      { media_id: '0' },
      { media_id: '001' },
      { media_id: '1234567890' },
      { media_source: 'douban' },
      { media_type: '电视剧' },
    ]) {
      expect(resourceDownloadSelection({ resource: { ...candidate.resource, ...patch } })).toBeNull()
    }
    expect(resourceDownloadSelection({ ...candidate, media_info_is_target: false })).toBeNull()
  })

  it('仅能从未知单集的本季备选中确认，不能覆盖已知集或电影', () => {
    const unknown = {
      ...candidate.resource,
      media_type: '电视剧',
      season: 0,
      episodes: [],
      episode_choices: [2, 4],
      match_warning: '待核对',
    }
    expect(resourceDownloadSelection({ resource: unknown })).toBeNull()
    expect(resourceDownloadSelection({ resource: unknown }, 2)).toEqual({
      ...identity,
      media_type: '电视剧',
      season: 0,
      episodes: [2],
    })
    for (const choice of [0, 1, 1.5, 3, -2]) expect(resourceDownloadSelection({ resource: unknown }, choice)).toBeNull()
    for (const patch of [
      { view_only: true },
      { can_download: false },
      { episodes: [1] },
      { episodes: [1, 2] },
      { episode_choices: [2, 0] },
      { match_warning: null },
      { season: -1 },
    ]) {
      expect(resourceDownloadSelection({ resource: { ...unknown, ...patch } }, 2)).toBeNull()
    }
    expect(resourceDownloadSelection(candidate, 2)).toBeNull()
    expect(resourceDownloadSelection({ resource: { ...candidate.resource, match_warning: '年份可能有误' } })).toEqual(
      identity,
    )
  })

  it('展示真实时长，区分短视频、长片和未知时长', () => {
    expect(resourceDuration(9)).toBe('00:09')
    expect(resourceDuration(3600)).toBe('1:00:00')
    expect(resourceDuration(6367)).toBe('1:46:07')
    for (const seconds of [null, undefined, 0, -1, NaN, 2.5]) expect(resourceDuration(seconds)).toBe('')
  })
})
