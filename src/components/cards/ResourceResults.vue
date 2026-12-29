<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, provide, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api from '@/api'
import type { ResourceContext } from '@/api/types'
import { useAuthStore, useUserStore } from '@/stores'
import { groupRequest, type ResourceGroup } from '@/utils/resourceGroups'
import { resourceVersionKey } from '@/utils/resourceDownload'
import { batchNumbers, planEpisodes } from '@/utils/resourceEpisodes'
import ResourceBatchDialog from './ResourceBatchDialog.vue'
import ResourceBindingDialog from './ResourceBindingDialog.vue'
import {
  describeVersion,
  groupActionKey,
  resourceCardKey,
  type GroupAction,
  type ResourceOutcome,
} from './resourceInteraction'

/** 保存本次搜索的完整在线候选。筛选和视图切换只改变插槽内渲染的条目。 */
const props = defineProps<{
  items: ResourceContext[]
  busy: boolean
  groups?: ReadonlyMap<ResourceContext, ResourceGroup>
}>()
const { t } = useI18n()
const user = useUserStore()
const auth = useAuthStore()
const owner = user.userID
const canSubmit = computed(() => user.superUser && user.userID > 0 && user.userID === owner && Boolean(auth.token))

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
const choice = ref<number>()
const target = computed(() => {
  const version = selected.value
  if (!version?.choices.length) return version?.episode
  return version.choices.find(option => option.value === choice.value)?.title
})
const selection = computed(() =>
  choice.value === undefined ? selected.value?.selection : selected.value?.choose(choice.value),
)
watch(
  [selectedKey, () => selected.value?.choices.map(item => item.value).join(',')],
  () => {
    choice.value = undefined
  },
  { flush: 'sync' },
)
// 核对只对当前弹框的这一条候选和疑点有效，取消、重开或提示更新后必须重新勾选。
const matchChecked = ref(false)
watch(
  [selectedKey, choice, () => selected.value?.warning],
  () => {
    matchChecked.value = false
  },
  { flush: 'sync' },
)
const needsCheck = computed(() => Boolean(selected.value?.warning) && !matchChecked.value)
const pending = shallowRef<{ key: string; controller: AbortController }>()
const outcomes = ref(new Map<string, ResourceOutcome>())

const deliveredEpisodes = new Map<string, number>()
const groupDialog = shallowRef<{ action: GroupAction; group: ResourceGroup; title: string }>()
const batchRows = computed(() =>
  groupDialog.value?.action === 'batch' ? planEpisodes(groupDialog.value.group, props.items, deliveredEpisodes) : [],
)
function bindingRequest(group: ResourceGroup) {
  return groupRequest(group, 'subscribe') || groupRequest(group, 'manage')
}
const binding = computed(() =>
  groupDialog.value?.action === 'subscribe' ? bindingRequest(groupDialog.value.group) : undefined,
)

function isActionable(key: string) {
  const version = versions.value.get(key)
  return Boolean(version?.selection || version?.choices.length)
}

// 主体和操作按钮共享同一权限判断，已入库的版本不能再次确认。
function canImport(key: string) {
  return canSubmit.value && outcomes.value.get(key) !== 'success' && isActionable(key)
}

provide(resourceCardKey, key => {
  const version = versions.value.get(key)
  if (!version) return
  return {
    version,
    canSubmit: canImport(key),
    disabled: props.busy || Boolean(pending.value || groupDialog.value),
    pending: pending.value?.key === key,
    outcome: outcomes.value.get(key),
    openConfirmation: () => openConfirmation(key),
  }
})

// 弹窗只使用当前可见分组，重新筛选或补查后需重新核对。
provide(groupActionKey, (group, title) => {
  if (!canSubmit.value) return
  const batch = batchNumbers(group).length > 0 && group.items.some(item => isActionable(resourceVersionKey(item)))
  const source = bindingRequest(group)
  return {
    batch,
    subscribe: source?.anchor.resource.can_subscribe === true,
    manage: Boolean(source),
    disabled: props.busy || Boolean(pending.value || selectedKey.value || groupDialog.value),
    open(action) {
      if (!canSubmit.value || props.busy || pending.value || selectedKey.value || groupDialog.value) return
      if (!(action === 'batch' ? batch : source) || !props.groups || ![...props.groups.values()].includes(group)) return
      groupDialog.value = { action, group, title }
    },
  }
})

function resetInteraction() {
  groupDialog.value = undefined
  selectedKey.value = undefined
  pending.value?.controller.abort()
  pending.value = undefined
}

// 搜索会话由父页面按批次重建；续页和切换视图保留已有回执，移除的版本不能继续提交。
watch(versions, () => {
  if (selectedKey.value && !isActionable(selectedKey.value)) selectedKey.value = undefined
  if (pending.value && !isActionable(pending.value.key)) resetInteraction()
  for (const key of outcomes.value.keys()) {
    if (!isActionable(key)) {
      outcomes.value.delete(key)
      deliveredEpisodes.delete(key)
    }
  }
})
watch(
  () => props.groups,
  () => {
    groupDialog.value = undefined
  },
  { flush: 'sync' },
)
watch(
  () => props.busy,
  busy => {
    if (busy) {
      selectedKey.value = undefined
      groupDialog.value = undefined
    }
  },
  { flush: 'sync' },
)
watch(
  [() => user.userID, () => user.superUser, () => auth.token],
  () => {
    resetInteraction()
    outcomes.value.clear()
    deliveredEpisodes.clear()
  },
  { flush: 'sync' },
)
onBeforeUnmount(resetInteraction)
onDeactivated(resetInteraction)

function openConfirmation(key: string) {
  if (canImport(key) && !props.busy && !groupDialog.value && !pending.value) selectedKey.value = key
}

function submit() {
  if (!selected.value || !selection.value || needsCheck.value || groupDialog.value) return
  const { key } = selected.value
  const number = choice.value
  selectedKey.value = undefined
  void deliver(key, number)
}

function submitEpisode(key: string, number: number) {
  const row = batchRows.value.find(item => item.episode === number)
  const registration = groupDialog.value?.group.items[0].resource.registration_id
  if (!registration || !row || row.inLibrary) return
  if (row.matched.includes(key)) return deliver(key, undefined, registration)
  if (row.manual.includes(key)) return deliver(key, number, registration)
}

// 单个和批量入口使用同一份宿主身份、确认要求和回执，逐条按当前授权重新取值。
async function deliver(key: string, number?: number, registration?: string): Promise<ResourceOutcome | undefined> {
  const version = versions.value.get(key)
  const identity = number === undefined ? version?.selection : version?.choose(number)
  if (!version || !identity || !canImport(key) || props.busy || pending.value) return

  const controller = new AbortController()
  pending.value = { key, controller }
  outcomes.value.delete(key)
  try {
    // api 已解包宿主响应。缺少有效历史编号时不能把 HTTP 成功当作已入库。
    const result = await api.post<{ download_id?: unknown; requires_confirmation?: boolean }>(
      'download/resource',
      version.warning ? { ...identity, confirm_match: true } : identity,
      {
        // 批量请求逐集核验来源注册批次。原单集协议保持不变。
        ...(registration ? { params: { registration_id: registration } } : {}),
        feedback: 'silent',
        signal: controller.signal,
      },
    )
    if (controller.signal.aborted) return
    const delivered =
      !result?.requires_confirmation &&
      typeof result?.download_id === 'string' &&
      /^resource:[0-9a-f]{64}$/.test(result.download_id)
    const outcome = delivered ? 'success' : 'failed'
    if (delivered && identity.media_type === '电视剧') deliveredEpisodes.set(key, identity.episodes[0])
    outcomes.value.set(key, outcome)
    return outcome
  } catch (error) {
    if (controller.signal.aborted) return
    // 不透传可能包含路径或播放地址的 HTTP 错误正文。
    const status = error instanceof Error && 'status' in error ? error.status : undefined
    const outcome = status === 401 || status === 403 ? 'denied' : status === 409 ? 'expired' : 'failed'
    outcomes.value.set(key, outcome)
    return outcome
  } finally {
    if (pending.value?.controller === controller) pending.value = undefined
  }
}
</script>

<template>
  <slot />
  <ResourceBatchDialog
    v-if="groupDialog && batchRows.length"
    :title="groupDialog.title"
    :group="groupDialog.group"
    :rows="batchRows"
    :versions="versions"
    :submit="submitEpisode"
    @close="groupDialog = undefined"
  />
  <ResourceBindingDialog
    v-if="groupDialog && binding"
    :title="groupDialog.title"
    :request="binding"
    @close="groupDialog = undefined"
  />
  <VDialog
    v-if="items.length"
    :model-value="Boolean(selected)"
    max-width="32rem"
    max-height="90dvh"
    scrollable
    :aria-label="t('resource.online.download')"
    @update:model-value="visible => !visible && (selectedKey = undefined)"
  >
    <VCard v-if="selected">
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
            <span class="text-muted-foreground text-no-wrap">TMDb {{ selected.mediaId }}</span>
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
          <VSelect
            v-if="selected.choices.length"
            v-model="choice"
            :items="selected.choices"
            :menu-props="{ activatorProps: { 'aria-label': t('resource.online.episodeTarget') } }"
            :label="t('resource.online.episodeTarget')"
            class="mt-4"
            :mobile-layout="false"
            density="compact"
            hide-details
          />
          <VCheckbox
            v-model="matchChecked"
            :disabled="!selection"
            class="mt-2"
            :mobile-layout="false"
            density="compact"
            hide-details
            :label="
              target
                ? t('resource.online.matchChecked', { episode: target.replace(' ', '\u00a0') })
                : t(selected.choices.length ? 'resource.online.episodeChecked' : 'resource.online.movieChecked')
            "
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
          :disabled="busy || Boolean(pending) || !canSubmit || !selection || needsCheck"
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
