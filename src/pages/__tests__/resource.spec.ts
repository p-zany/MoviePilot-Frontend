import type {
  Context,
  ResourceContext,
  SearchResultContext,
  SearchDiagnostics,
  SearchSourcePage,
  SubtitleInfo,
} from '@/api/types'
import { ApiRequestError } from '@/api/client'
import ResourcePage from '@/pages/resource.vue'
import { useUserStore } from '@/stores'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { createSearchDiagnostics } from '@tests/support/fixtures/searchDiagnostics'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, nextTick, type ComputedRef } from 'vue'
import { NativeLayoutAdapter, nativeChromeActive } from '@/native/layout'
import { useRoute } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  appMode: false,
  dynamicButtonOptions: undefined as unknown as { onClick: () => void; show: ComputedRef<boolean> },
  keepAliveRefresh: undefined as unknown as () => Promise<void>,
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  useDynamicButton: vi.fn(),
}))

const nativeLayout = new NativeLayoutAdapter(document, window)
afterEach(() => nativeLayout.setActive(false))

const musicBrainzAlbumId = '695f5ac8-cfd5-4e7b-96a0-6d545f5c9f17'

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  }),
}))

vi.mock('@/composables/useDynamicButton', () => ({
  useDynamicButton: (options: { onClick: () => void; show: ComputedRef<boolean> }) => {
    mocks.dynamicButtonOptions = options
    mocks.useDynamicButton(options)
  },
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (refresh: () => Promise<void>) => {
    mocks.keepAliveRefresh = refresh
    return { refresh }
  },
}))

vi.mock('@/composables/usePWA', async () => {
  const { computed } = await import('vue')
  return {
    usePWA: () => ({ appMode: computed(() => nativeChromeActive.value || mocks.appMode) }),
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    warning: mocks.toastWarning,
  }),
}))

class EventSourceFake {
  static readonly CLOSED = 2
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static instances: EventSourceFake[] = []

  readonly CLOSED = EventSourceFake.CLOSED
  readonly CONNECTING = EventSourceFake.CONNECTING
  readonly OPEN = EventSourceFake.OPEN
  readonly url: string
  readonly withCredentials = false
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onopen: ((event: Event) => void) | null = null
  readyState = EventSourceFake.CONNECTING
  closed = false

  constructor(url: string | URL) {
    this.url = String(url)
    EventSourceFake.instances.push(this)
  }

  addEventListener() {}
  dispatchEvent() {
    return true
  }
  removeEventListener() {}

  close() {
    this.closed = true
    this.readyState = EventSourceFake.CLOSED
  }

  fail() {
    this.onerror?.(new Event('error'))
  }

  message(payload: Record<string, unknown>) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }
}

interface TorrentOverrides {
  name?: string
  pageUrl?: string
  site?: string
  title?: string
}

interface SearchRouteCase {
  apiEndpoint: string
  apiParams: Record<string, string | boolean>
  displayTitle: string
  expectedPath: string
  query: Record<string, string>
  result: Context | SubtitleInfo
  streamParams: Record<string, string>
}

function createTorrent(overrides: TorrentOverrides = {}): Context {
  return {
    media_info: {},
    meta_info: {
      edition: 'WEB-DL',
      name: overrides.name ?? '测试媒体',
      resource_pix: '1080p',
      resource_team: 'Team A',
      season_episode: 'S01',
      video_encode: 'H.264',
    },
    torrent_info: {
      page_url: overrides.pageUrl ?? `https://example.test/${overrides.title ?? 'torrent'}`,
      pri_order: 0,
      pubdate: '2025-01-01T00:00:00Z',
      seeders: 1,
      site_name: overrides.site ?? 'Site A',
      size: 1,
      title: overrides.title ?? '测试资源',
      volume_factor: 'FREE',
    },
  } as Context
}

const movieRoute = {
  path: '/resource',
  query: { media_source: 'themoviedb', media_id: '1396', type: '电影', title: '镜子', result_type: 'torrent' },
}

const episodeQuery = {
  media_source: 'themoviedb',
  media_id: '1396',
  type: '电视剧',
  title: '特别篇',
  result_type: 'torrent',
  season: '0',
  episode: '2',
}

function video(id: string, title = '镜子修复版'): ResourceContext {
  return {
    torrent_info: null,
    resource: {
      source_id: 'youtube',
      type_id: 'youtube.video',
      resource_id: id,
      source_name: '示例影院',
      page_url: 'https://cinema.example/watch?v=' + id,
      title,
      media_source: 'themoviedb',
      media_type: '电影',
      media_id: '1396',
      can_download: true,
    },
  }
}

const tvRoute = { path: '/resource', query: { ...episodeQuery, episode: '' } }
const publisher = {
  id: 'publisher',
  title: '发布者',
  label: '发布频道',
  page_url: 'https://cinema.example/channel/publisher',
  expand_label: '在频道内搜索更多',
  can_batch: true,
}
const playlist = {
  id: 'A',
  title: '合集甲',
  label: '播放列表',
  link_label: '查看播放列表',
  page_url: 'https://cinema.example/playlist?list=A',
  can_batch: true,
}
const otherList = { ...playlist, id: 'B', title: '合集乙', page_url: 'https://cinema.example/playlist?list=B' }
const unreadList = { ...playlist, expand_label: '加载播放列表中的更多视频' }
function episodeVideo(id: string, number: number, patch: Partial<ResourceContext['resource']> = {}): ResourceContext {
  return {
    resource: {
      ...video(id, '剧集视频 ' + id).resource,
      media_type: '电视剧',
      season: 0,
      episodes: [number],
      byline: '发布者',
      groups: [publisher],
      match_level: 'high',
      registration_id: 'batch',
      source_order: number,
      ...patch,
    },
  }
}

function createSubtitle(title: string): SubtitleInfo {
  return {
    enclosure: `https://example.test/${title}.srt`,
    site_name: 'Subtitle Site',
    subtitle_id: title,
    title,
  }
}

const TorrentCardStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
  },
  template:
    '<article data-testid="torrent-card" :data-alternatives="(torrent.more || []).map(item => item.torrent_info.title).join(\',\')">{{ torrent.torrent_info.title }}</article>',
})

const TorrentItemStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
  },
  template: '<article data-testid="torrent-row">{{ torrent.torrent_info.title }}</article>',
})

const SubtitleCardStub = defineComponent({
  props: {
    subtitle: { type: Object, required: true },
    mediaSource: String,
    mediaId: String,
  },
  template:
    '<article data-testid="subtitle-card" :data-media-source="mediaSource || \'\'" :data-media-id="mediaId || \'\'">{{ subtitle.title }}</article>',
})

const SubtitleItemStub = defineComponent({
  props: {
    subtitle: { type: Object, required: true },
    mediaSource: String,
    mediaId: String,
  },
  template:
    '<article data-testid="subtitle-row" :data-media-source="mediaSource || \'\'" :data-media-id="mediaId || \'\'">{{ subtitle.title }}</article>',
})

const ProgressiveCardGridStub = defineComponent({
  props: {
    items: { type: Array, required: true },
  },
  template: `
    <div data-testid="result-grid">
      <template v-for="(item, index) in items" :key="index">
        <slot :item="item" :index="index" />
      </template>
    </div>
  `,
})

const TorrentFilterBarStub = defineComponent({
  props: {
    filterForm: { type: Object, required: true },
    filterOptions: { type: Object, required: true },
    onlineOnly: Boolean,
    sortField: { type: String, required: true },
    totalFilteredCount: Number,
  },
  emits: ['update:filterForm', 'update:sortField', 'clearAllFilters'],
  template: `
    <section
      data-testid="torrent-filter-bar"
      :data-sites="filterForm.site.join(',')"
      :data-online-only="onlineOnly"
      :data-sort-field="sortField"
      :data-count="totalFilteredCount"
    >
      <button type="button" @click="$emit('update:filterForm', 'site', ['Site A'])">筛选 Site A</button>
      <button v-for="option in filterOptions.resourceType" :key="option" type="button"
        @click="$emit('update:filterForm', 'resourceType', [option])">筛选{{ option }}</button>
      <button type="button" @click="$emit('clearAllFilters')">重置条件</button>
      <button type="button" @click="$emit('update:sortField', 'size')">按体积排序</button>
    </section>
  `,
})

const ResourceSearchEmptyStateStub = defineComponent({
  props: {
    description: { type: String, default: '' },
    query: { type: String, default: '' },
    title: { type: String, default: '' },
  },
  template:
    '<section role="status" :aria-label="title" data-testid="resource-empty-state">{{ title }} {{ description }} {{ query }}<slot name="actions" /></section>',
})

const PassThroughStub = defineComponent({
  template: '<div><slot /></div>',
})

const RefreshButtonStub = defineComponent({
  props: {
    ariaLabel: { type: String, default: '重新搜索' },
    disabled: Boolean,
    loading: Boolean,
  },
  emits: ['click'],
  template:
    '<button type="button" :aria-label="ariaLabel" :disabled="disabled || loading" @click="$emit(\'click\')"><slot /></button>',
})

const pageStubs = {
  IconBtn: RefreshButtonStub,
  LoadingBanner: PassThroughStub,
  ProgressiveCardGrid: ProgressiveCardGridStub,
  ResourceSearchEmptyState: ResourceSearchEmptyStateStub,
  SubtitleCard: SubtitleCardStub,
  SubtitleItem: SubtitleItemStub,
  Teleport: true,
  // 页面只验证跨视图的入库回执，真实弹窗由组件与浏览器用例覆盖。
  VDialog: defineComponent({
    props: { modelValue: Boolean },
    template: '<div v-if="modelValue" role="dialog"><slot /></div>',
  }),
  TorrentCard: TorrentCardStub,
  TorrentFilterBar: TorrentFilterBarStub,
  TorrentItem: TorrentItemStub,
  VExpandXTransition: PassThroughStub,
  VFadeTransition: PassThroughStub,
  VScrollToTopBtn: true,
}

const DashboardRouteStub = defineComponent({
  name: 'DashboardRouteStub',
  template: `
    <main data-testid="dashboard-window">
      <div data-testid="dashboard-navbar-below">dashboard content</div>
    </main>
  `,
})

const ResourceRouteLifecycleHarness = defineComponent({
  name: 'ResourceRouteLifecycleHarness',
  setup() {
    return { route: useRoute() }
  },
  template: `
    <RouterView v-slot="{ Component }">
      <div class="mp-page-route" data-testid="visible-page-window">
        <KeepAlive :max="24">
          <component :is="Component" v-if="route.meta.keepAlive" :key="route.path" />
        </KeepAlive>
        <component :is="Component" v-if="!route.meta.keepAlive" :key="route.fullPath" />
      </div>
    </RouterView>
  `,
})

async function renderResource(
  initialRoute: { path: string; query?: Record<string, string> } = { path: '/resource' },
  aiEnabled = false,
  superUser = false,
  stubs = pageStubs,
) {
  return renderWithProviders(ResourcePage, {
    initialRoute,
    initialState: {
      globalSettings: {
        data: { AI_RECOMMEND_ENABLED: aiEnabled },
        initialized: true,
        loading: false,
      },
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, search: true },
        superUser,
        userID: 810,
      },
      auth: { token: 'test-session' },
    },
    stubActions: false,
    global: { stubs },
  })
}

async function renderResourceRouteLifecycle(query: Record<string, string>) {
  const rendered = await renderWithProviders(ResourceRouteLifecycleHarness, {
    initialRoute: '/',
    initialState: {
      globalSettings: {
        data: { AI_RECOMMEND_ENABLED: false },
        initialized: true,
        loading: false,
      },
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, search: true },
        superUser: false,
      },
    },
    stubActions: false,
    global: { stubs: pageStubs },
  })

  rendered.router.addRoute({
    path: '/resource',
    component: ResourcePage,
    meta: { keepAlive: true },
  })
  rendered.router.addRoute({
    path: '/dashboard',
    component: DashboardRouteStub,
    meta: { keepAlive: true },
  })
  await rendered.router.push({ path: '/resource', query })
  await rendered.router.isReady()
  await nextTick()

  return rendered
}

function installClearHighGlassState() {
  const root = document.documentElement
  const previous = {
    theme: root.dataset.theme,
    glassAppearance: root.dataset.glassAppearance,
    glassQuality: root.dataset.glassQuality,
  }

  root.dataset.theme = 'glass'
  root.dataset.glassAppearance = 'clear'
  root.dataset.glassQuality = 'high'

  return () => {
    if (previous.theme === undefined) delete root.dataset.theme
    else root.dataset.theme = previous.theme
    if (previous.glassAppearance === undefined) delete root.dataset.glassAppearance
    else root.dataset.glassAppearance = previous.glassAppearance
    if (previous.glassQuality === undefined) delete root.dataset.glassQuality
    else root.dataset.glassQuality = previous.glassQuality
  }
}

async function latestEventSource(expectedCount = 1) {
  await waitFor(() => expect(EventSourceFake.instances).toHaveLength(expectedCount))
  return EventSourceFake.instances[expectedCount - 1]
}

function finishStream(source: EventSourceFake, items: Array<SearchResultContext | SubtitleInfo>) {
  source.message({
    items,
    total_items: items.length,
    type: 'replace',
    value: 100,
  })
  source.message({ type: 'done' })
  source.fail()
}

// 后端决定是否允许继续；页号由前端推进，摘要供后端比较下一次返回的原始页。
function finishPage(
  source: EventSourceFake,
  items: SearchResultContext[],
  page = 0,
  canContinue = true,
  diagnostics?: SearchDiagnostics,
) {
  const sources: SearchSourcePage[] = [
    {
      source: 'opaque-source-a',
      site_name: 'Site A',
      page,
      can_continue: canContinue,
      error: null,
    },
  ]
  source.message({ type: 'replace', items, sources, total_items: items.length, value: 100 })
  source.message({ type: 'done', sources, diagnostics })
  source.fail()
}

async function flushAsyncWork() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => window.setTimeout(resolve, 0))
}

const searchRouteCases: SearchRouteCase[] = [
  {
    apiEndpoint: 'search/title',
    apiParams: { keyword: '普通标题', sites: '1,2' },
    displayTitle: '普通标题结果',
    expectedPath: '/api/v1/search/title/stream',
    query: { keyword: '普通标题', result_type: 'invalid', sites: '1,2' },
    result: createTorrent({ title: '普通标题结果' }),
    streamParams: { keyword: '普通标题', sites: '1,2' },
  },
  {
    apiEndpoint: 'search/media/1396',
    apiParams: {
      area: '',
      media_source: 'themoviedb',
      mtype: '电视剧',
      title: '特别篇',
      year: '',
      season: '0',
      episode: '2',
    },
    displayTitle: '按单集搜索',
    expectedPath: '/api/v1/search/media/1396/stream',
    query: episodeQuery,
    result: createTorrent({ title: '按单集搜索' }),
    streamParams: { media_source: 'themoviedb', mtype: '电视剧', title: '特别篇', season: '0', episode: '2' },
  },
  {
    apiEndpoint: 'search/media/42',
    apiParams: {
      area: 'CN',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
    displayTitle: '媒体资源结果',
    expectedPath: '/api/v1/search/media/42/stream',
    query: {
      area: 'CN',
      media_id: '42',
      media_source: 'themoviedb',
      result_type: 'torrent',
      season: '2',
      sites: '1',
      title: '媒体标题',
      type: '电视剧',
      year: '2025',
    },
    result: createTorrent({ title: '媒体资源结果' }),
    streamParams: {
      area: 'CN',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
  },
  {
    apiEndpoint: 'search/title',
    apiParams: { keyword: '周杰伦', mtype: '音乐', sites: '11,22' },
    displayTitle: '音乐资源结果',
    expectedPath: '/api/v1/search/title/stream',
    query: { keyword: '周杰伦', result_type: 'torrent', sites: '11,22', type: '音乐' },
    result: createTorrent({ title: '音乐资源结果' }),
    streamParams: { keyword: '周杰伦', mtype: '音乐', sites: '11,22' },
  },
  {
    apiEndpoint: `search/media/${musicBrainzAlbumId}`,
    apiParams: {
      include_candidates: true,
      area: 'title',
      media_source: 'musicbrainz',
      mtype: '音乐',
      music_type: 'album',
      title: '叶惠美',
      year: '2003',
    },
    displayTitle: '专辑资源结果',
    expectedPath: `/api/v1/search/media/${musicBrainzAlbumId}/stream`,
    query: {
      area: 'title',
      media_id: musicBrainzAlbumId,
      media_source: 'musicbrainz',
      music_type: 'album',
      result_type: 'torrent',
      title: '叶惠美',
      type: '音乐',
      year: '2003',
    },
    result: createTorrent({ title: '专辑资源结果' }),
    streamParams: {
      include_candidates: 'true',
      area: 'title',
      media_source: 'musicbrainz',
      mtype: '音乐',
      music_type: 'album',
      title: '叶惠美',
      year: '2003',
    },
  },
  {
    apiEndpoint: 'search/subtitle/title',
    apiParams: { keyword: '字幕标题', sites: '2' },
    displayTitle: '字幕标题结果',
    expectedPath: '/api/v1/search/subtitle/title/stream',
    query: { keyword: '字幕标题', result_type: 'subtitle', sites: '2' },
    result: createSubtitle('字幕标题结果'),
    streamParams: { keyword: '字幕标题', sites: '2' },
  },
  {
    apiEndpoint: 'search/subtitle/media/84',
    apiParams: {
      episode: '3',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      year: '2025',
    },
    displayTitle: '字幕媒体结果',
    expectedPath: '/api/v1/search/subtitle/media/84/stream',
    query: {
      episode: '3',
      media_id: '84',
      media_source: 'themoviedb',
      result_type: 'subtitle',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      type: '电视剧',
      year: '2025',
    },
    result: createSubtitle('字幕媒体结果'),
    streamParams: {
      episode: '3',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      year: '2025',
    },
  },
]

/** 让 KeepAlive 静默刷新越过结果新鲜期，返回恢复函数。 */
function advancePastSilentRefreshWindow() {
  const realNow = Date.now
  const offset = 11 * 60 * 1000
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + offset)
  return () => spy.mockRestore()
}

describe('resource page search flow', () => {
  beforeEach(() => {
    nativeLayout.setActive(false)
    mocks.appMode = false
    EventSourceFake.instances = []
    vi.stubGlobal('EventSource', EventSourceFake)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'subscribe/resource/sources') {
        return Promise.resolve({
          success: true,
          data: [
            { id: 'builtin.bt', name: 'PT', can_search: true, can_bind: false },
            { id: 'Sample/video', name: '测试视频', can_search: true, can_bind: true },
            { id: 'Sample/audio', name: '配音服务', can_search: false, can_bind: true },
          ],
        })
      }
      if (endpoint === 'search/last/context') {
        return Promise.resolve({ success: true, data: { params: null, results: [] } })
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'disabled' } })
  })

  it('keeps films separate and switches only online videos between relevance and provider order', async () => {
    await renderResource(movieRoute)
    const low = video('low', '平台首位')
    const high = video('high', '高度相关')
    Object.assign(low.resource, { source_order: 0, match_level: 'low', groups: [publisher] })
    Object.assign(high.resource, { source_order: 1, match_level: 'high', groups: [publisher] })
    finishStream(await latestEventSource(), [low, high])
    const first = () => screen.getAllByRole('article')[0]
    expect(await screen.findByText('高度匹配')).toBeVisible()
    expect(first()).toHaveTextContent('高度相关')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: '显示低匹配 (1)' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    await fireEvent.click(screen.getByRole('button', { name: '来源顺序' }))
    expect(first()).toHaveTextContent('平台首位')
    await fireEvent.click(screen.getByRole('button', { name: '匹配优先' }))
    expect(first()).toHaveTextContent('高度相关')
    expect(screen.queryByRole('button', { name: '展开视频' })).toBeNull()
  })

  it('低清电影默认隐藏，未知可见。手动显示低清不会改变种子，并保留 720p 边界', async () => {
    await renderResource(movieRoute)
    const sd = video('sd', '低清片源')
    const hd = video('hd', '高清片源')
    sd.resource.resolution = '480p'
    hd.resource.resolution = '720p'
    const torrent = createTorrent()
    torrent.meta_info!.resource_pix = '480p'
    finishStream(await latestEventSource(), [sd, hd, video('unknown', '未知片源'), torrent])
    const toggle = await screen.findByRole('button', { name: '显示低清 (1)' })
    expect(screen.getByText('720p')).toBeVisible()
    expect(screen.getByText('未知片源')).toBeVisible()
    expect(screen.getByTestId('torrent-card')).toBeVisible()
    expect(screen.queryByText('低清片源')).toBeNull()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
    await fireEvent.click(toggle)
    expect(screen.getByText('低清片源')).toBeVisible()
    expect(screen.getByText('480p')).toBeVisible()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '4')
    await fireEvent.click(screen.getByRole('button', { name: '隐藏低清 (1)' }))
    expect(screen.queryByText('低清片源')).toBeNull()
    expect(screen.getByTestId('torrent-card')).toBeVisible()
    expect(EventSourceFake.instances).toHaveLength(1)
  })

  it('同时低清和低匹配的多列表视频只计一次，两个选项都打开后才能查看', async () => {
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [
      episodeVideo('both', 1, { resolution: '360p', match_level: 'low', groups: [playlist, otherList] }),
    ])
    expect(await screen.findByRole('status', { name: '已隐藏 1 个视频' })).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: '显示低匹配 (1)' }))
    expect(screen.getByRole('status', { name: '已隐藏 1 个低清视频' })).toBeVisible()
    expect(screen.queryByText('合集甲')).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '显示低清 (1)' }))
    expect(screen.getByText('合集甲')).toBeVisible()
    expect(screen.getByText('合集乙')).toBeVisible()
    expect(screen.getAllByText('360p')).toHaveLength(2)
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '1')
    await fireEvent.click(screen.getByRole('button', { name: '隐藏低匹配 (1)' }))
    expect(screen.getByRole('status', { name: '已隐藏 1 个低匹配视频' })).toBeVisible()
    expect(EventSourceFake.instances).toHaveLength(1)
  })

  it('reveals weak-only results without a new request and restores the hidden prompt', async () => {
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [
      episodeVideo('weak', 1, { match_level: 'low', match_warning: '年份不同' }),
    ])
    expect(await screen.findByRole('status', { name: '已隐藏 1 个低匹配视频' })).toBeVisible()
    expect(screen.queryByRole('article')).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '显示低匹配 (1)' }))
    expect(screen.getByText('已识别 0 集')).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: '展开视频' }))
    expect(screen.getByRole('article')).toHaveTextContent('年份不同')
    await fireEvent.click(screen.getByRole('button', { name: '隐藏低匹配 (1)' }))
    expect(screen.getByRole('status', { name: '已隐藏 1 个低匹配视频' })).toBeVisible()
    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('keeps a single visible video grouped, shows distinct episode coverage and hides a full channel query', async () => {
    await renderResource(tvRoute)
    const episode = episodeVideo('head', 1, { season_episode_count: 1 })
    const weak = episodeVideo('low', 1, { match_level: 'low', season_episode_count: 1 })
    finishStream(await latestEventSource(), [createTorrent(), episode, weak])
    expect(await screen.findByText('1 个相关视频')).toBeVisible()
    expect(screen.getByText('已识别 1/1 集')).toBeVisible()
    expect(screen.queryByText('剧集视频 head')).toBeNull()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '2')
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '显示低匹配 (1)' }))
    expect(screen.getByText('2 个相关视频')).toBeVisible()
    expect(screen.getByText('已识别 1/1 集')).toBeVisible()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '展开视频' }))
    expect(screen.getByRole('link', { name: '发布频道' })).toBeVisible()
    expect(screen.getAllByRole('link', { name: '查看原视频' })).toHaveLength(2)
    expect(screen.getByTestId('torrent-card')).toBeVisible()
  })

  it.each([
    { groups: [publisher], name: '发布频道' },
    { groups: [playlist], name: '查看播放列表' },
  ])('shows the best version directly in a single episode group ($name)', async ({ groups, name }) => {
    await renderResource({ path: '/resource', query: episodeQuery }, false, true)
    finishStream(await latestEventSource(), [
      episodeVideo('other', 2, { groups, match_level: 'possible', source_order: 1 }),
      episodeVideo('best', 2, { groups, source_order: 5 }),
    ])
    const primary = await screen.findByRole('article')
    expect(screen.getByRole('link', { name })).toBeVisible()
    expect(primary).toHaveTextContent('剧集视频 best')
    await fireEvent.click(screen.getByRole('button', { name: '来源顺序' }))
    expect(screen.getByRole('article')).toHaveTextContent('剧集视频 best')
    await fireEvent.click(screen.getByRole('button', { name: '展开视频' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    const submit = within(screen.getAllByRole('article')[1]).getByRole('button', { name: '入库' })
    await waitFor(() => expect(submit).toBeEnabled())
    await fireEvent.click(submit)
    expect(await screen.findByRole('dialog')).toHaveTextContent('剧集视频 other')
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('opens a channel locally before requesting more videos and merges only in-scope results once', async () => {
    const anchor = episodeVideo('first', 3, { source_order: 0 })
    const next = episodeVideo('second', 1, { source_order: 1 })
    const update = episodeVideo('last', 8, {
      title: '错误修改',
      groups: [{ ...publisher, visible: false }, playlist, otherList],
    })
    mocks.apiPost.mockResolvedValueOnce({
      success: true,
      data: {
        items: [next, next, update, episodeVideo('other', 5, { groups: [{ ...publisher, id: 'another' }] })],
        has_more: false,
      },
    })
    await renderResource(tvRoute)
    finishPage(
      await latestEventSource(),
      [createTorrent(), anchor, episodeVideo('last', 7, { source_order: 5 })],
      0,
      false,
      createSearchDiagnostics(),
    )
    await fireEvent.click(await screen.findByRole('button', { name: '展开视频' }))
    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: '发布频道' })).toHaveAttribute('target', '_blank')
    await waitFor(() => expect(screen.getByRole('button', { name: '在频道内搜索更多' })).toBeEnabled())
    await fireEvent.click(screen.getByRole('button', { name: '在频道内搜索更多' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledTimes(1))
    expect(mocks.apiPost.mock.calls[0][0]).toBe('search/resource/group')
    expect(mocks.apiPost.mock.calls[0][1]).toEqual({
      media_source: 'themoviedb',
      media_type: '电视剧',
      media_id: '1396',
      season: 0,
      source_id: 'youtube',
      type_id: 'youtube.video',
      resource_id: 'first',
      group_id: 'publisher',
      registration_id: 'batch',
    })
    expect(await screen.findByText('合集乙')).toBeVisible()
    expect(screen.getByText('合集甲')).toBeVisible()
    expect(screen.getAllByRole('link', { name: '查看播放列表' })).toHaveLength(2)
    expect(screen.getByRole('status', { name: '本页搜索情况' })).toHaveTextContent('补查新增 1')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '4')
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
    expect(screen.queryByText('错误修改')).toBeNull()
    expect(screen.getAllByRole('article')[1]).toHaveTextContent('剧集视频 second')
    await fireEvent.click(screen.getByRole('button', { name: '来源顺序' }))
    expect(screen.getAllByRole('article')[1]).toHaveTextContent('剧集视频 first')
  })

  describe('批量选集与订阅', () => {
    const batchGroup = { ...publisher, expand_label: undefined, scope_id: 'persistent-publisher', can_subscribe: true }
    const listGroup = { ...playlist, scope_id: 'persistent-list', can_subscribe: true }
    const batch = { season_episode_numbers: [1, 2, 5, 7], groups: [batchGroup] }
    const receipt = { success: true, data: { download_id: 'resource:' + 'a'.repeat(64) } }

    async function openPanel(name = '批量选集', index = 0) {
      const trigger = (await screen.findAllByRole('button', { name }))[index]
      await waitFor(() => expect(trigger).toBeEnabled())
      await fireEvent.click(trigger)
      return within(await screen.findByRole('dialog', { name }))
    }

    it('展示真实集号、缺集和已入库，主动选择同集版本，排除隐藏和只读项，逐集重试并跨组锁定成功集', async () => {
      mocks.apiPost
        .mockResolvedValueOnce(receipt)
        .mockResolvedValueOnce({ success: true, data: {} })
        .mockResolvedValueOnce(receipt)
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [
        episodeVideo('one', 1, { ...batch, library_episodes: [7], groups: [playlist, otherList] }),
        episodeVideo('other', 1, { ...batch, groups: [otherList] }),
        episodeVideo('two', 2, { ...batch, groups: [playlist] }),
        episodeVideo('dub', 2, { ...batch, groups: [playlist] }),
        episodeVideo('low', 5, { ...batch, groups: [playlist], match_level: 'low' }),
        episodeVideo('teaser', 5, { ...batch, groups: [playlist], view_only: true }),
      ])
      const panel = await openPanel()
      expect(panel.getByText('共 4 集 · 缺 1 集 · 已入库 1 集')).toBeVisible()
      expect(panel.getByText('仅供查看')).toBeVisible()
      expect(panel.queryByText('剧集视频 low')).toBeNull()
      expect(panel.getByRole('checkbox', { name: 'S00 E01' })).toBeChecked()
      expect(panel.getByRole('checkbox', { name: 'S00 E02' })).toBeDisabled()
      expect(panel.queryByRole('checkbox', { name: 'S00 E03' })).toBeNull()
      await fireEvent.click(panel.getByRole('button', { name: '选择版本' }))
      await fireEvent.click(panel.getByRole('radio', { name: /剧集视频 dub/ }))
      expect(mocks.apiPost).not.toHaveBeenCalled()
      await fireEvent.click(panel.getByRole('button', { name: '确认入库（2 集）' }))
      expect(await panel.findByText('本次已入库 1 集 · 失败 1 集')).toBeVisible()
      await fireEvent.click(panel.getByRole('button', { name: '重试' }))
      expect(await panel.findByText('本次已入库 2 集 · 失败 0 集')).toBeVisible()
      expect(
        mocks.apiPost.mock.calls.map(([path, { resource_id, episodes }]) => [path, resource_id, episodes]),
      ).toEqual([
        ['download/resource', 'one', [1]],
        ['download/resource', 'dub', [2]],
        ['download/resource', 'dub', [2]],
      ])
      await fireEvent.click(panel.getByText('关闭'))
      const other = await openPanel('批量选集', 1)
      expect(other.getByText('共 4 集 · 缺 1 集 · 已入库 3 集')).toBeVisible()
      expect(other.queryByRole('checkbox', { name: 'S00 E01' })).toBeNull()
      expect(other.queryByRole('checkbox', { name: 'S00 E02' })).toBeNull()
    })

    it('按可见视频统计集数与清晰度，批量选集内的低清候选需要手动选择', async () => {
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [
        episodeVideo('hd', 1, { ...batch, resolution: '1080p' }),
        episodeVideo('sd', 2, { ...batch, resolution: '480p' }),
        episodeVideo('other', 1, { ...batch, resolution: '720p' }),
      ])
      expect(await screen.findByText('720p–1080p')).toBeVisible()
      expect(screen.getByText('已识别 1 集')).toBeVisible()
      const panel = await openPanel()
      expect(panel.getByRole('checkbox', { name: 'S00 E02' })).toBeDisabled()
      expect(panel.queryByText('剧集视频 sd')).toBeNull()
      await fireEvent.click(panel.getByRole('button', { name: '选择版本' }))
      expect(panel.getByRole('radio', { name: /剧集视频 hd.*1080p/ })).toBeEnabled()
      await fireEvent.click(panel.getByRole('button', { name: '取消' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await fireEvent.click(screen.getByRole('button', { name: '显示低清 (1)' }))
      expect(screen.getByText('480p–1080p')).toBeVisible()
      expect(screen.getByText('已识别 2 集')).toBeVisible()
      const all = await openPanel()
      expect(all.getByText('480p')).toBeVisible()
      const sd = all.getByRole('checkbox', { name: 'S00 E02' })
      expect(sd).not.toBeChecked()
      await fireEvent.click(sd)
      expect(all.getByRole('button', { name: '确认入库（1 集）' })).toBeEnabled()
      expect(mocks.apiPost).not.toHaveBeenCalled()
    })

    it('低匹配默认不选，未编号视频仅可分给一集，变更映射后必须重新核对', async () => {
      mocks.apiPost.mockResolvedValue(receipt)
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [
        episodeVideo('low', 1, { ...batch, match_level: 'low', match_warning: '年份不明' }),
        episodeVideo('manual', 2, { ...batch, episodes: [], episode_choices: [2, 5], match_warning: '未标明集号' }),
      ])
      await fireEvent.click(await screen.findByRole('button', { name: /显示低匹配/ }))
      const panel = await openPanel()
      expect(panel.getByRole('checkbox', { name: 'S00 E01' })).not.toBeChecked()
      await fireEvent.click(panel.getAllByRole('button', { name: '选择版本' })[0])
      await fireEvent.click(panel.getByRole('radio', { name: /剧集视频 manual/ }))
      await fireEvent.click(panel.getByRole('button', { name: '选择版本' }))
      expect(panel.getByRole('radio', { name: /已选为 S00 E02/ })).toBeDisabled()
      expect(panel.getByRole('button', { name: '确认入库（1 集）' })).toBeDisabled()
      const checked = panel.getByRole('checkbox', { name: /我已核对/ })
      await fireEvent.click(checked)
      await fireEvent.click(panel.getByRole('checkbox', { name: 'S00 E01' }))
      expect(checked).not.toBeChecked()
      expect(panel.getByRole('button', { name: '确认入库（2 集）' })).toBeDisabled()
      await fireEvent.click(checked)
      await fireEvent.click(panel.getByRole('button', { name: '确认入库（2 集）' }))
      expect(await panel.findByText('本次已入库 2 集 · 失败 0 集')).toBeVisible()
      expect(
        mocks.apiPost.mock.calls.map(([, { resource_id, episodes, confirm_match }]) => [
          resource_id,
          episodes,
          confirm_match,
        ]),
      ).toEqual([
        ['low', [1], true],
        ['manual', [2], true],
      ])
    })

    it.each(['停止', '用户切换', '新的搜索'])('处理 %s 时不重复提交，不再请求下一集', async reason => {
      let finish!: (data: unknown) => void
      mocks.apiPost.mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve
        }),
      )
      const rendered = await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch), episodeVideo('b', 2, batch)])
      const panel = await openPanel()
      const confirm = panel.getByRole('button', { name: '确认入库（2 集）' })
      await fireEvent.click(confirm)
      await fireEvent.click(confirm)
      expect(mocks.apiPost).toHaveBeenCalledOnce()
      if (reason === '停止') await fireEvent.click(panel.getByRole('button', { name: '停止后续' }))
      if (reason === '用户切换') useUserStore().userID = 811
      if (reason === '新的搜索') {
        await rendered.router.push({ path: '/resource', query: episodeQuery })
        finishStream(await latestEventSource(2), [episodeVideo('new', 2, batch)])
      }
      finish(receipt)
      await flushAsyncWork()
      expect(mocks.apiPost).toHaveBeenCalledOnce()
      if (reason === '停止') {
        expect(panel.getByText('已停止后续入库')).toBeVisible()
        expect(panel.getByRole('button', { name: '确认入库（1 集）' })).toBeEnabled()
      } else {
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(screen.queryByRole('button', { name: /批量选集|指定来源订阅/ })).toBeNull()
      }
    })

    it.each([401, 403, 409])('提交带注册批次的分集时，授权或结果失效 (%s) 必须停止队列', async status => {
      mocks.apiPost.mockRejectedValueOnce(Object.assign(new ApiRequestError('secret'), { status }))
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch), episodeVideo('b', 2, batch)])
      const panel = await openPanel()
      await fireEvent.click(panel.getByRole('button', { name: '确认入库（2 集）' }))
      expect(await panel.findByText(status === 409 ? /搜索结果已失效/ : /无权入库/)).toBeVisible()
      expect(panel.getByText('已停止后续入库')).toBeVisible()
      expect(panel.queryByText(/secret/)).toBeNull()
      expect(panel.queryByRole('button', { name: /确认入库|重试/ })).toBeNull()
      expect(mocks.apiPost).toHaveBeenCalledOnce()
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'download/resource',
        expect.objectContaining({ resource_id: 'a', episodes: [1] }),
        expect.objectContaining({ params: { registration_id: 'batch' } }),
      )
    })

    it('不支持新绑定时仍允许解除已有指定，不能新建或切换，批量功能仍可用', async () => {
      const channel = {
        target_source_key: 'Sample/video',
        source_key: 'Sample/video',
        subscription_id: 1,
        scope_id: 'persistent-publisher',
        title: '发布者',
      }
      const manage = { ...batch, groups: [{ ...batchGroup, can_subscribe: false }] }
      for (const data of [channel, channel, { subscription_id: 1 }])
        mocks.apiPost.mockResolvedValueOnce({ success: true, data })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [
        episodeVideo('a', 1, manage),
        episodeVideo('b', 2, { ...manage, groups: [{ ...listGroup, can_subscribe: false }] }),
      ])
      const other = await openPanel('管理指定来源', 1)
      expect(await other.findByText(/请在插件设置中/)).toBeVisible()
      expect(other.getByText('已指定 发布者')).toBeVisible()
      expect(other.queryByRole('checkbox')).toBeNull()
      expect(other.queryByRole('button', { name: /确认订阅|切换来源|解除指定/ })).toBeNull()
      await fireEvent.click(other.getByText('关闭'))
      const mine = await openPanel('管理指定来源')
      await fireEvent.click(await mine.findByRole('checkbox'))
      await fireEvent.click(mine.getByRole('button', { name: '解除指定' }))
      expect(await mine.findByText('已解除指定，保留本季订阅。')).toBeVisible()
      await fireEvent.click(mine.getByText('关闭'))
      expect(screen.queryByRole('button', { name: '指定来源订阅' })).toBeNull()
      expect(screen.getAllByRole('button', { name: '批量选集' })[0]).toBeEnabled()
      expect(mocks.apiPost.mock.calls.map(([, body]) => body.action)).toEqual(['inspect', 'inspect', 'unbind'])
    })

    it('单集成功已共享给批量选择，清空与再次全选仅作用于剩余可选视频', async () => {
      mocks.apiPost.mockResolvedValue(receipt)
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch), episodeVideo('b', 2, batch)])
      await fireEvent.click(await screen.findByRole('button', { name: '展开视频' }))
      const first = screen.getAllByRole('button', { name: '入库' })[0]
      await waitFor(() => expect(first).toBeEnabled())
      await fireEvent.click(first)
      await fireEvent.click(await screen.findByRole('button', { name: '确认入库' }))
      expect(await screen.findByText('已入库')).toBeVisible()
      const panel = await openPanel()
      expect(panel.queryByRole('checkbox', { name: 'S00 E01' })).toBeNull()
      await fireEvent.click(panel.getByRole('button', { name: '清空选择' }))
      expect(panel.getByRole('button', { name: '确认入库（0 集）' })).toBeDisabled()
      await fireEvent.click(panel.getByRole('button', { name: '全选已匹配' }))
      await fireEvent.click(panel.getByRole('button', { name: '确认入库（1 集）' }))
      expect(await panel.findByText('本次已入库 1 集 · 失败 0 集')).toBeVisible()
      expect(mocks.apiPost.mock.calls.map(([, body, config]) => [body.resource_id, config.params])).toEqual([
        ['a', undefined],
        ['b', { registration_id: 'batch' }],
      ])
    })

    it('语言版本分别授权，补查、批量和长期订阅只认当前组，提交时不传范围', async () => {
      const original = { id: 'edition-1', title: '德语原声', label: '音轨', scope_id: 'lang/de', can_subscribe: true }
      const dubbed = {
        id: 'edition-2',
        title: '中文配音',
        label: '音轨',
        can_batch: true,
        expand_label: '查找更多中文配音',
      }
      const privateGroup = {
        ...original,
        id: 'hidden',
        title: '无权操作',
        visible: false,
        can_batch: true,
        expand_label: '不可见搜索',
      }
      const language = {
        source_id: 'language',
        type_id: 'language.stream',
        season_episode_numbers: [1, 2],
        byline: '配音工作室',
      }
      const sample = episodeVideo('dual', 1, { ...language, groups: [dubbed, original, privateGroup] })
      const target = {
        target_source_key: 'Sample/audio',
        source_key: 'Sample/audio',
        subscription_id: 19,
        title: original.title,
        scope_id: original.scope_id,
      }
      for (const data of [
        { items: [], has_more: true },
        { target_source_key: 'Sample/audio' },
        target,
        target,
        { subscription_id: 19 },
      ])
        mocks.apiPost.mockResolvedValueOnce({ success: true, data })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [sample])
      const card = (text: string) => within(screen.getByText(text).closest('.online-group') as HTMLElement)
      expect(await screen.findByText('中文配音')).toBeVisible()
      expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '1')
      expect(screen.queryByText('无权操作')).toBeNull()
      expect(card('德语原声').queryByRole('button', { name: '批量选集' })).toBeNull()
      expect(card('中文配音').queryByRole('button', { name: /指定来源/ })).toBeNull()
      expect(card('中文配音').getByRole('button', { name: '批量选集' })).toBeVisible()
      const more = card('中文配音').getByRole('button', { name: '查找更多中文配音' })
      await waitFor(() => expect(more).toBeEnabled())
      await fireEvent.click(more)
      await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledOnce())
      expect(card('中文配音').getByRole('button', { name: '查找更多中文配音' })).toBeVisible()
      for (const name of ['确认订阅', '解除指定']) {
        const panel = await openPanel('指定来源订阅')
        expect(await panel.findByText('音轨 · 德语原声')).toBeVisible()
        await fireEvent.click(await panel.findByRole('checkbox'))
        await fireEvent.click(panel.getByRole('button', { name }))
        expect(
          await panel.findByText(name === '确认订阅' ? '已指定本季订阅来源。' : '已解除指定，保留本季订阅。'),
        ).toBeVisible()
        await fireEvent.click(panel.getByText('关闭'))
      }
      const identity = {
        resource_id: 'dual',
        registration_id: 'batch',
        media_source: 'themoviedb',
        media_type: '电视剧',
        media_id: '1396',
        season: 0,
        source_id: 'language',
        type_id: 'language.stream',
      }
      expect(mocks.apiPost.mock.calls.map(([path, body]) => [path, body])).toEqual([
        ['search/resource/group', { ...identity, group_id: dubbed.id }],
        ...['inspect', 'bind', 'inspect', 'unbind'].map(action => [
          'subscribe/resource/group',
          {
            ...identity,
            group_id: original.id,
            action,
            ...(action === 'bind'
              ? { resource_sources: ['builtin.bt', 'Sample/audio'] }
              : action === 'unbind'
                ? { resource_sources: ['builtin.bt'] }
                : {}),
          },
        ]),
      ])
    })

    it('已从其他来源指定本季时只显示名称，不能借由同名分组解除', async () => {
      mocks.apiPost.mockResolvedValueOnce({
        success: true,
        data: {
          subscription_id: 8,
          title: publisher.title,
          target_source_key: 'Sample/video',
          source_key: 'Sample/audio',
        },
      })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch)])
      const panel = await openPanel('指定来源订阅')
      expect(await panel.findByText('已指定 发布者')).toBeVisible()
      expect(panel.getByRole('button', { name: '切换来源' })).toBeDisabled()
      expect(panel.queryByRole('button', { name: /确认订阅|解除指定/ })).toBeNull()
      expect(mocks.apiPost).toHaveBeenCalledOnce()
    })

    it('订阅只查当前分组，明确确认后创建、切换到列表、解除指定，均不触发入库', async () => {
      const channel = {
        target_source_key: 'Sample/video',
        source_key: 'Sample/video',
        subscription_id: 1,
        scope_id: 'persistent-publisher',
        title: '原频道',
      }
      const list = {
        target_source_key: 'Sample/video',
        source_key: 'Sample/video',
        subscription_id: 1,
        scope_id: 'persistent-list',
        title: playlist.title,
      }
      for (const data of [{ target_source_key: 'Sample/video' }, channel, channel, list, list, { subscription_id: 1 }])
        mocks.apiPost.mockResolvedValueOnce({ success: true, data })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [
        episodeVideo('a', 1, batch),
        episodeVideo('b', 2, { ...batch, groups: [listGroup] }),
      ])
      expect(await screen.findByText('合集甲')).toBeVisible()
      expect(screen.queryByRole('button', { name: /加载播放列表|在频道内搜索/ })).toBeNull()
      expect(mocks.apiPost).not.toHaveBeenCalled()
      for (const [index, label] of ['确认订阅', '切换来源', '解除指定'].entries()) {
        const panel = await openPanel('指定来源订阅', index === 0 ? 0 : 1)
        const action = await panel.findByRole('button', { name: label })
        expect(action).toBeDisabled()
        if (index === 1) expect(panel.getByText(/已指定.*原频道/)).toBeVisible()
        if (index === 2) expect(panel.getByText(/解除后保留本季订阅/)).toBeVisible()
        await waitFor(() => expect(panel.getByRole('checkbox')).toBeEnabled())
        await fireEvent.click(panel.getByRole('checkbox'))
        if (index < 2) {
          expect(panel.getByRole('switch', { name: '测试视频' })).toBeDisabled()
          const handle = panel.getByRole('button', { name: '拖动 测试视频 排序' })
          await fireEvent.click(handle)
          expect(action).toBeEnabled()
          await fireEvent.keyDown(handle, { key: 'ArrowUp' })
          expect(action).toBeDisabled()
          await fireEvent.click(panel.getByRole('checkbox'))
        }
        await fireEvent.click(action)
        await fireEvent.click(action)
        expect(
          await panel.findByText(index === 2 ? '已解除指定，保留本季订阅。' : '已指定本季订阅来源。'),
        ).toBeVisible()
        await fireEvent.click(panel.getByText('关闭'))
      }
      expect(mocks.apiPost.mock.calls.map(([path, body]) => [path, body])).toEqual(
        ['inspect', 'bind', 'inspect', 'bind', 'inspect', 'unbind'].map((action, index) => [
          'subscribe/resource/group',
          {
            action,
            media_source: 'themoviedb',
            media_type: '电视剧',
            media_id: '1396',
            season: 0,
            type_id: 'youtube.video',
            source_id: 'youtube',
            registration_id: 'batch',
            ...(action === 'bind'
              ? { resource_sources: ['Sample/video', 'builtin.bt'] }
              : action === 'unbind'
                ? { resource_sources: ['builtin.bt'] }
                : {}),
            ...(index < 2 ? { resource_id: 'a', group_id: 'publisher' } : { resource_id: 'b', group_id: 'A' }),
          },
        ]),
      )
    })

    it('仅指定来源时解除前需明确选择替代来源', async () => {
      mocks.apiPost
        .mockResolvedValueOnce({
          success: true,
          data: {
            subscription_id: 1,
            scope_id: 'persistent-publisher',
            title: '发布者',
            target_source_key: 'Sample/video',
            source_key: 'Sample/video',
            resource_sources: ['Sample/video'],
          },
        })
        .mockResolvedValueOnce({ success: true, data: { subscription_id: 1 } })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch)])
      const panel = await openPanel('指定来源订阅')
      const pt = await panel.findByRole('switch', { name: 'PT 站点' })
      expect(panel.getByRole('checkbox')).toBeDisabled()
      expect(panel.getByRole('button', { name: '解除指定' })).toBeDisabled()
      expect(panel.getByText(/请至少选择一个资源来源/)).toBeVisible()
      expect(panel.getByRole('switch', { name: '配音服务' })).toBeDisabled()
      await fireEvent.click(pt)
      await fireEvent.click(panel.getByRole('checkbox'))
      await fireEvent.click(panel.getByRole('button', { name: '解除指定' }))
      expect(await panel.findByText('已解除指定，保留本季订阅。')).toBeVisible()
      expect(mocks.apiPost).toHaveBeenLastCalledWith(
        'subscribe/resource/group',
        expect.objectContaining({ action: 'unbind', resource_sources: ['builtin.bt'] }),
        expect.anything(),
      )
    })

    it('订阅失败不展示内部错误，重新查询后再次确认，失去权限关闭对话框', async () => {
      mocks.apiPost
        .mockResolvedValueOnce({ success: true, data: { target_source_key: 'Sample/video' } })
        .mockRejectedValueOnce(new Error('secret'))
        .mockResolvedValueOnce({ success: true, data: { target_source_key: 'Sample/video' } })
      await renderResource(tvRoute, false, true)
      finishStream(await latestEventSource(), [episodeVideo('a', 1, batch)])
      const panel = await openPanel('指定来源订阅')
      await fireEvent.click(await panel.findByRole('checkbox'))
      await fireEvent.click(panel.getByRole('button', { name: '确认订阅' }))
      await fireEvent.click(await panel.findByRole('button', { name: '重试' }))
      expect(screen.queryByText(/secret/)).toBeNull()
      expect(await panel.findByRole('button', { name: '确认订阅' })).toBeDisabled()
      useUserStore().superUser = false
      await nextTick()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.queryByRole('button', { name: /批量选集|指定来源订阅/ })).toBeNull()
      expect(mocks.apiPost.mock.calls.map(([, body]) => body.action)).toEqual(['inspect', 'bind', 'inspect'])
    })
  })

  it('shows each list once across channels and shares the download receipt without counting a video twice', async () => {
    const first = episodeVideo('A', 1, { groups: [playlist] })
    const duplicate = episodeVideo('A', 1, { groups: [playlist, otherList] })
    const second = episodeVideo('B', 2, { groups: [playlist], byline: '发布乙' })
    mocks.apiPost.mockResolvedValue({ success: true, data: { download_id: 'resource:' + 'a'.repeat(64) } })
    await renderResource(tvRoute, false, true)
    finishStream(await latestEventSource(), [first, duplicate, second, createTorrent(), episodeVideo('C', 3)])
    expect(await screen.findByText('合集甲')).toBeVisible()
    expect(screen.getByText('合集乙')).toBeVisible()
    expect(screen.queryByRole('button', { name: /按频道|按播放列表|全部视频/ })).toBeNull()
    expect(screen.queryByRole('combobox', { name: /播放列表/ })).toBeNull()
    expect(screen.queryByText('+1')).toBeNull()
    expect(screen.getAllByRole('link', { name: '查看播放列表' }).map(link => link.getAttribute('href'))).toEqual([
      playlist.page_url,
      otherList.page_url,
    ])
    expect(screen.getByRole('link', { name: '发布频道' })).toBeVisible()
    expect(screen.getByRole('button', { name: '在频道内搜索更多' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '加载播放列表中的更多视频' })).toBeNull()
    expect(screen.queryByText('剧集视频 C')).toBeNull()
    const toggles = screen.getAllByRole('button', { name: '展开视频' })
    expect(toggles).toHaveLength(3)
    await fireEvent.click(toggles[0])
    await fireEvent.click(toggles[1])
    expect(screen.getByText('发布乙')).toBeVisible()
    expect(screen.getAllByText('剧集视频 A')).toHaveLength(2)
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '4')
    expect(screen.getByTestId('torrent-card')).toBeVisible()
    expect(mocks.apiPost).not.toHaveBeenCalled()
    const submit = screen.getAllByRole('button', { name: '入库' })[0]
    await waitFor(() => expect(submit).toBeEnabled())
    await fireEvent.click(submit)
    await fireEvent.click(await screen.findByRole('button', { name: '确认入库' }))
    await waitFor(() => expect(screen.getAllByText('已入库')).toHaveLength(2))
    expect(mocks.apiPost).toHaveBeenCalledOnce()
  })

  it('hides and restores weak-only groups while counting the hidden video once', async () => {
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [
      createTorrent(),
      episodeVideo('weak', 1, { groups: [playlist, otherList], match_level: 'low' }),
    ])
    const toggle = await screen.findByRole('button', { name: '显示低匹配 (1)' })
    expect(screen.queryByText('合集甲')).toBeNull()
    await fireEvent.click(toggle)
    expect(screen.getByText('合集甲')).toBeVisible()
    expect(screen.getByText('合集乙')).toBeVisible()
    expect(screen.getAllByText('已识别 0 集')).toHaveLength(2)
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '2')
    await fireEvent.click(screen.getByRole('button', { name: '隐藏低匹配 (1)' }))
    expect(screen.queryByText('合集乙')).toBeNull()
    expect(screen.getByTestId('torrent-card')).toBeVisible()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('loads only the unread playlist, regroups existing videos and hides the action when coverage is complete', async () => {
    const more = '加载播放列表中的更多视频'
    const anchor = episodeVideo('first', 1, { groups: [unreadList], season_episode_count: 3 })
    const other = episodeVideo('other', 2, {
      groups: [{ ...publisher, id: 'other', title: '频道乙' }],
      byline: '频道乙',
    })
    const moved = episodeVideo('other', 15, { groups: [unreadList], title: '越权改写' })
    const last = episodeVideo('third', 3, { groups: [unreadList] })
    mocks.apiPost
      .mockResolvedValueOnce({ success: true, data: { items: [moved], has_more: true } })
      .mockResolvedValueOnce({ success: true, data: { items: [last, last], has_more: true } })
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [anchor, other])
    const load = await screen.findByRole('button', { name: more })
    await waitFor(() => expect(load).toBeEnabled())
    expect(screen.getByText('频道乙')).toBeVisible()
    await fireEvent.click(load)
    expect(await screen.findByText('已识别 2/3 集')).toBeVisible()
    expect(mocks.apiPost.mock.calls[0][0]).toBe('search/resource/group')
    expect(mocks.apiPost.mock.calls[0][1]).toEqual({
      media_source: 'themoviedb',
      media_type: '电视剧',
      media_id: '1396',
      season: 0,
      source_id: 'youtube',
      type_id: 'youtube.video',
      resource_id: 'first',
      group_id: 'A',
      registration_id: 'batch',
    })
    expect(screen.queryByRole('link', { name: '发布频道' })).toBeNull()
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
    expect(screen.queryByText('越权改写')).toBeNull()
    expect(screen.getByText('频道乙')).toBeVisible()
    expect(screen.getByText('剧集视频 other')).toBeVisible()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '2')
    await fireEvent.click(screen.getByRole('button', { name: more }))
    expect(await screen.findByText('已识别 3/3 集')).toBeVisible()
    expect(screen.queryByRole('button', { name: more })).toBeNull()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
    expect(mocks.apiPost).toHaveBeenCalledTimes(2)
  })

  it.each([
    { name: '在频道内搜索更多', groups: [publisher] },
    { name: '加载播放列表中的更多视频', groups: [unreadList] },
  ])('allows retry after failure and closes $name on empty success', async ({ name, groups }) => {
    mocks.apiPost
      .mockRejectedValueOnce(new Error('internal'))
      .mockResolvedValueOnce({ success: true, data: { items: [], has_more: false } })
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [episodeVideo('one', 1, { groups })])
    expect(await screen.findByRole('button', { name: '展开视频' })).toBeVisible()
    expect(screen.queryByRole('article')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled())
    await fireEvent.click(screen.getByRole('button', { name }))
    expect(await screen.findByText(/加载失败，请重试/)).toBeVisible()
    expect(screen.getByRole('article')).toHaveTextContent('剧集视频 one')
    await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled())
    await fireEvent.click(screen.getByRole('button', { name }))
    expect(await screen.findByText(/暂无其他相关视频/)).toBeVisible()
    expect(screen.queryByRole('button', { name })).toBeNull()
    expect(mocks.apiPost).toHaveBeenCalledTimes(2)
  })

  it('replays the original diagnostics separately from channel additions and keeps loaded groups closed to further requests', async () => {
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 3, retained: 1 }
    const results = [
      episodeVideo('first', 1, { groups: [{ ...publisher, expand_label: undefined }] }),
      episodeVideo('second', 2, { groups: [{ ...publisher, expand_label: undefined }] }),
    ]
    mocks.apiGet.mockResolvedValueOnce({ success: true, data: { params: tvRoute.query, diagnostics, results } })
    await renderResource()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toHaveTextContent('初次保留 1 · 补查新增 1')
    await fireEvent.click(screen.getByRole('button', { name: '展开视频' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
  })

  it('limits channel loading to one request and ignores late results after a new search', async () => {
    let finish!: (data: unknown) => void
    mocks.apiPost.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    const rendered = await renderResource(tvRoute)
    finishStream(await latestEventSource(), [episodeVideo('one', 1)])
    const load = await screen.findByRole('button', { name: '在频道内搜索更多' })
    await waitFor(() => expect(load).toBeEnabled())
    await fireEvent.click(load)
    await fireEvent.click(load)
    expect(mocks.apiPost).toHaveBeenCalledOnce()
    await rendered.router.push({ path: '/resource', query: episodeQuery })
    finishStream(await latestEventSource(2), [episodeVideo('new', 2)])
    expect(await screen.findByText('剧集视频 new')).toBeVisible()
    finish({ success: true, data: { items: [episodeVideo('late', 4)], has_more: false } })
    await flushAsyncWork()
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.queryByText('剧集视频 late')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开视频' })).toBeNull()
    useUserStore().userID = 811
    await nextTick()
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
  })

  it('discards an in-flight author response after permissions change', async () => {
    let finish!: (data: unknown) => void
    mocks.apiPost.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    await renderResource(tvRoute)
    finishStream(await latestEventSource(), [episodeVideo('one', 1)])
    expect(await screen.findByRole('button', { name: '展开视频' })).toBeVisible()
    expect(screen.queryByRole('article')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: '在频道内搜索更多' })).toBeEnabled())
    await fireEvent.click(screen.getByRole('button', { name: '在频道内搜索更多' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledTimes(1))
    useUserStore().permissions.search = false
    finish({ success: true, data: { items: [episodeVideo('late', 2)], has_more: false } })
    await flushAsyncWork()
    expect(screen.queryByRole('button', { name: '在频道内搜索更多' })).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '展开视频' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('restores online-only results in the main grid with a single count and no AI request', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: { params: movieRoute.query, results: [video('Mbj0ZTqVgOg', '镜子原版'), video('NrMINC5xjMs')] },
    })
    await renderResource({ path: '/resource' }, true)
    const grid = await screen.findByTestId('result-grid')
    const rows = within(grid).getAllByRole('article')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('镜子原版')
    expect(rows[0]).toHaveTextContent('示例影院')
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', 'https://cinema.example/watch?v=Mbj0ZTqVgOg')
    expect(rows[1]).toHaveTextContent('镜子修复版')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-online-only', 'true')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '2')
    expect(screen.queryByTestId('resource-empty-state')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /智能推荐/ })).not.toBeInTheDocument()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('allows download only after the complete mixed stream settles, never from previews or partial batches', async () => {
    await renderResource(movieRoute, false, true)
    const source = await latestEventSource()
    const url = new URL(source.url)
    expect(url.pathname).toBe('/api/v1/search/media/1396/stream')
    expect(url.searchParams.get('mtype')).toBe('电影')
    expect(url.searchParams.has('sites')).toBe(false)
    const first = video('Mbj0ZTqVgOg', '镜子原版')
    source.message({ type: 'append', items: [video('preview', '预览视频')] })
    const batch = { replace_batch: true, batch_count: 2, total_items: 3 }
    source.message({ ...batch, type: 'replace', batch_index: 0, items: [first] })
    await nextTick()
    expect(screen.queryByText(/镜子原版/)).not.toBeInTheDocument()
    source.message({ ...batch, type: 'append', batch_index: 1, items: [createTorrent(), video('NrMINC5xjMs')] })
    const grid = await screen.findByTestId('result-grid')
    const buttons = within(grid).getAllByRole('button', { name: '入库' })
    expect(buttons).toHaveLength(2)
    expect(buttons[1]).toBeDisabled()
    expect(screen.queryByText(/预览视频/)).not.toBeInTheDocument()
    source.message({ type: 'done' })
    source.fail()
    await waitFor(() => expect(buttons[1]).toBeEnabled())
    expect(within(grid).getAllByTestId('torrent-card')).toHaveLength(1)
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
  })

  it.each(['card', 'row'])('mixes both resource types and filters them in one %s grid', async view => {
    localStorage.setItem('MPTorrentsViewType', view)
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'idle' } })
    await renderResource(movieRoute, true)
    const pt = createTorrent({ title: '种子甲' })
    pt.resource = { source_id: 'builtin.bt', type_id: 'bt.torrent', resource_id: '1', title: 'BT' }
    finishStream(await latestEventSource(), [pt, createTorrent({ name: '乙', title: '种子乙' }), video('NrMINC5xjMs')])
    const grid = within(await screen.findByTestId('result-grid'))
    const rows = grid.getAllByRole('article')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('种子甲')
    expect(rows[1]).toHaveTextContent('镜子修复版')
    expect(rows[2]).toHaveTextContent('种子乙')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
    expect(await screen.findByRole('button', { name: /智能推荐/ })).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '筛选在线' }))
    expect(grid.getAllByRole('article')).toHaveLength(1)
    expect(grid.getByText(/镜子修复版/)).toBeVisible()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '1')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-online-only', 'true')
    expect(screen.queryByRole('button', { name: /智能推荐/ })).not.toBeInTheDocument()
    expect(mocks.apiPost.mock.calls.every(([, body]) => body.check_only)).toBe(true)

    await fireEvent.click(screen.getByRole('button', { name: '筛选种子' }))
    expect(grid.getAllByTestId(view === 'card' ? 'torrent-card' : 'torrent-row')).toHaveLength(2)
    expect(grid.queryByText(/镜子修复版/)).not.toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '2')
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-online-only', 'false')
    expect(screen.getByRole('button', { name: /智能推荐/ })).toBeInTheDocument()
  })

  it('keeps the online receipt across view changes, an empty filter and manual paging', async () => {
    mocks.appMode = true
    mocks.apiPost.mockResolvedValue({ success: true, data: { download_id: 'resource:' + 'a'.repeat(64) } })
    await renderResource(movieRoute, false, true)
    finishPage(await latestEventSource(), [createTorrent({ site: 'Site B', title: '站点乙' }), video('NrMINC5xjMs')])
    const button = await screen.findByRole('button', { name: '入库' })
    await waitFor(() => expect(button).toBeEnabled())
    await fireEvent.click(button)
    await fireEvent.click(await screen.findByRole('button', { name: '确认入库' }))
    expect(await screen.findByText('已入库')).toBeVisible()
    mocks.dynamicButtonOptions.onClick()
    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('站点乙')
    expect(screen.getByText('已入库')).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    expect(screen.queryByTestId('result-grid')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清除筛选' })).toBeVisible()
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    finishPage(
      await latestEventSource(2),
      [createTorrent({ title: '续页' }), video('unexpected', '意外视频')],
      1,
      false,
    )
    expect(await screen.findByText('续页')).toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '1')
    expect(screen.queryByText(/镜子修复版/)).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '重置条件' }))
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-count', '3')
    expect(screen.queryByText(/意外视频/)).not.toBeInTheDocument()
    expect(screen.getByText(/镜子修复版/)).toBeVisible()
    expect(screen.getByText('已入库')).toBeVisible()
    expect(mocks.apiPost).toHaveBeenCalledOnce()
  })

  it('removes stale versions on an empty silent refresh after an HTTP fallback', async () => {
    mocks.apiGet.mockResolvedValueOnce({ data: [video('NrMINC5xjMs')], success: true })
    await renderResource(movieRoute)
    ;(await latestEventSource()).fail()
    expect(await screen.findByText(/镜子修复版/)).toBeVisible()
    await mocks.keepAliveRefresh()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    const restoreNow = advancePastSilentRefreshWindow()
    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    await mocks.keepAliveRefresh()
    restoreNow()
    expect(screen.queryByText(/镜子修复版/)).not.toBeInTheDocument()
    expect(screen.getByTestId('resource-empty-state')).toBeVisible()
  })

  it('retains episode and source scope across manual paging and drops the warning when there are other results', async () => {
    await renderResource({ path: '/resource', query: episodeQuery })
    const first = await latestEventSource()
    const item = video('maybe', '特别篇（待确认）')
    Object.assign(item.resource, { media_type: '电视剧', season: 0, episodes: [2], match_warning: '未标明是哪一季' })
    finishPage(first, [item])
    expect(await screen.findByText(/找到的资源都需要核对/)).toBeVisible()
    expect(screen.getByRole('article')).toHaveTextContent('未标明是哪一季')
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    expect(Object.fromEntries(new URL(next.url).searchParams)).toMatchObject({
      season: '0',
      episode: '2',
      manual_paging: 'true',
      page: '1',
      source: 'opaque-source-a',
    })
    finishPage(next, [createTorrent({ title: '确定的种子' })], 1, false)
    expect(await screen.findByText('确定的种子')).toBeVisible()
    expect(screen.queryByText(/找到的资源都需要核对/)).toBeNull()
    expect(screen.getByText(/未标明是哪一季/)).toBeVisible()
  })

  it('replays an episode from the latest search including numeric season zero on refresh', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: { params: { ...episodeQuery, season: 0, episode: 2 }, results: [] },
    })
    await renderResource()
    expect(await screen.findByText(/未找到这一集的候选资源/)).toBeVisible()
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject(episodeQuery)
    const emptyState = screen.getByRole('status', { name: '没有找到匹配的资源' })
    await fireEvent.click(within(emptyState).getByRole('button', { name: '重新搜索' }))
    const source = await latestEventSource()
    expect(Object.fromEntries(new URL(source.url).searchParams)).toMatchObject({ season: '0', episode: '2' })
    finishStream(source, [])
  })

  it.each([
    { sites: '9', code: '', hint: '本次仅搜索了指定站点' },
    { sites: '', code: 'provider_error', hint: '部分来源请求失败' },
    { sites: '', code: 'provider_timeout', hint: '部分来源搜索超时' },
    { sites: '', code: '', hint: '未找到这一集的候选资源' },
  ])('explains the scope and outcome of an empty episode search ($hint)', async ({ sites, code, hint }) => {
    await renderResource({ path: '/resource', query: { ...episodeQuery, sites } })
    const diagnostics = createSearchDiagnostics()
    diagnostics.warnings = code ? [{ code }] : []
    finishPage(await latestEventSource(), [], 0, false, diagnostics)
    await waitFor(() => expect(document.body).toHaveTextContent(hint))
    if (code) {
      expect(screen.getByText(/部分来源未能完成搜索/)).toBeVisible()
      expect(screen.queryByText(/未找到这一集的候选资源/)).toBeNull()
    }
  })

  it.each([{ type: '电影' }, { season: '' }, { episode: '0' }, { episode: '1.2' }])(
    'omits invalid or out-of-scope episode parameters %j',
    async patch => {
      await renderResource({ path: '/resource', query: { ...episodeQuery, ...patch } })
      const source = await latestEventSource()
      expect(new URL(source.url).searchParams.has('episode')).toBe(false)
      finishStream(source, [])
    },
  )

  it('shows diagnostics only after the current successful terminal event', async () => {
    await renderResource({ path: '/resource', query: { keyword: '诊断测试', result_type: 'torrent' } })
    const source = await latestEventSource()
    source.message({ type: 'replace', items: [], diagnostics: createSearchDiagnostics(), value: 100 })
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
    source.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    source.fail()
    const panel = await screen.findByRole('status', { name: '本页搜索情况' })
    expect(panel).toHaveTextContent('候选 0 · 保留 0')
    expect(panel).not.toHaveTextContent('规则“中文字幕”未应用')
  })

  it('restores optional diagnostics with the matching remembered results', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '记住的搜索' },
        results: [],
        diagnostics: createSearchDiagnostics(),
      },
    })
    await renderResource()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toBeInTheDocument()
  })

  it('ignores diagnostics from a canceled stream and supports old backend events', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '旧搜索', result_type: 'torrent' } })
    const old = await latestEventSource()
    await rendered.router.push({ path: '/resource', query: { keyword: '新搜索', result_type: 'torrent' } })
    const current = await latestEventSource(2)
    old.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    finishStream(current, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
  })

  it('replaces page diagnostics on continuation instead of presenting accumulated results as page counts', async () => {
    await renderResource({ path: '/resource', query: { keyword: '分页诊断', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ name: '第一页媒体', title: '第一页资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const next = await latestEventSource(2)
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 3, retained: 1 }
    finishPage(next, [createTorrent({ name: '第二页媒体', title: '第二页资源' })], 1, false, diagnostics)
    expect(await screen.findByText('第二页资源')).toBeInTheDocument()
    expect(screen.getByText('第一页资源')).toBeInTheDocument()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toHaveTextContent('候选 3 · 保留 1')
  })

  it('waits for each AI status request, pauses hidden tabs, and stops after unmount', async () => {
    let checks = 0
    let completePoll!: (value: unknown) => void
    let signal: AbortSignal | undefined
    mocks.apiPost.mockImplementation((_path, body, config) => {
      if (!body.check_only) return Promise.resolve({ success: true, data: { status: 'running' } })
      checks++
      if (checks === 1) return Promise.resolve({ success: true, data: { status: 'idle' } })
      signal = config?.signal
      if (checks === 2)
        return new Promise(resolve => {
          completePoll = resolve
        })
      return Promise.resolve({ success: true, data: { status: 'running' } })
    })
    const view = await renderResource(
      { path: '/resource', query: { keyword: '单路推荐', result_type: 'torrent' } },
      true,
    )
    finishPage(await latestEventSource(), [createTorrent({ title: '单路推荐资源' })])
    const button = (await screen.findAllByRole('button', { name: /智能推荐/ }))[0]
    await waitFor(() => expect(button).toBeEnabled())
    await fireEvent.click(button)
    await waitFor(() => expect(checks).toBe(2))
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(checks).toBe(2)
    completePoll({ success: true, data: { status: 'running' } })
    await vi.advanceTimersByTimeAsync(4999)
    expect(checks).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(checks).toBe(3)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(checks).toBe(3)
    view.unmount()
    expect(signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(checks).toBe(3)
  })

  it('keeps pagination available after filtering returns zero rows and advances only on a click', async () => {
    await renderResource({ path: '/resource', query: { keyword: '分页零条', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [])
    const buttons = await screen.findAllByRole('button', { name: '继续加载' })
    await mocks.keepAliveRefresh()
    expect(EventSourceFake.instances).toHaveLength(1)
    await fireEvent.click(buttons.at(-1)!)
    await fireEvent.click(buttons[0])
    const next = await latestEventSource(2)
    expect(new URL(next.url).pathname).toBe('/api/v1/search/title/stream')
    expect(new URL(next.url).searchParams.get('page')).toBe('1')
    expect(new URL(next.url).searchParams.get('source')).toBe('opaque-source-a')
    expect(new URL(next.url).searchParams.has('prev_signature')).toBe(false)
    expect(new URL(next.url).searchParams.has('source_keyword')).toBe(false)
    finishPage(next, [createTorrent({ title: '旧集资源' })], 1)
    expect(await screen.findByText('旧集资源')).toBeInTheDocument()
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const last = await latestEventSource(3)
    expect(new URL(last.url).searchParams.get('page')).toBe('2')
    expect(new URL(last.url).searchParams.has('prev_signature')).toBe(false)
    finishPage(last, [], 2, false)
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument())
  })

  it.each([false, true])('shows each site failure once across keyword sources (batched=%s)', async batched => {
    await renderResource({ path: '/resource', query: { keyword: '失败提示', result_type: 'torrent' } })
    const first = await latestEventSource()
    const error = '站点请求或页面解析失败（返回登录或权限提示页）'
    const sources: SearchSourcePage[] = ['title', 'english-title', 'alias'].map(source => ({
      source,
      site_name: '1PTBA',
      page: 0,
      can_continue: true,
      error,
    }))
    sources.push({ source: 'b', site_name: 'Other Site', page: 0, can_continue: true, error: 'timeout' })
    const result = { sources, total_items: 0, value: 100 }
    first.message({
      type: 'replace',
      items: [],
      ...result,
      ...(batched ? { replace_batch: true, batch_index: 0, batch_count: 1, batch_done: true } : {}),
    })
    first.message({ type: 'done', ...result })
    first.fail()

    expect(await screen.findByText(`1PTBA: ${error}；Other Site: timeout`)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled()
  })

  it.each(['site', 'connection'])('retries the same page after a %s failure', async failure => {
    await renderResource({ path: '/resource', query: { keyword: '失败续搜', result_type: 'torrent' } })
    finishPage(await latestEventSource(), [createTorrent({ title: '已显示资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const failed = await latestEventSource(2)
    if (failure === 'site') {
      const sources = [{ source: 'opaque-source-a', page: 1, can_continue: true, error: 'timeout' }]
      failed.message({ type: 'replace', items: [], sources, total_items: 0, value: 100 })
      failed.message({ type: 'done', sources })
    }
    failed.fail()
    await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
    expect(screen.getByText('已显示资源')).toBeInTheDocument()
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const retried = await latestEventSource(3)
    expect(new URL(retried.url).searchParams.get('page')).toBe('1')
    expect(new URL(retried.url).searchParams.has('prev_signature')).toBe(false)
    finishPage(retried, [], 1, false)
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument())
    expect(screen.getByText('已显示资源')).toBeInTheDocument()
  })

  it('ignores a late continuation after a new search starts', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '旧搜索', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ title: '原资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const continuation = await latestEventSource(2)
    const late = continuation.onmessage
    await rendered.router.push({ path: '/resource', query: { keyword: '新搜索', result_type: 'torrent' } })
    const fresh = await latestEventSource(3)
    finishStream(fresh, [createTorrent({ title: '新结果' })])
    late?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'replace',
          items: [createTorrent({ title: '旧翻页结果' })],
        }),
      }),
    )
    await flushAsyncWork()
    expect(await screen.findByText('新结果')).toBeInTheDocument()
    expect(screen.queryByText('旧翻页结果')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument()
  })

  it.each(['card', 'row'])('appends the next page in %s view without reordering or scrolling', async view => {
    localStorage.setItem('MPTorrentsViewType', view)
    await renderResource({ path: '/resource', query: { keyword: '追加搜索', result_type: 'torrent' } })
    const oldFirst = createTorrent({ name: '第一组', title: '原资源一' })
    const oldSecond = createTorrent({ name: '第二组', title: '原资源二' })
    oldFirst.torrent_info.pri_order = 2
    oldSecond.torrent_info.pri_order = 1
    oldSecond.torrent_info.size = 2
    const first = await latestEventSource()
    finishPage(first, [oldFirst, oldSecond])
    await screen.findByText('原资源一')
    const testId = view === 'card' ? 'torrent-card' : 'torrent-row'
    const titles = () => screen.getAllByTestId(testId).map(item => item.textContent)
    expect(titles()).toEqual(['原资源一', '原资源二'])
    const [header, footer] = screen.getAllByRole('button', { name: '继续加载' })
    expect(screen.getByRole('button', { name: '重新搜索' }).nextElementSibling).toBe(header)
    expect(
      screen.getAllByTestId(testId).at(-1)!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      await fireEvent.click(header)
      expect(footer).toBeDisabled()
      expect(header).toBeDisabled()
      await fireEvent.click(footer)
      const next = await latestEventSource(2)
      expect(EventSourceFake.instances).toHaveLength(2)
      expect(new URL(next.url).searchParams.get('page')).toBe('1')
      const newer = createTorrent({ name: '第三组', title: '追加资源' })
      newer.torrent_info.pri_order = 3
      newer.torrent_info.size = 3
      // 接口只返回本页，新资源即使排序更靠前，也先追加到已有展示结果后。
      finishPage(next, [newer], 1)
      await waitFor(() => expect(titles()).toEqual(['原资源一', '原资源二', '追加资源']))
      expect(
        screen.getAllByTestId(testId).at(-1)!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(scrollBy).not.toHaveBeenCalled()
      expect(scrollTo).not.toHaveBeenCalled()
      await fireEvent.click(screen.getByRole('button', { name: '按体积排序' }))
      await waitFor(() => expect(titles()).toEqual(['追加资源', '原资源二', '原资源一']))
      await fireEvent.click(footer)
      expect(new URL((await latestEventSource(3)).url).searchParams.get('page')).toBe('2')
    } finally {
      scrollBy.mockRestore()
      scrollTo.mockRestore()
    }
  })

  it('keeps every repeated record within the original card grouping', async () => {
    await renderResource({ path: '/resource', query: { keyword: '原有分组', result_type: 'torrent' } })
    const original = createTorrent({ title: '原版本' })
    const first = await latestEventSource()
    finishPage(first, [original])
    await screen.findByText('原版本')
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    finishPage(
      next,
      [createTorrent({ title: '新版本' }), original, createTorrent({ name: '其他组', title: '新资源' })],
      1,
    )
    await waitFor(() => expect(screen.getAllByTestId('torrent-card')).toHaveLength(2))
    expect(screen.getAllByTestId('torrent-card').map(item => item.textContent)).toEqual(['原版本', '新资源'])
    expect(screen.getAllByTestId('torrent-card')[0]).toHaveAttribute('data-alternatives', '新版本,原版本')
  })

  it.each(['detail URL', 'native torrent ID'])(
    'does not merge next-page records sharing the same %s',
    async identity => {
      localStorage.setItem('MPTorrentsViewType', 'row')
      await renderResource({ path: '/resource', query: { keyword: '保留重复资源', result_type: 'torrent' } })
      const original = createTorrent({ title: '第一页记录' })
      const repeated = createTorrent({
        title: '下一页记录',
        ...(identity === 'detail URL' ? { pageUrl: original.torrent_info.page_url } : {}),
      })
      if (identity === 'native torrent ID') {
        Object.assign(original.torrent_info, { site: 1, torrent_id: 'same-id' })
        Object.assign(repeated.torrent_info, { site: 1, torrent_id: 'same-id' })
      }
      finishPage(await latestEventSource(), [original])
      await screen.findByText('第一页记录')
      await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
      finishPage(await latestEventSource(2), [repeated, repeated], 1)
      await waitFor(() =>
        expect(screen.getAllByTestId('torrent-row').map(item => item.textContent)).toEqual([
          '第一页记录',
          '下一页记录',
          '下一页记录',
        ]),
      )
    },
  )

  it('preserves the selected site filter when the next page arrives', async () => {
    await renderResource({ path: '/resource', query: { keyword: '保留筛选', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ title: '原资源' })])
    await screen.findByText('原资源')
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
    const before = screen.getByTestId('torrent-filter-bar').getAttribute('data-sites')
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    finishPage(
      next,
      [
        createTorrent({ title: '下一页资源' }),
        createTorrent({ name: '另一站媒体', title: 'Site B 资源', site: 'Site B' }),
      ],
      1,
    )
    await flushAsyncWork()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', before || '')
    expect(screen.getByTestId('torrent-card')).toHaveAttribute('data-alternatives', '下一页资源')
    expect(screen.queryByText('Site B 资源')).not.toBeInTheDocument()
  })

  it.each(searchRouteCases)(
    'projects route input into the $apiEndpoint stream and exact fallback request',
    async ({ apiEndpoint, apiParams, displayTitle, expectedPath, query, result, streamParams }) => {
      const paged = query.result_type !== 'subtitle' && query.type !== '音乐'
      mocks.apiGet.mockResolvedValueOnce({ data: [result], success: true })
      const rendered = await renderResource({ path: '/resource', query })
      const source = await latestEventSource()
      const streamUrl = new URL(source.url)

      expect(streamUrl.pathname).toBe(expectedPath)
      expect(Object.fromEntries(streamUrl.searchParams)).toEqual({
        ...streamParams,
        ...(paged ? { manual_paging: 'true', page: '0' } : {}),
        _ts: expect.any(String),
        locale: 'zh-CN',
      })

      source.fail()

      // SSE 断流后回退到原普通请求，参数与分页前一致，不提供续页。
      await waitFor(() =>
        expect(mocks.apiGet).toHaveBeenCalledWith(apiEndpoint, { params: { ...apiParams, _ts: expect.any(String) } }),
      )
      expect(await screen.findByText(displayTitle)).toBeInTheDocument()
      if (query.result_type === 'subtitle') {
        expect(screen.getByTestId('subtitle-card')).toHaveAttribute('data-media-source', query.media_source ?? '')
        expect(screen.getByTestId('subtitle-card')).toHaveAttribute('data-media-id', query.media_id ?? '')
      }
      await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

      const storedParams = JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')
      expect(storedParams).toEqual({
        area: query.area ?? '',
        episode: query.episode ?? '',
        keyword: query.keyword ?? '',
        media_id: query.media_id ?? '',
        media_source: query.media_source ?? '',
        music_type: query.music_type ?? '',
        result_type: query.result_type === 'subtitle' ? 'subtitle' : 'torrent',
        season: query.season ?? '',
        sites: query.sites ?? '',
        title: query.title ?? '',
        type: query.type ?? '',
        year: query.year ?? '',
      })
    },
  )

  it('clears damaged stored parameters and restores the last searchable context', async () => {
    const restored = createTorrent({ title: '上次搜索结果' })
    localStorage.setItem('MP_ResourceSearchParams', '{damaged')
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'invalid', sites: '3' },
        results: [restored],
      },
    })

    await renderResource()

    expect(await screen.findByText('上次搜索结果')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context')
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toEqual({
      area: '',
      episode: '',
      keyword: '上次关键词',
      media_id: '',
      media_source: '',
      music_type: '',
      result_type: 'torrent',
      season: '',
      sites: '3',
      title: '',
      type: '',
      year: '',
    })
  })

  it('ignores malformed cached entries while restoring valid previous results', async () => {
    const malformed = {
      meta_info: createTorrent().meta_info,
      title: '被错误响应模型展平的缓存资源',
    } as unknown as Context
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'torrent' },
        results: [malformed, createTorrent({ title: '重启后恢复的资源' })],
      },
    })

    await renderResource()

    expect(await screen.findByText('重启后恢复的资源')).toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toBeInTheDocument()
    expect(screen.queryByText('被错误响应模型展平的缓存资源')).not.toBeInTheDocument()
  })

  it('shows a clean empty state when cached results contain no renderable resources', async () => {
    const malformed = {
      meta_info: createTorrent().meta_info,
      title: '被错误响应模型展平的缓存资源',
    } as unknown as Context
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'torrent' },
        results: Array.from({ length: 74 }, () => malformed),
      },
    })

    await renderResource()

    const emptyState = await screen.findByRole('status', { name: '没有找到匹配的资源' })
    expect(emptyState).toHaveTextContent('可以重新搜索，或调整关键词和站点范围后再试。')
    expect(emptyState).not.toHaveTextContent('74')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()
  })

  it('migrates a legacy composite media keyword only when restoring local search state', async () => {
    localStorage.setItem(
      'MP_ResourceSearchParams',
      JSON.stringify({ keyword: 'tmdb:77', result_type: 'torrent', sites: '6', title: '旧版媒体' }),
    )

    await renderResource()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))

    const refreshPromise = mocks.keepAliveRefresh()
    const source = await latestEventSource()
    const streamUrl = new URL(source.url)
    expect(streamUrl.pathname).toBe('/api/v1/search/media/77/stream')
    expect(Object.fromEntries(streamUrl.searchParams)).toMatchObject({
      media_source: 'themoviedb',
      sites: '6',
      title: '旧版媒体',
    })

    finishStream(source, [])
    await refreshPromise
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject({
      keyword: '',
      media_id: '77',
      media_source: 'themoviedb',
    })
  })

  it('ignores a zero media ID instead of starting a media identity search', async () => {
    await renderResource({
      path: '/resource',
      query: { media_id: '0', media_source: 'themoviedb', result_type: 'torrent' },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))
    expect(EventSourceFake.instances).toHaveLength(0)
    expect(localStorage.getItem('MP_ResourceSearchParams')).toBeNull()
  })

  it('does not automatically repeat a completed empty search when KeepAlive reactivates', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '没有结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [])
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
  })

  it('keeps the search context visible and can retry directly from the empty state', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '冷门资源', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [])

    const emptyState = await screen.findByRole('status', { name: '没有找到匹配的资源' })
    expect(emptyState).toHaveTextContent('可以重新搜索，或调整关键词和站点范围后再试。')
    expect(emptyState).toHaveTextContent('冷门资源')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()

    await fireEvent.click(within(emptyState).getByRole('button', { name: '重新搜索' }))

    const retrySource = await latestEventSource(2)
    expect(new URL(retrySource.url).searchParams.get('keyword')).toBe('冷门资源')
    finishStream(retrySource, [])
  })

  it('offers to clear filters when existing resources are hidden by the current filter', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '筛选空态', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ site: 'Site B', title: '筛选后可恢复资源' })])
    expect(await screen.findByText('筛选后可恢复资源')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))

    const emptyState = await screen.findByRole('status', { name: '当前筛选条件没有匹配项' })
    expect(emptyState).toHaveTextContent('清除筛选后可查看全部搜索结果。')
    expect(emptyState).not.toHaveTextContent('1 个资源')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()
    expect(screen.queryByText('筛选后可恢复资源')).not.toBeInTheDocument()

    await fireEvent.click(within(emptyState).getByRole('button', { name: '清除筛选' }))

    expect(await screen.findByText('筛选后可恢复资源')).toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '当前筛选条件没有匹配项' })).not.toBeInTheDocument()
  })

  it('separates confirmed music results from candidates without losing either view', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '音乐确认', result_type: 'torrent', type: '音乐' },
    })
    const exact = createTorrent({ title: '精确资源' })
    exact.meta_info.type = '音乐'
    exact.match_status = 'exact'
    const pending = createTorrent({ title: '待确认资源' })
    pending.meta_info.type = '音乐'
    pending.match_status = 'candidate'
    pending.match_reason = 'artist_unverified'
    finishStream(await latestEventSource(), [exact, pending])
    expect(await screen.findByText('精确资源')).toBeInTheDocument()
    expect(screen.getByText('待确认资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^待确认$/ }))
    await waitFor(() => expect(screen.queryByText('精确资源')).not.toBeInTheDocument())
    expect(screen.getByText('待确认资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^精确匹配$/ }))
    await waitFor(() => expect(screen.queryByText('待确认资源')).not.toBeInTheDocument())
    expect(screen.getByText('精确资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^全部资源$/ }))
    expect(await screen.findByText('待确认资源')).toBeInTheDocument()
  })

  it('keeps rejected music candidates visible with their manual review mode', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '音乐拒绝候选', result_type: 'torrent', type: '音乐' },
    })
    const rejected = createTorrent({ title: '被拒但可人工确认的资源' })
    rejected.meta_info.type = '音乐'
    rejected.match_status = 'candidate'
    rejected.match_reason = 'title_mismatch'
    finishStream(await latestEventSource(), [rejected])

    expect(await screen.findByText('被拒但可人工确认的资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^精确匹配$/ }))
    const emptyState = await screen.findByTestId('resource-empty-state')
    expect(emptyState).toHaveTextContent('找到 1 个音乐候选，但没有通过身份匹配')
    expect(emptyState).toHaveTextContent('切换到“待确认”查看候选资源及匹配原因。')
    await fireEvent.click(screen.getByRole('tab', { name: /^待确认$/ }))
    expect(await screen.findByText('被拒但可人工确认的资源')).toBeInTheDocument()
  })

  it('describes music identity matching when an older backend returns only rejected counts', async () => {
    await renderResource({ path: '/resource', query: { keyword: '2026 原音精选', type: '音乐' } })
    const source = await latestEventSource()
    source.message({ type: 'replace', items: [], candidate_items: 15, total_items: 0, value: 100 })
    source.message({ type: 'done' })
    source.fail()

    const emptyState = await screen.findByTestId('resource-empty-state')
    expect(emptyState).toHaveTextContent('找到 15 个音乐候选，但没有通过身份匹配')
    expect(emptyState).not.toHaveTextContent('过滤规则')
  })

  it('keeps the filter explanation when music candidates were actually filtered before matching', async () => {
    await renderResource({ path: '/resource', query: { keyword: '音质不符', type: '音乐' } })
    const source = await latestEventSource()
    source.message({
      type: 'replace',
      items: [],
      candidate_items: 2,
      total_items: 0,
      match_counts: { filter_params: 2 },
      value: 100,
    })
    source.message({ type: 'done' })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 2 个资源，但均不符合过滤规则')
  })

  it.each([
    {
      item: createTorrent({ title: '流式资源预览' }),
      query: { keyword: '流式资源', result_type: 'torrent' },
      testId: 'torrent-card',
      title: '流式资源预览',
    },
    {
      item: createSubtitle('流式字幕预览'),
      query: { keyword: '流式字幕', result_type: 'subtitle' },
      testId: 'subtitle-card',
      title: '流式字幕预览',
    },
  ])('shows $title from an append event before the final result arrives', async ({ item, query, testId, title }) => {
    await renderResource({ path: '/resource', query })
    const source = await latestEventSource()

    vi.useFakeTimers()
    try {
      source.message({
        items: [item],
        text: '正在聚合搜索结果',
        total_items: 2,
        type: 'append',
        value: 25,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()

      expect(screen.getByTestId(testId)).toHaveTextContent(title)
      source.message({ type: 'done' })
      source.fail()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the SSE business error instead of replacing it with the generic empty-state message', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    source.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('搜索服务暂不可用')
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('restores the default empty-state message when a new search succeeds without results', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败', result_type: 'torrent' },
    })
    const failedSource = await latestEventSource()
    failedSource.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })
    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('搜索服务暂不可用')

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '正常空结果', result_type: 'torrent' },
    })
    const emptySource = await latestEventSource(2)
    finishStream(emptySource, [])

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('没有找到匹配的资源')
    expect(screen.queryByText('搜索服务暂不可用')).not.toBeInTheDocument()
  })

  it('shows a friendly message when all candidate resources are filtered out', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '过滤空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    // 搜索阶段返回候选资源，最终替换事件为空表示全部被过滤规则淘汰
    source.message({
      items: [createTorrent({ title: '候选资源' })],
      stage: 'searching',
      total_items: 19,
      type: 'append',
    })
    source.message({
      candidate_items: 19,
      items: [],
      stage: 'filtered',
      total_items: 0,
      type: 'replace',
      value: 100,
    })
    source.message({ type: 'done' })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 19 个资源，但均不符合过滤规则')
    expect(screen.queryByText('未搜索到任何资源')).not.toBeInTheDocument()
  })

  it('shows a friendly message when the done event reports filtered candidates for title search', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '标题过滤空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    // 标题搜索没有 replace 事件，候选数由 done 事件的 candidate_items 携带
    source.message({
      candidate_items: 5,
      items: [],
      total_items: 0,
      type: 'done',
    })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 5 个资源，但均不符合过滤规则')
  })

  it('distinguishes an invalid rule configuration from candidates that simply do not match', async () => {
    await renderResource({ path: '/resource', query: { keyword: '旧规则搜索', result_type: 'torrent' } })
    const source = await latestEventSource()
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 146, retained: 0 }
    diagnostics.warnings = [{ code: 'rule_id_invalid', rule_group: '国产剧', rule_ids: [' Pre Candidate'] }]
    source.message({ type: 'replace', stage: 'filtered', items: [], candidate_items: 146, total_items: 0, value: 100 })
    source.message({ type: 'done', stage: 'done', diagnostics })
    source.fail()
    const empty = await screen.findByTestId('resource-empty-state')
    expect(empty).toHaveTextContent('发现过滤规则配置异常')
    expect(empty).toHaveTextContent('修复规则 ID 或规则组表达式')
    expect(empty).not.toHaveTextContent('均不符合过滤规则')
    expect(screen.getByRole('status', { name: '本页搜索情况' })).toHaveTextContent('" Pre Candidate"')
  })

  it.each([false, true])(
    'clears completed SSE pagination when the initial search falls back to HTTP (batched=%s)',
    async batched => {
      mocks.apiGet.mockResolvedValueOnce({ success: true, data: [createTorrent({ title: 'HTTP 回退资源' })] })
      await renderResource({ path: '/resource', query: { keyword: '首页断流回退', result_type: 'torrent' } })
      const first = await latestEventSource()
      const items = Array.from({ length: batched ? 49 : 1 }, (_, index) =>
        createTorrent({ title: `SSE 资源-${index}` }),
      )
      const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 0, can_continue: true }]
      const result = { sources, total_items: items.length, value: 100 }
      if (batched) {
        const batch = { ...result, replace_batch: true, batch_count: 2 }
        first.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
        first.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
      } else {
        first.message({ ...result, type: 'replace', items })
      }
      first.fail()
      expect(await screen.findByText('HTTP 回退资源')).toBeInTheDocument()
      expect(screen.queryByText('SSE 资源-0')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.queryAllByRole('button', { name: '继续加载' })).toHaveLength(0))
    },
  )

  it('restores the default empty-state message when the fallback request succeeds without results', async () => {
    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '降级空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('没有找到匹配的资源')
    expect(screen.queryByText('搜索连接已断开')).not.toBeInTheDocument()
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('ignores heartbeat messages and accepts final results carried only by the done event', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '收尾结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    const result = createTorrent({ title: '仅在完成消息返回' })

    source.message({ type: 'heartbeat' })
    expect(screen.queryByText('仅在完成消息返回')).not.toBeInTheDocument()

    source.message({
      items: [result],
      total_items: 1,
      type: 'done',
      value: 100,
    })
    source.fail()

    expect(await screen.findByText('仅在完成消息返回')).toBeInTheDocument()
  })

  it('silently refreshes existing results and keeps them visible until the replacement is complete', async () => {
    const oldResult = createTorrent({ title: '现有结果' })
    const newResult = createTorrent({ title: '静默刷新结果' })
    await renderResource({
      path: '/resource',
      query: { keyword: '可刷新', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [oldResult])
    expect(await screen.findByText('现有结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    let resolveRefresh!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRefresh = resolve
      }),
    )
    const refreshPromise = mocks.keepAliveRefresh()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    expect(screen.getByText('现有结果')).toBeInTheDocument()
    expect(screen.queryByText('静默刷新结果')).not.toBeInTheDocument()

    resolveRefresh({ data: [newResult], success: true })
    await refreshPromise

    expect(await screen.findByText('静默刷新结果')).toBeInTheDocument()
    expect(screen.queryByText('现有结果')).not.toBeInTheDocument()
    restoreNow()
  })

  it('reuses fresh results without searching sites again when KeepAlive reactivates', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '新鲜结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刚搜到的结果' })])
    expect(await screen.findByText('刚搜到的结果')).toBeInTheDocument()

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
    expect(screen.getByText('刚搜到的结果')).toBeInTheDocument()
  })

  it('keeps existing results when a background silent refresh returns no resources', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '站点限流', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '离开前的结果' })])
    expect(await screen.findByText('离开前的结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    await mocks.keepAliveRefresh()

    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(screen.getByText('离开前的结果')).toBeInTheDocument()
    expect(screen.queryByTestId('resource-empty-state')).not.toBeInTheDocument()

    // 空刷新同样记为一次结算，新鲜期内再次返回不会立即重试站点。
    await mocks.keepAliveRefresh()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    restoreNow()
  })

  it('keeps existing results and clears a stale failure after a failed silent refresh is followed by an empty success', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '静默刷新空态', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刷新前结果' })])
    expect(await screen.findByText('刷新前结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    mocks.apiGet.mockResolvedValueOnce({ message: '静默刷新失败', success: false })
    await expect(mocks.keepAliveRefresh()).rejects.toThrow('静默刷新失败')
    expect(screen.getByText('刷新前结果')).toBeInTheDocument()

    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    await mocks.keepAliveRefresh()

    expect(screen.getByText('刷新前结果')).toBeInTheDocument()
    expect(screen.queryByTestId('resource-empty-state')).not.toBeInTheDocument()
    expect(screen.queryByText('静默刷新失败')).not.toBeInTheDocument()
    restoreNow()
  })

  it('falls back to card view for an invalid persisted view type', async () => {
    localStorage.setItem('MPTorrentsViewType', 'removed-view')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图回退', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '可见卡片结果' })])

    expect(await screen.findByTestId('torrent-card')).toHaveTextContent('可见卡片结果')
  })

  it('restores row view and persists the dynamic card/row toggle in PWA mode', async () => {
    mocks.appMode = true
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图切换', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '切换视图结果' })])

    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('切换视图结果')

    expect(mocks.dynamicButtonOptions.show.value).toBe(true)
    mocks.dynamicButtonOptions.onClick()
    await nextTick()

    expect(screen.getByTestId('torrent-card')).toHaveTextContent('切换视图结果')
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('card')
  })

  it.each(['torrent', 'subtitle'] as const)('原生 App 的 %s 结果固定卡片并让出右下角按钮', async resultType => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    nativeLayout.setActive(true)
    await renderResource({ path: '/resource', query: { keyword: '原生卡片', result_type: resultType } })
    const source = await latestEventSource()
    finishStream(source, [
      resultType === 'subtitle' ? createSubtitle('原生字幕结果') : createTorrent({ title: '原生资源结果' }),
    ])
    expect(await screen.findByTestId(resultType === 'subtitle' ? 'subtitle-card' : 'torrent-card')).toBeInTheDocument()
    expect(screen.queryByTestId(resultType === 'subtitle' ? 'subtitle-row' : 'torrent-row')).not.toBeInTheDocument()
    expect(mocks.dynamicButtonOptions.show.value).toBe(false)
    mocks.dynamicButtonOptions.onClick()
    await nextTick()
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('row')
    expect(screen.getByTestId(resultType === 'subtitle' ? 'subtitle-card' : 'torrent-card')).toBeInTheDocument()
  })

  it('原生协商在结果恢复之后完成时重新分组，退出后恢复网页行视图', async () => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({ path: '/resource', query: { keyword: '延迟接管' } })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '已有结果' })])
    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('已有结果')
    nativeLayout.setActive(true)
    expect(await screen.findByTestId('torrent-card')).toHaveTextContent('已有结果')
    expect(screen.queryByTestId('torrent-row')).not.toBeInTheDocument()
    nativeLayout.setActive(false)
    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('已有结果')
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('row')
  })

  it('clears filters for a new route search', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '首次搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    finishStream(firstSource, [createTorrent({ title: '首次结果' })])
    await fireEvent.click(await screen.findByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '第二次搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '第二次结果' })])

    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', ''))
  })

  it('does not let a late fallback response from an old search replace newer stream results', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '新搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()

    resolveOldRequest({ data: [createTorrent({ title: '旧结果' })], success: true })
    await flushAsyncWork()

    expect(screen.getByText('新结果')).toBeInTheDocument()
    expect(screen.queryByText('旧结果')).not.toBeInTheDocument()
  })

  it('invalidates a pending fallback request when the page unmounts', async () => {
    let resolveRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRequest = resolve
      }),
    )
    const initialQuery = { keyword: '卸载中的降级请求', result_type: 'torrent' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    source.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    resolveRequest({ data: [createTorrent({ title: '卸载后结果' })], success: true })
    await flushAsyncWork()

    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('closes an active stream and ignores its completion when the page unmounts', async () => {
    const initialQuery = { keyword: '卸载中的流', result_type: 'torrent' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    source.message({ items: [], total_items: 0, type: 'done', value: 100 })
    source.fail()
    await flushAsyncWork()

    expect(source.closed).toBe(true)
    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('settles an active refresh stream when a newer route search replaces it', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '初始搜索', result_type: 'torrent' },
    })
    const initialSource = await latestEventSource()
    finishStream(initialSource, [createTorrent({ title: '初始结果' })])
    await screen.findByText('初始结果')

    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    const refreshSource = await latestEventSource(2)

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '替代搜索', result_type: 'torrent' },
    })
    const replacementSource = await latestEventSource(3)
    expect(refreshSource.closed).toBe(true)
    finishStream(replacementSource, [createTorrent({ title: '替代结果' })])

    expect(await screen.findByText('替代结果')).toBeInTheDocument()
    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    await latestEventSource(4)
  })

  it('does not run a background search when another route updates the global query while the page is cached', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '前台搜索', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '前台结果' })])
    await screen.findByText('前台结果')
    expect(EventSourceFake.instances).toHaveLength(1)

    // 模拟 keep-alive 缓存页在后台时，媒体详情路由携带与资源搜索一致的媒体身份参数
    await rendered.router.push({
      path: '/media',
      query: {
        media_source: 'themoviedb',
        media_id: '42',
        title: '媒体标题',
        year: '2025',
        type: '电视剧',
      },
    })
    await flushAsyncWork()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalledWith(
      'search/media/42',
      expect.objectContaining({ params: expect.objectContaining({ media_source: 'themoviedb' }) }),
    )
  })

  it('keeps an in-flight 25% search out of the visible Dashboard window after route deactivation', async () => {
    const restoreGlassState = installClearHighGlassState()
    vi.useFakeTimers()

    try {
      const rendered = await renderResourceRouteLifecycle({ keyword: '离页渐进搜索', result_type: 'torrent' })
      const source = await latestEventSource()
      source.message({
        items: [createTorrent({ title: '离页前预览结果' })],
        total_items: 1,
        type: 'append',
        value: 25,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()

      expect(rendered.router.currentRoute.value.path).toBe('/resource')
      expect(screen.getByText('25%')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).toBeInTheDocument()

      await rendered.router.push('/dashboard')
      await nextTick()

      // KeepAlive 离页只停用页面，后台搜索仍需继续接收 SSE 收尾消息。
      expect(source.closed).toBe(false)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      source.message({
        items: [createTorrent({ title: '离页后最终结果' })],
        total_items: 1,
        type: 'done',
        value: 100,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()
      expect(source.closed).toBe(false)
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(500)
      await Promise.resolve()
      await nextTick()

      expect(source.closed).toBe(true)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/resource')
      expect(await screen.findByText('离页后最终结果')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()
    } finally {
      restoreGlassState()
    }
  })

  it('keeps a completed static result out of the visible Dashboard window after leaving resource', async () => {
    const restoreGlassState = installClearHighGlassState()

    try {
      const rendered = await renderResourceRouteLifecycle({ keyword: '已完成静态结果', result_type: 'torrent' })
      const source = await latestEventSource()
      const result = createTorrent({ title: '已完成静态资源' })
      finishStream(source, [result])

      expect(await screen.findByText('已完成静态资源')).toBeInTheDocument()
      await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/dashboard')

      expect(source.closed).toBe(true)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(screen.queryByText('已完成静态资源')).not.toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await new Promise(resolve => window.setTimeout(resolve, 1600))
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/resource')
      expect(await screen.findByText('已完成静态资源')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()
    } finally {
      restoreGlassState()
    }
  })

  it('keeps the query of other routes when a search finishes after navigating away', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '待完成搜索', result_type: 'torrent' },
    })
    await latestEventSource()
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    // 搜索未完成时跳转到媒体详情页，模拟详情页路由携带媒体身份参数
    await rendered.router.push({
      path: '/media',
      query: {
        media_source: 'themoviedb',
        media_id: '42',
        title: '媒体标题',
        year: '2025',
        type: '电视剧',
      },
    })
    await flushAsyncWork()

    // 完成此刻仍处于打开状态的全部搜索流（含修复前的隐藏搜索流），
    // 确保任何残留搜索都不会清理其他页面的查询参数
    for (const source of EventSourceFake.instances) {
      finishStream(source, [createTorrent({ title: '后台结果' })])
    }
    await flushAsyncWork()

    expect(replaceSpy).not.toHaveBeenCalled()
    expect(rendered.router.currentRoute.value.query).toEqual({
      media_source: 'themoviedb',
      media_id: '42',
      title: '媒体标题',
      year: '2025',
      type: '电视剧',
    })
  })

  it('does not let a late business failure from an old fallback replace the current empty-state message', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧失败搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前空搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [])
    await waitFor(() => expect(screen.getByTestId('resource-empty-state')).toBeInTheDocument())

    resolveOldRequest({ message: '过期业务错误', success: false })
    await flushAsyncWork()

    expect(screen.queryByText(/过期业务错误/)).not.toBeInTheDocument()
  })

  it('does not let a late last-search context replace newer replay parameters', async () => {
    let resolveLastContext!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveLastContext = resolve
      }),
    )
    const rendered = await renderResource()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前搜索', result_type: 'torrent', sites: '2' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '当前结果' })])
    expect(await screen.findByText('当前结果')).toBeInTheDocument()

    resolveLastContext({
      success: true,
      data: {
        params: { keyword: '过期搜索', result_type: 'torrent', sites: '1' },
        results: [createTorrent({ title: '过期结果' })],
      },
    })
    await flushAsyncWork()

    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject({
      keyword: '当前搜索',
      sites: '2',
    })
    expect(screen.queryByText('过期结果')).not.toBeInTheDocument()
  })

  it.each([true, false])('retries an interrupted result batch with can_continue=%s', async canContinue => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({ path: '/resource', query: { keyword: '分块断线续页', result_type: 'torrent' } })
    finishPage(await latestEventSource(), [createTorrent({ title: '首页资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const next = await latestEventSource(2)
    const items = Array.from({ length: 49 }, (_, index) => createTorrent({ title: `续页资源-${index}` }))
    const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 1, can_continue: canContinue }]
    const batch = { replace_batch: true, batch_count: 2, sources, total_items: items.length, value: 100 }
    next.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
    next.fail()
    await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
    expect(screen.getAllByTestId('torrent-row').map(row => row.textContent)).toEqual(['首页资源'])
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const retry = await latestEventSource(3)
    expect(new URL(retry.url).searchParams.get('page')).toBe('1')
    expect(new URL(retry.url).searchParams.has('prev_signature')).toBe(false)
    retry.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
    retry.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
    retry.message({ type: 'done', sources })
    retry.fail()
    await waitFor(() => expect(screen.getAllByTestId('torrent-row')).toHaveLength(50))
    if (canContinue) {
      expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled()
    } else {
      expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument()
    }
  })

  it.each([false, true])(
    'does not append a completed page twice after disconnecting before done (batched=%s)',
    async batched => {
      localStorage.setItem('MPTorrentsViewType', 'row')
      await renderResource({ path: '/resource', query: { keyword: '断线续页', result_type: 'torrent' } })
      finishPage(await latestEventSource(), [createTorrent({ title: '首页资源' })])
      await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
      const next = await latestEventSource(2)
      const items = Array.from({ length: batched ? 49 : 1 }, (_, index) =>
        createTorrent({ title: `续页资源-${index}` }),
      )
      const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 1, can_continue: true }]
      const result = { sources, total_items: items.length, value: 100 }
      if (batched) {
        const batch = { ...result, replace_batch: true, batch_count: 2 }
        next.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
        next.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
      } else {
        next.message({ ...result, type: 'replace', items })
      }
      next.fail()
      await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
      expect(screen.getAllByTestId('torrent-row')).toHaveLength(items.length + 1)
      await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
      const following = await latestEventSource(3)
      expect(new URL(following.url).searchParams.get('page')).toBe('2')
      expect(new URL(following.url).searchParams.has('prev_signature')).toBe(false)
      finishPage(following, [], 2, false)
      await waitFor(() => expect(screen.getAllByTestId('torrent-row')).toHaveLength(items.length + 1))
    },
  )

  it('keeps every first-page resource when AI results arrive during a continuation', async () => {
    let statusChecks = 0
    mocks.apiPost.mockImplementation((_endpoint: string, body: Record<string, unknown>) => {
      if (body.check_only) {
        statusChecks += 1
        return Promise.resolve(
          statusChecks === 1
            ? { data: { status: 'idle' }, success: true }
            : { data: { results: [0], status: 'completed' }, success: true },
        )
      }
      return Promise.resolve({ success: true })
    })
    await renderResource({ path: '/resource', query: { keyword: 'AI 续页', result_type: 'torrent' } }, true)
    finishPage(await latestEventSource(), [
      createTorrent({ title: '推荐资源' }),
      createTorrent({ name: '未推荐媒体', title: '未推荐资源' }),
    ])
    const aiButton = (await screen.findAllByRole('button', { name: /智能推荐/ }))[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    await fireEvent.click(aiButton)
    await waitFor(() => expect(screen.queryByText('未推荐资源')).not.toBeInTheDocument())
    finishPage(next, [createTorrent({ name: '续页媒体', title: '续页资源' })], 1)
    await flushAsyncWork()
    await fireEvent.click(screen.getAllByRole('button', { name: /智能推荐/ })[0])
    expect(await screen.findByText('未推荐资源')).toBeInTheDocument()
    expect(screen.getByText('续页资源')).toBeInTheDocument()
  })

  it('does not ask AI to recommend everything when the filter matches only continuation pages', async () => {
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'idle' } })
    await renderResource({ path: '/resource', query: { keyword: 'AI 筛选', result_type: 'torrent' } }, true)
    finishPage(await latestEventSource(), [createTorrent({ name: '首页媒体', title: '首页 B 站', site: 'Site B' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    finishPage(await latestEventSource(2), [createTorrent({ title: '续页 A 站' })], 1)
    await screen.findByText('续页 A 站')
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    const aiButton = screen.getAllByRole('button', { name: /智能推荐/ })[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())
    await fireEvent.click(aiButton)
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
    expect(
      mocks.apiPost.mock.calls.some(
        ([endpoint, body]) => endpoint === 'search/recommend' && !(body as Record<string, unknown>).check_only,
      ),
    ).toBe(false)
  })

  it('submits only grouped PT indices to AI and restores versions and filters after returning to original results', async () => {
    let statusChecks = 0
    mocks.apiPost.mockImplementation((_endpoint: string, body: Record<string, unknown>) => {
      if (body.check_only) {
        statusChecks += 1
        return Promise.resolve(
          statusChecks === 1
            ? { data: { status: 'idle' }, success: true }
            : { data: { results: [0], status: 'completed' }, success: true },
        )
      }
      return Promise.resolve({ success: true })
    })
    await renderResource(
      {
        path: '/resource',
        query: { keyword: 'AI 搜索', result_type: 'torrent' },
      },
      true,
    )
    const source = await latestEventSource()
    finishStream(source, [
      video('NrMINC5xjMs'),
      createTorrent({ pageUrl: 'https://example.test/group-a', site: 'Site A', title: '同组一' }),
      createTorrent({ pageUrl: 'https://example.test/group-b', site: 'Site A', title: '同组二' }),
      createTorrent({ name: '其他媒体', pageUrl: 'https://example.test/other', site: 'Site B', title: '其他结果' }),
    ])
    await fireEvent.click(await screen.findByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
    await waitFor(() =>
      expect(
        mocks.apiPost.mock.calls.some(
          ([endpoint, body]) =>
            endpoint === 'search/recommend' && (body as Record<string, unknown>).check_only === true,
        ),
      ).toBe(true),
    )
    const aiButton = screen.getAllByRole('button', { name: /智能推荐/ })[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())

    await fireEvent.click(aiButton)
    await waitFor(() => {
      const initialRequest = mocks.apiPost.mock.calls.find(
        ([endpoint, body]) => endpoint === 'search/recommend' && !(body as Record<string, unknown>).check_only,
      )
      expect(initialRequest?.[1]).toEqual({ filtered_indices: [0, 1] })
    })
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', ''))
    expect(screen.queryByText(/镜子修复版/)).not.toBeInTheDocument()
    expect(screen.getByTestId('torrent-card')).toHaveTextContent('同组一')

    await fireEvent.click(screen.getAllByRole('button', { name: /智能推荐/ })[0])
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
    expect(screen.queryByText(/镜子修复版/)).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '重置条件' }))
    expect(screen.getByText(/镜子修复版/)).toBeVisible()
  })
})
