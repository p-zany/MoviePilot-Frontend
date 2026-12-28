import SearchSiteDialog from '@/components/dialog/SearchSiteDialog.vue'
import { fireEvent, screen } from '@testing-library/vue'
import { createSubscribeSite } from '@tests/support/factories/subscribe'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it } from 'vitest'

function renderDialog(allowAllSources: boolean, selectionOnly = false) {
  return renderWithProviders(SearchSiteDialog, {
    props: {
      sites: [createSubscribeSite({ id: 7, name: '站点甲' }), createSubscribeSite({ id: 9, name: '站点乙' })],
      selected: [],
      allowAllSources,
      selectionOnly,
    },
    global: { stubs: { VDialogCloseBtn: true, VDialog: { template: '<div><slot /></div>' } } },
  })
}

describe('SearchSiteDialog', () => {
  it('keeps the all-source action independent of explicit PT selections', async () => {
    const { emitted } = await renderDialog(true)
    const search = screen.getByRole('button', { name: '搜索' })
    const all = screen.getByRole('button', { name: '全部来源' })
    expect(search).toBeDisabled()
    await fireEvent.click(all)
    await fireEvent.click(screen.getByRole('button', { name: '选择全部' }))
    await fireEvent.click(all)
    await fireEvent.click(search)
    expect(emitted().search).toEqual([[[]], [[]], [[7, 9]]])
  })

  it.each([
    [false, false],
    [true, true],
  ])('keeps site-only dialogs restricted (all=%s, selection=%s)', async (all, selection) => {
    await renderDialog(all, selection)
    expect(screen.queryByRole('button', { name: '全部来源' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: selection ? '确认' : '搜索' })).toBeDisabled()
  })
})
