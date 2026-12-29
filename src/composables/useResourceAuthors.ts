import {
  computed,
  onBeforeUnmount,
  onDeactivated,
  provide,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'
import api from '@/api'
import type { ResourceContext } from '@/api/types'
import { useAuthStore, useUserStore } from '@/stores'
import { buildUserPermissionContext, hasFeaturePermission, PERMISSION_FEATURE } from '@/utils/permission'
import { appendAuthorResults, authorRequest, resourceAuthorKey, type ResourceGroup } from '@/utils/resourceGroups'

/** 展开状态归属当前搜索，在滚动回收、筛选或切换卡片样式后仍可继续浏览。 */
interface AuthorControls {
  expanded: boolean
  toggle: () => void
  available: boolean
  disabled: boolean
  pending: boolean
  status?: 'failed' | 'empty'
  load: () => void
}
export const authorControlsKey: InjectionKey<(group: ResourceGroup) => AuthorControls> = Symbol('author-controls')

/** 只允许由用户操作发起查询。重新搜索、权限变化或离开结果页后，过期响应不再合并。 */
export function useResourceAuthors(
  items: Ref<ResourceContext[]>,
  batch: Ref<number>,
  busy: Ref<boolean>,
  onChange: (added: number) => void,
) {
  const user = useUserStore()
  const auth = useAuthStore()
  // 切换账号后，旧页面中的搜索锚点仍归原账号，直至新搜索完整返回。
  const ownerId = ref(user.userID)
  const permitted = computed(
    () =>
      user.userID > 0 &&
      user.userID === ownerId.value &&
      Boolean(auth.token) &&
      hasFeaturePermission(
        buildUserPermissionContext(user.superUser, user.permissions),
        PERMISSION_FEATURE.SEARCH_RESOURCE,
        'search',
      ),
  )
  const expanded = ref(new Set<string>())
  const statuses = ref(new Map<string, 'failed' | 'empty'>())
  const pending = shallowRef<{ key: string; controller: AbortController }>()

  function cancel() {
    pending.value?.controller.abort()
    pending.value = undefined
  }
  function reset() {
    cancel()
    expanded.value.clear()
    statuses.value.clear()
  }
  watch(
    batch,
    () => {
      ownerId.value = user.userID
      reset()
    },
    { flush: 'sync' },
  )
  watch([permitted, () => user.userID, () => auth.token], reset, { flush: 'sync' })
  watch(
    busy,
    value => {
      if (value) cancel()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(reset)
  onDeactivated(cancel)

  async function load(item: ResourceContext) {
    const body = authorRequest(item)
    if (!body || !permitted.value || pending.value || busy.value || !items.value.includes(item)) return
    const key = resourceAuthorKey(item)
    const controller = new AbortController()
    expanded.value.add(key)
    pending.value = { key, controller }
    statuses.value.delete(key)
    try {
      const added = await api.post<unknown>('search/resource/author', body, {
        feedback: 'silent',
        signal: controller.signal,
      })
      if (controller.signal.aborted || !items.value.includes(item)) return
      if (!Array.isArray(added)) throw new Error('Invalid author response')
      const { results, changed } = appendAuthorResults(items.value, item, added)
      if (!changed) statuses.value.set(key, 'empty')
      const count = results.length - items.value.length
      items.value = results
      onChange(count)
    } catch {
      if (!controller.signal.aborted) statuses.value.set(key, 'failed')
    } finally {
      if (pending.value?.controller === controller) pending.value = undefined
    }
  }
  provide(authorControlsKey, ({ key, items: members, playlist }) => {
    const anchor = playlist ? undefined : members.find(item => authorRequest(item))
    return {
      expanded: expanded.value.has(key),
      toggle: () => {
        if (!expanded.value.delete(key)) expanded.value.add(key)
      },
      available: permitted.value && Boolean(anchor),
      disabled: busy.value || Boolean(pending.value),
      pending: pending.value?.key === key,
      status: statuses.value.get(key),
      load: () => {
        if (anchor) void load(anchor)
      },
    }
  })
}
