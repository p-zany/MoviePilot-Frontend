import type { ResourceContext } from '@/api/types'
import {
  isResourceContext,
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
    attributes: { title: '另一版本', resource_id: 'second', path: '/example' },
  },
}

describe('扩展资源身份和操作', () => {
  it('使用注册来源显示品牌或来源标识，忽略扩展属性中的同名字段', () => {
    const resource = { ...candidate.resource, attributes: { source_id: 'untrusted' } }
    expect(resourceSourceName({ ...resource, source_id: 'youtube' })).toBe('YouTube')
    expect(resourceSourceName(resource)).toBe('example')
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

  it('展示真实时长，区分短视频、长片和未知时长', () => {
    expect(resourceDuration(9)).toBe('00:09')
    expect(resourceDuration(3600)).toBe('1:00:00')
    expect(resourceDuration(6367)).toBe('1:46:07')
    for (const seconds of [null, undefined, 0, -1, NaN, 2.5]) expect(resourceDuration(seconds)).toBe('')
  })
})
