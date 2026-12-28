<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api from '@/api'
import type { ResourceContext } from '@/api/types'
import { useAuthStore, useUserStore } from '@/stores'
import { resourceDownloadSelection, resourceDuration, resourceVersionKey } from '@/utils/resourceDownload'

/** 只接收已从站点结果分流的候选，搜索完成后才能使用宿主保存的最新快照。 */
const props = defineProps<{ items: ResourceContext[]; viewType: 'row' | 'card'; busy: boolean }>()
const { t } = useI18n()
const user = useUserStore()
const auth = useAuthStore()
const canSubmit = computed(() => user.superUser && user.userID > 0 && Boolean(auth.token))

/** 只呈现明确支持的公开属性，扩展字段不作为链接或下载参数。 */
const versions = computed(() =>
  props.items.map(context => {
    const { resource, media_info } = context
    const channel = resource.attributes?.channel
    return {
      key: resourceVersionKey(context),
      source: resource.source_id === 'youtube' ? 'YouTube' : resource.source_id,
      channel: typeof channel === 'string' ? channel : '',
      verified: resource.attributes?.verified === true,
      duration: resourceDuration(resource.duration_seconds),
      movie: media_info?.title_year || media_info?.title,
      title: resource.title,
      id: resource.resource_id,
      selection: resourceDownloadSelection(context),
    }
  }),
)

const selectedKey = ref<string>()
const selected = computed(() => versions.value.find(item => item.key === selectedKey.value))
const pending = shallowRef<{ key: string; controller: AbortController }>()
const outcomes = ref(new Map<string, 'success' | 'failed' | 'denied'>())

function resetInteraction() {
  selectedKey.value = undefined
  pending.value?.controller.abort()
  pending.value = undefined
}

// 搜索会话由父页面按批次重建；续页和切换视图保留已有回执，移除的版本不能继续提交。
watch(versions, items => {
  const current = new Set(items.filter(item => item.selection).map(item => item.key))
  if (selectedKey.value && !current.has(selectedKey.value)) selectedKey.value = undefined
  if (pending.value && !current.has(pending.value.key)) resetInteraction()
  for (const key of outcomes.value.keys()) {
    if (!current.has(key)) outcomes.value.delete(key)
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
  if (canSubmit.value && !props.busy && !pending.value) selectedKey.value = key
}

async function submit() {
  const version = selected.value
  selectedKey.value = undefined
  if (!version?.selection || !canSubmit.value || props.busy || pending.value) return
  const { key, selection } = version
  if (outcomes.value.get(key) === 'success') return

  const controller = new AbortController()
  pending.value = { key, controller }
  outcomes.value.delete(key)
  try {
    // api 已解包宿主响应。缺少有效历史编号时不能把 HTTP 成功当作电影已入库。
    const result = await api.post<{ download_id?: unknown; requires_confirmation?: boolean }>(
      'download/resource',
      selection,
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
  <VCard tag="section" class="resource-results" :aria-label="t('resource.online.title')">
    <h2 class="resource-results__heading">
      <VIcon icon="mdi-movie-open-outline" size="var(--mp-icon-md)" />
      {{ t('resource.online.title') }}
      <span class="num text-muted-foreground text-mp-subbody">{{ versions.length }}</span>
    </h2>
    <VDivider />
    <div class="versions" :class="`versions--${viewType}`">
      <article v-for="version in versions" :key="version.key" class="version">
        <div class="version__details">
          <div class="version__meta">
            <span class="version__source">
              <VIcon v-if="version.source === 'YouTube'" icon="mdi-youtube" size="var(--mp-icon-md)" />
              {{ version.source }}
            </span>
            <span v-if="version.channel">
              {{ version.channel }}
              <VIcon
                v-if="version.verified"
                icon="mdi-check-decagram-outline"
                size="var(--mp-icon-sm)"
                role="img"
                :aria-label="t('resource.online.verified')"
                :title="t('resource.online.verified')"
              />
            </span>
            <span v-if="version.duration" class="version__duration num">
              <VIcon icon="mdi-clock-outline" size="var(--mp-icon-xs)" />
              {{ version.duration }}
            </span>
          </div>
          <h3 class="version__title">{{ version.title }}</h3>
          <span class="text-mp-caption text-muted-foreground num">{{
            t('resource.online.version', { id: version.id })
          }}</span>
        </div>
        <div class="version__action" aria-live="polite">
          <span v-if="!version.selection">{{ t('resource.online.unavailable') }}</span>
          <span v-else-if="!canSubmit">{{ t('resource.online.adminOnly') }}</span>
          <span v-else-if="outcomes.get(version.key) === 'success'" class="version__complete">
            <VIcon icon="mdi-check-circle-outline" size="var(--mp-icon-sm)" />
            {{ t('resource.online.success') }}
          </span>
          <VBtn
            v-else
            color="primary"
            variant="tonal"
            aria-haspopup="dialog"
            :disabled="busy || Boolean(pending)"
            :loading="pending?.key === version.key"
            :prepend-icon="outcomes.get(version.key) === 'failed' ? 'mdi-refresh' : 'mdi-download'"
            @click="openConfirmation(version.key)"
          >
            {{ outcomes.get(version.key) === 'failed' ? t('common.retry') : t('resource.online.download') }}
            <template #loader>
              <VProgressCircular indeterminate width="2" size="small" :aria-label="t('resource.online.pending')" />
            </template>
          </VBtn>
        </div>
        <span
          v-if="outcomes.get(version.key) === 'failed' || outcomes.get(version.key) === 'denied'"
          class="version__error"
          role="alert"
        >
          {{ outcomes.get(version.key) === 'denied' ? t('resource.online.denied') : t('resource.online.failed') }}
        </span>
      </article>
    </div>
    <VDialog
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
          <div class="num text-muted-foreground">{{ t('resource.online.version', { id: selected.id }) }}</div>
          <div class="mt-4 font-weight-medium num">
            <span v-if="selected.movie">{{ selected.movie }} · </span>TMDb {{ selected.selection.media_id }}
          </div>
          <div class="text-muted-foreground mt-1">{{ t('resource.online.hint') }}</div>
        </VCardText>
        <VDivider />
        <VCardActions class="app-dialog-actions">
          <VSpacer />
          <VBtn variant="text" @click="selectedKey = undefined">{{ t('common.cancel') }}</VBtn>
          <VBtn color="primary" variant="flat" :disabled="busy || Boolean(pending) || !canSubmit" @click="submit">
            {{ t('resource.online.confirm') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </VCard>
</template>

<style scoped>
.resource-results {
  container-type: inline-size;
}

.resource-results__heading {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  padding: 0.75rem 1rem;
  font-size: var(--mp-text-body);
  font-weight: 600;
}

.versions--card {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  gap: 0.75rem;
  padding: 0.75rem;
}

.version {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  overflow-wrap: anywhere;
}

.versions--card .version {
  border: 1px solid var(--mp-border);
  border-radius: 0.75rem;
}

.versions--row .version + .version {
  border-block-start: 1px solid var(--mp-border);
}

.version__title {
  margin-block: 0.375rem 0.125rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: var(--mp-leading-normal);
  text-wrap: pretty;
}

.version__meta,
.version__action,
.version__source,
.version__duration,
.version__complete {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.version__meta,
.version__action {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.version__meta {
  flex-wrap: wrap;
  column-gap: 0.75rem;
}

.version__source {
  color: var(--mp-fg);
  font-weight: 500;
}

.version__action {
  align-self: end;
  justify-content: flex-end;
}

.version__complete {
  color: var(--mp-success-fg);
}

.version__error {
  grid-column: 1 / -1;
  color: var(--mp-destructive-fg);
  font-size: var(--mp-text-subbody);
}

.version-confirm {
  overflow-wrap: anywhere;
}

@container (min-width: 36rem) {
  .versions--row .version {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }

  .versions--row .version__action {
    align-self: center;
  }
}
</style>
