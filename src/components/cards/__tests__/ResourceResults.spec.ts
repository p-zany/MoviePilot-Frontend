import userEvent from '@testing-library/user-event'
import type { MediaInfo, ResourceContext } from '@/api/types'
import OnlineResourceCard from '@/components/cards/OnlineResourceCard.vue'
import ResourceResults from '@/components/cards/ResourceResults.vue'
import { useUserStore } from '@/stores'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { HttpResponse, http } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, type PropType } from 'vue'

const endpoint = 'http://localhost/api/v1/download/resource'
const delivered = { download_id: 'resource:' + 'a'.repeat(64), requires_confirmation: false }

function version(id: string, downloadable = true): ResourceContext {
  return {
    torrent_info: null,
    resource: {
      type_id: 'youtube.video',
      source_id: 'youtube',
      source_name: 'YouTube',
      resource_id: id,
      page_url: 'https://video.example/watch?v=' + id,
      thumbnail_url: 'https://img.example/thumb/' + id + '.jpg',
      media_type: '电影',
      media_source: 'themoviedb',
      media_id: '1396',
      title: '镜子 (1975)',
      duration_seconds: 6367,
      can_download: downloadable,
      registration_id: 'batch',
      byline: 'Mosfilm',
      byline_verified: true,
    },
  }
}

const items = [version('Mbj0ZTqVgOg'), version('NrMINC5xjMs')]

// 筛选和虚拟窗口只改变子卡片的挂载，交互仍属于完整搜索批次。
const MixedResults = defineComponent({
  components: { ResourceResults, OnlineResourceCard },
  props: {
    items: { type: Array as PropType<ResourceContext[]>, required: true },
    busy: Boolean,
    viewType: String,
    hidden: Boolean,
  },
  template: `
    <ResourceResults :items="items" :busy="busy">
      <div v-if="!hidden" :key="viewType">
        <OnlineResourceCard v-for="item in items" :key="item.resource.resource_id" :item="item" :view-type="viewType" />
      </div>
    </ResourceResults>
  `,
})

async function renderResults(superUser = true) {
  return renderWithProviders(MixedResults, {
    props: { items, busy: false, viewType: 'card' },
    initialState: { user: { userID: 810, superUser }, auth: { token: 'test-session' } },
  })
}

async function choose(index = 1) {
  const article = screen.getAllByRole('article')[index]
  await fireEvent.click(within(article).getByRole('button', { name: /^(入库|重试)$/ }))
  return within(await screen.findByRole('dialog'))
}

async function confirm() {
  const dialog = await choose()
  await fireEvent.click(dialog.getByRole('button', { name: '确认入库' }))
}

describe('在线视频版本选择', () => {
  it('只读公开署名与认证标记，忽略来源私有数据', async () => {
    const sample = version('clip')
    Object.assign(sample.resource, {
      byline: undefined,
      byline_verified: false,
      attributes: { channel: '私有署名', verified: true },
    })
    const { rerender } = await renderResults()
    await rerender({ items: [sample] })
    const card = within(screen.getByRole('article'))
    expect(card.queryByText('私有署名')).toBeNull()
    expect(card.queryByTitle('已认证')).toBeNull()
    const dialog = await choose(0)
    expect(dialog.queryByText(/私有署名/)).toBeNull()
  })

  it.each(['card', 'row'])('%s 由来源声明原视频和缩略图，打开链接与键盘取消均不提交', async viewType => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, () => {
        submitted()
        return apiJson(delivered)
      }),
    )
    const example = version('clip-1')
    example.media_info = { title: '镜子' } as MediaInfo
    Object.assign(example.resource, { source_id: 'cinema', source_name: '原版影院', resolution: '1080p' })
    const { rerender } = await renderResults()
    await rerender({ viewType, items: [example] })
    const article = screen.getByRole('article')
    const card = within(article)
    for (const text of ['原版影院', '镜子', '镜子 (1975)', '1080p']) expect(card.getByText(text)).toBeVisible()
    const link = card.getByRole('link', { name: '查看原视频' })
    expect(link).toHaveAttribute('href', example.resource.page_url)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link.closest('button')).toBeNull()
    const bubbled = vi.fn()
    article.addEventListener('click', bubbled)
    await fireEvent.click(link)
    expect(bubbled).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    const image = card.getByAltText('')
    expect(image).toHaveAttribute('src', example.resource.thumbnail_url)
    expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
    await fireEvent.error(image)
    expect(card.queryByAltText('')).toBeNull()
    const body = card.getByRole('button', { name: /入库.*镜子/ })
    expect(body.querySelector('button')).toBeNull()
    body.focus()
    await userEvent.setup().keyboard(viewType === 'card' ? '{Enter}' : ' ')
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('资源 ID clip-1')).toBeVisible()
    expect(dialog.getByText(/1080p/)).toBeVisible()
    await fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull())
    expect(submitted).not.toHaveBeenCalled()
  })

  it('缺失或不可信的地址不出现在资源中，仍可点击主体入库', async () => {
    const legacy = version('first')
    delete legacy.resource.source_name
    delete legacy.resource.page_url
    delete legacy.resource.thumbnail_url
    const invalid = version('second')
    invalid.resource.page_url = 'javascript:alert(1)'
    invalid.resource.thumbnail_url = 'https://user@img.example/1'
    const { rerender } = await renderResults()
    await rerender({ items: [legacy, invalid] })
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByAltText('')).toBeNull()
    expect(screen.getByText('youtube')).toBeVisible()
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    await fireEvent.click(screen.getAllByText('镜子 (1975)')[1])
    expect(submitted).not.toHaveBeenCalled()
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('资源 ID second')).toBeVisible()
    const confirmButton = dialog.getByRole('button', { name: '确认入库' })
    await userEvent.setup().dblClick(confirmButton)
    expect(await screen.findByText('已入库')).toBeVisible()
    expect(submitted).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resource_id: 'second' }))
    await fireEvent.click(screen.getAllByText('镜子 (1975)')[1])
    expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull()
  })

  it('在卡片和确认框标明特别篇，仅提交所选单集身份', async () => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    const episode = version('episode0001')
    Object.assign(episode.resource, { type_id: 'demo.episode', media_type: '电视剧', season: 0, episodes: [3] })
    const { rerender } = await renderResults()
    await rerender({ items: [episode] })
    expect(screen.getByText('S00 E03')).toBeVisible()
    const dialog = await choose(0)
    expect(dialog.getByText(/S00 E03/)).toBeVisible()
    await fireEvent.click(dialog.getByRole('button', { name: '确认入库' }))
    await waitFor(() =>
      expect(submitted).toHaveBeenCalledWith({
        type_id: 'demo.episode',
        source_id: 'youtube',
        resource_id: 'episode0001',
        media_type: '电视剧',
        media_id: '1396',
        media_source: 'themoviedb',
        season: 0,
        episodes: [3],
      }),
    )
    expect(await screen.findByText('已入库')).toBeVisible()
  })

  it.each(['card', 'row'])('%s 将待核对的目标和实际疑点并列，核对只用于当前确认', async viewType => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    const item = version('clip')
    const warning = '标题写有 02，未注明季号'
    Object.assign(item.resource, { media_type: '电视剧', season: 0, episodes: [2], match_warning: warning })
    const { rerender } = await renderResults()
    await rerender({ items: [item], viewType })
    const article = screen.getByRole('article')
    expect(article).toHaveTextContent('目标 S00 E02')
    expect(article).toHaveTextContent('待核对')
    expect(article).toHaveTextContent(warning)
    await fireEvent.click(within(article).getByRole('button', { name: /待核对/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/标题写有 02/)).toBeVisible()
    expect(dialog.getByRole('link', { name: '查看原视频' })).toHaveAttribute('target', '_blank')
    const confirmButton = dialog.getByRole('button', { name: '确认入库' })
    expect(confirmButton).toBeDisabled()
    await fireEvent.click(confirmButton)
    expect(submitted).not.toHaveBeenCalled()
    await fireEvent.click(dialog.getByRole('checkbox', { name: /我已核对.*S00\sE02/ }))
    expect(confirmButton).toBeEnabled()
    await fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull())
    const reopened = await choose(0)
    const checkbox = reopened.getByRole('checkbox')
    expect(checkbox).not.toBeChecked()
    await fireEvent.click(checkbox)
    await rerender({ items: [{ resource: { ...item.resource, match_warning: '仅有频道相符' } }] })
    expect(checkbox).not.toBeChecked()
    expect(submitted).not.toHaveBeenCalled()
    await fireEvent.click(checkbox)
    await fireEvent.click(reopened.getByRole('button', { name: '确认入库' }))
    expect(await screen.findByText('已入库')).toBeVisible()
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      type_id: 'youtube.video',
      source_id: 'youtube',
      resource_id: 'clip',
      media_type: '电视剧',
      media_source: 'themoviedb',
      media_id: '1396',
      season: 0,
      episodes: [2],
      confirm_match: true,
    })
  })

  it('电影有疑点时勾选核对后只追加确认标记，明确冲突的同名版本仅供查看', async () => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    const movie = version('cut')
    Object.assign(movie.resource, { match_level: 'possible', match_warning: '年份不同' })
    const { rerender } = await renderResults()
    await rerender({ items: [movie, { resource: { ...movie.resource, resource_id: 'clip', view_only: true } }] })
    expect(screen.getAllByText('可能匹配')).toHaveLength(2)
    const rejected = within(screen.getAllByRole('article')[1])
    expect(rejected.getByText('仅供查看')).toBeVisible()
    expect(rejected.queryByRole('button')).toBeNull()
    const dialog = await choose(0)
    const submit = dialog.getByRole('button', { name: '确认入库' })
    expect(submit).toBeDisabled()
    await fireEvent.click(dialog.getByRole('checkbox', { name: /核对.*电影/ }))
    await fireEvent.click(submit)
    expect(await screen.findByText('已入库')).toBeVisible()
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      type_id: 'youtube.video',
      source_id: 'youtube',
      resource_id: 'cut',
      media_source: 'themoviedb',
      media_type: '电影',
      media_id: '1396',
      confirm_match: true,
    })
  })

  it('未知集号需在确认框选择真实集号，再核对指定目标；改选重置核对', async () => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    const episode = version('unknown')
    Object.assign(episode.resource, {
      media_type: '电视剧',
      season: 0,
      episodes: [],
      episode_choices: [2, 4],
      match_warning: '未提供集号',
    })
    const { rerender } = await renderResults()
    await rerender({ items: [episode] })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '选集入库' }))
    const dialog = within(await screen.findByRole('dialog'))
    const check = dialog.getByRole('checkbox')
    const submit = dialog.getByRole('button', { name: '确认入库' })
    expect(check).toBeDisabled()
    expect(submit).toBeDisabled()
    for (const label of ['S00 E02', 'S00 E04']) {
      await user.click(dialog.getByRole('combobox', { name: /目标集号/ }))
      const option = await screen.findByRole('option', { name: label })
      expect(screen.queryByRole('option', { name: 'S00 E03' })).toBeNull()
      await user.click(option)
      expect(check).not.toBeChecked()
      expect(submit).toBeDisabled()
      await user.click(check)
      expect(submit).toBeEnabled()
    }
    expect(submitted).not.toHaveBeenCalled()
    await user.click(submit)
    expect(await screen.findByText('已入库')).toBeVisible()
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      type_id: 'youtube.video',
      source_id: 'youtube',
      resource_id: 'unknown',
      media_source: 'themoviedb',
      media_type: '电视剧',
      media_id: '1396',
      season: 0,
      episodes: [4],
      confirm_match: true,
    })
    expect(episode.resource.episodes).toEqual([])
  })

  it('不能从查询目标补齐未知集号，保留只读提示与独立链接', async () => {
    const item = version('unknown', false)
    Object.assign(item.resource, { media_type: '电视剧', match_warning: '标题未注明季集' })
    const { rerender } = await renderResults()
    await rerender({ items: [item] })
    const card = within(screen.getByRole('article'))
    expect(card.getByText('仅供查看')).toBeVisible()
    expect(card.getByRole('link')).toHaveAttribute('href', item.resource.page_url)
    expect(card.queryByRole('button')).toBeNull()
    await fireEvent.click(card.getByText(/标题未注明季集/))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('同名版本分开确认，仅提交所选版本六个字段，切换列表或重排不串状态', async () => {
    const submitted = vi.fn()
    server.use(
      http.post(endpoint, async ({ request }) => {
        submitted(await request.json())
        return apiJson(delivered)
      }),
    )
    const { rerender } = await renderResults()
    const articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(2)
    const second = within(articles[1])
    for (const text of ['在线', 'YouTube', 'Mosfilm', '1:46:07', '镜子 (1975)']) {
      expect(second.getByText(text)).toBeVisible()
    }
    expect(second.queryByText(/NrMINC5xjMs/)).toBeNull()
    expect(second.getByTitle('已认证')).toBeInTheDocument()
    const dialog = await choose()
    expect(dialog.getByText('资源 ID NrMINC5xjMs')).toBeVisible()
    expect(dialog.getByText(/TMDb 1396/)).toBeVisible()
    expect(dialog.queryByText(/下载器|STRM|MoviePilot/)).not.toBeInTheDocument()
    await fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    expect(submitted).not.toHaveBeenCalled()
    await confirm()
    expect(await second.findByText('已入库')).toBeVisible()
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      type_id: 'youtube.video',
      source_id: 'youtube',
      resource_id: 'NrMINC5xjMs',
      media_source: 'themoviedb',
      media_type: '电影',
      media_id: '1396',
    })
    await rerender({ hidden: true })
    expect(screen.queryByRole('article')).toBeNull()
    await rerender({ hidden: false, items: [...items].reverse(), viewType: 'row' })
    const [selected, other] = screen.getAllByRole('article')
    expect(within(selected).getByText('已入库')).toBeVisible()
    expect(within(other).getByRole('button', { name: '入库' })).toBeEnabled()
  })

  it('普通用户和未配置来源都不能提交，搜索进行中和账号变更会关闭确认', async () => {
    const { rerender } = await renderResults(false)
    expect(screen.getAllByText('仅管理员可入库')).toHaveLength(2)
    expect(screen.queryByRole('button')).toBeNull()
    await fireEvent.click(screen.getAllByText('镜子 (1975)')[0])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(2)
    useUserStore().superUser = true
    await rerender({ items: [version('Mbj0ZTqVgOg', false), items[1]] })
    expect(screen.getByText('此来源暂不支持入库')).toBeVisible()
    await fireEvent.click(screen.getAllByText('镜子 (1975)')[0])
    expect(screen.queryByRole('dialog')).toBeNull()
    await choose()
    await rerender({ busy: true })
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull())
    expect(screen.getByRole('button', { name: '入库' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /入库.*镜子/ })).toBeDisabled()
    expect(screen.getAllByRole('link')).toHaveLength(2)
    await rerender({ busy: false })
    await choose()
    useUserStore().userID = 811
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull())
  })

  it('提交期间锁定选择，旧搜索回执不能写到后来重新出现的同一版本', async () => {
    const submitted = vi.fn()
    let resume!: () => void
    const pause = new Promise<void>(resolve => {
      resume = resolve
    })
    server.use(
      http.post(endpoint, async () => {
        submitted()
        await pause
        return apiJson(delivered)
      }),
    )
    const { rerender } = await renderResults()
    await confirm()
    await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
    const buttons = screen.getAllByRole('button', { name: '入库' })
    expect(buttons[0]).toBeDisabled()
    for (const body of screen.getAllByRole('button', { name: /入库.*镜子/ })) expect(body).toBeDisabled()
    await fireEvent.click(buttons[0])
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认入库' })).toBeNull())
    await rerender({ items: [items[0]] })
    await rerender({ items })
    resume()
    await flushPromises()
    expect(screen.queryByText('已入库')).toBeNull()
    expect(screen.getAllByRole('button', { name: '入库' })[1]).toBeEnabled()
  })

  it('筛选隐藏卡片期间收到回执，恢复可见后仍显示正确版本且不会重复提交', async () => {
    let resume!: () => void
    const pause = new Promise<void>(resolve => {
      resume = resolve
    })
    server.use(
      http.post(endpoint, async () => {
        await pause
        return apiJson(delivered)
      }),
    )
    const { rerender } = await renderResults()
    await confirm()
    await rerender({ hidden: true })
    resume()
    await flushPromises()
    await rerender({ hidden: false })
    const second = within(screen.getAllByRole('article')[1])
    expect(await second.findByText('已入库')).toBeVisible()
    expect(second.queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: '入库' })).toBeEnabled()
  })

  it('失败、缺少回执和权限拒绝均不能报告成功，也不透传错误内容；允许明确重试', async () => {
    const replies = [
      apiFailureJson('原始错误正文'),
      apiJson(null),
      apiJson({ download_id: 'wrong-id' }),
      apiJson({ ...delivered, requires_confirmation: true }),
      HttpResponse.json({ detail: '原始错误正文' }, { status: 403 }),
      apiJson(delivered),
    ]
    server.use(http.post(endpoint, () => replies.shift()))
    await renderResults()
    for (const error of [/未能确认入库/, /未能确认入库/, /未能确认入库/, /未能确认入库/, /无权入库/]) {
      await confirm()
      expect(await screen.findByRole('alert')).toHaveTextContent(error)
      expect(screen.queryByText(/原始错误正文|已入库/)).toBeNull()
    }
    await confirm()
    expect(await screen.findByText('已入库')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
