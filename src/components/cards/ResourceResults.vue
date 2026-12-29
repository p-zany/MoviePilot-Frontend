<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, provide, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api from '@/api'
import type { ResourceContext } from '@/api/types'
import { useAuthStore, useUserStore } from '@/stores'
import { describeVersion, resourceCardKey, type ResourceOutcome } from './resourceInteraction'

/** 保存本次搜索的完整在线候选。筛选和视图切换只改变插槽内渲染的条目。 */
const props = defineProps<{ items: ResourceContext[]; busy: boolean }>()
const { t } = useI18n()
const user = useUserStore()
const auth = useAuthStore()
const canSubmit = computed(() => user.superUser && user.userID > 0 && Boolean(auth.token))

const versions = computed(
  () =>
    new Map(
      props.items.map(item => {
        const version = describeVersion(item)
        return [version.key, version] as const
      }),
    ),
)

const selectedKey = ref<string>()
const selected = computed(() => (selectedKey.value ? versions.value.get(selectedKey.value) : undefined))
// 核对只对当前弹框的这一条候选和疑点有效，取消、重开或提示更新后必须重新勾选。
const matchChecked = ref(false)
watch(
  [selectedKey, () => selected.value?.warning],
  () => {
    matchChecked.value = false
  },
  { flush: 'sync' },
)
const needsCheck = computed(() => Boolean(selected.value?.warning) && !matchChecked.value)
const pending = shallowRef<{ key: string; controller: AbortController }>()
const outcomes = ref(new Map<string, ResourceOutcome>())

// 主体和操作按钮共享同一权限判断，已入库的版本不能再次确认。
function canImport(key: string) {
  return canSubmit.value && outcomes.value.get(key) !== 'success' && Boolean(versions.value.get(key)?.selection)
}

provide(resourceCardKey, key => {
  const version = versions.value.get(key)
  if (!version) return
  return {
    version,
    canSubmit: canImport(key),
    disabled: props.busy || Boolean(pending.value),
    pending: pending.value?.key === key,
    outcome: outcomes.value.get(key),
    openConfirmation: () => openConfirmation(key),
  }
})

function resetInteraction() {
  selectedKey.value = undefined
  pending.value?.controller.abort()
  pending.value = undefined
}

// 搜索会话由父页面按批次重建；续页和切换视图保留已有回执，移除的版本不能继续提交。
watch(versions, items => {
  if (selectedKey.value && !items.get(selectedKey.value)?.selection) selectedKey.value = undefined
  if (pending.value && !items.get(pending.value.key)?.selection) resetInteraction()
  for (const key of outcomes.value.keys()) {
    if (!items.get(key)?.selection) outcomes.value.delete(key)
  }
})
watch(
  () => props.busy,
  busy => {
    if (busy) selectedKey.value = undefined
  },
)
watch(
  [() => user.userID, () => user.superUser, () => auth.token],
  () => {
    resetInteraction()
    outcomes.value.clear()
  },
  { flush: 'sync' },
)
onBeforeUnmount(resetInteraction)
onDeactivated(resetInteraction)

function openConfirmation(key: string) {
  if (canImport(key) && !props.busy && !pending.value) selectedKey.value = key
}

async function submit() {
  const version = selected.value
  if (!version?.selection || !canImport(version.key) || props.busy || pending.value || needsCheck.value) return
  selectedKey.value = undefined
  const { key, selection } = version

  const controller = new AbortController()
  pending.value = { key, controller }
  outcomes.value.delete(key)
  try {
    // api 已解包宿主响应。缺少有效历史编号时不能把 HTTP 成功当作已入库。
    const result = await api.post<{ download_id?: unknown; requires_confirmation?: boolean }>(
      'download/resource',
      version.warning ? { ...selection, confirm_match: true } : selection,
      {
        feedback: 'silent',
        signal: controller.signal,
      },
    )
    if (controller.signal.aborted) return
    const delivered =
      !result?.requires_confirmation &&
      typeof result?.download_id === 'string' &&
      /^resource:[0-9a-f]{64}$/.test(result.download_id)
    outcomes.value.set(key, delivered ? 'success' : 'failed')
  } catch (error) {
    if (controller.signal.aborted) return
    // 不透传可能包含路径或播放地址的 HTTP 错误正文。
    const denied = error instanceof Error && 'status' in error && error.status === 403
    outcomes.value.set(key, denied ? 'denied' : 'failed')
  } finally {
    if (pending.value?.controller === controller) pending.value = undefined
  }
}
</script>

<template>
  <slot />
  <VDialog
    v-if="items.length"
    :model-value="Boolean(selected)"
    max-width="32rem"
    max-height="90dvh"
    scrollable
    :aria-label="t('resource.online.download')"
    @update:model-value="visible => !visible && (selectedKey = undefined)"
  >
    <VCard v-if="selected?.selection">
      <VCardItem class="py-2">
        <VCardTitle>{{ t('resource.online.download') }}</VCardTitle>
        <template #append>
          <DialogCloseBtn inner-class="position-relative" @click="selectedKey = undefined" />
        </template>
      </VCardItem>
      <VDivider />
      <VCardText class="version-confirm">
        <div class="text-mp-title font-weight-medium">{{ selected.title }}</div>
        <div class="text-muted-foreground mt-1">
          {{ [selected.source, selected.channel, selected.duration].filter(Boolean).join(' · ') }}
        </div>
        <div class="num text-muted-foreground">{{ t('resource.online.resourceId', { id: selected.id }) }}</div>
        <div class="mt-4 font-weight-medium">
          <div v-if="selected.mediaTitle">{{ selected.mediaTitle }}</div>
          <div class="d-flex flex-wrap align-center gap-2 num">
            <span v-if="selected.episode" class="text-no-wrap">
              {{ selected.warning ? t('resource.online.target', { episode: selected.episode }) : selected.episode }}
            </span>
            <span class="text-muted-foreground text-no-wrap">TMDb {{ selected.selection.media_id }}</span>
          </div>
        </div>
        <template v-if="selected.warning">
          <VAlert class="mt-3" type="warning" variant="tonal" density="compact">
            <strong>{{ t('resource.online.checkMatch') }}</strong> {{ selected.warning }}
          </VAlert>
          <a
            v-if="selected.pageUrl"
            :href="selected.pageUrl"
            class="d-inline-flex align-center gap-1 mt-3"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('resource.online.viewOriginal') }}
            <VIcon icon="mdi-open-in-new" size="var(--mp-icon-sm)" />
          </a>
          <VCheckbox
            v-model="matchChecked"
            class="mt-2"
            :mobile-layout="false"
            density="compact"
            hide-details
            :label="t('resource.online.matchChecked', { episode: selected.episode.replace(' ', '\u00a0') })"
          />
        </template>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions">
        <VSpacer />
        <VBtn variant="text" @click="selectedKey = undefined">{{ t('common.cancel') }}</VBtn>
        <VBtn
          color="primary"
          variant="flat"
          :disabled="busy || Boolean(pending) || !canSubmit || needsCheck"
          @click="submit"
        >
          {{ t('resource.online.confirm') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.version-confirm {
  overflow-wrap: anywhere;
}
</style>
