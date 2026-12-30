<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import api from '@/api'
import type { SubscriptionResourceScope, SubscriptionResourceSource } from '@/api/types'
import { BT_SOURCE } from '@/utils/subscriptionSources'

/** 顺序直接写入订阅。指定范围来自宿主快照，只能在对应的分组操作中解除。 */
const props = defineProps<{
  mediaType: '电影' | '电视剧'
  scope?: SubscriptionResourceScope | null
  disabled?: boolean
}>()
const emit = defineEmits<{ ready: [value: boolean] }>()
const order = defineModel<string[]>({ required: true })
const { t } = useI18n()
const options = ref<SubscriptionResourceSource[]>([])
const status = ref<'loading' | 'error' | 'ready'>('loading')
const retry = ref(0)

watch(
  [() => props.mediaType, retry],
  async ([type], _, onCleanup) => {
    const abort = new AbortController()
    onCleanup(() => abort.abort())
    emit('ready', false)
    options.value = []
    status.value = 'loading'
    try {
      const sources = await api.get<SubscriptionResourceSource[]>('subscribe/resource/sources', {
        params: { media_type: type },
        signal: abort.signal,
        feedback: 'silent',
      })
      if (abort.signal.aborted) return
      if (!Array.isArray(sources) || !sources.some(item => item.id === BT_SOURCE))
        throw new Error('Invalid subscription sources')
      options.value = sources
      status.value = 'ready'
      emit('ready', true)
    } catch {
      if (!abort.signal.aborted) status.value = 'error'
    }
  },
  { immediate: true },
)

// 失效来源保留在原位置，避免更新其它字段时将其静默移除或替换成新安装的来源。
const rows = computed(() => {
  const available = new Map(options.value.map(item => [item.id, item]))
  const keys = new Set([...order.value, ...available.keys()])
  return Array.from(keys, id => {
    const option = available.get(id)
    const locked = id === props.scope?.source_key
    const enabled = locked ? option?.can_bind : option?.can_search
    const title = id === BT_SOURCE ? t('resource.sources.sites') : option?.name || id
    const duplicate = options.value.some(other => other.id !== id && other.name === title)
    const note = locked
      ? props.scope?.title
      : !enabled
        ? t(option?.can_bind ? 'resource.sources.bindOnly' : 'resource.sources.unavailable')
        : ''
    return { id, title: duplicate ? title + ' · ' + id : title, locked, enabled, note }
  })
})

function toggle(id: string) {
  if (props.disabled || props.scope?.source_key === id) return
  if (order.value.includes(id)) order.value = order.value.filter(key => key !== id)
  else if (options.value.some(option => option.id === id && option.can_search)) order.value = [...order.value, id]
}

function move(index: number, step: -1 | 1) {
  const next = index + step
  if (props.disabled || next < 0 || next >= order.value.length) return
  const result = [...order.value]
  result.splice(next, 0, ...result.splice(index, 1))
  order.value = result
}
</script>

<template>
  <section class="subscription-sources" :aria-label="t('resource.sources.title')">
    <div class="font-weight-medium">{{ t('resource.sources.title') }}</div>
    <p class="text-caption text-medium-emphasis mb-2">
      <slot>{{ t('resource.sources.hint') }}</slot>
    </p>
    <VProgressLinear v-if="status === 'loading'" indeterminate :aria-label="t('common.loading')" />
    <VAlert v-else-if="status === 'error'" density="compact" type="warning" variant="tonal">
      {{ t('resource.sources.loadError') }}
      <VBtn variant="text" size="small" @click="retry++">{{ t('common.retry') }}</VBtn>
    </VAlert>
    <div v-else class="source-list">
      <div
        v-for="(row, index) in rows"
        :key="row.id"
        class="source-row"
        :class="{ 'is-selected': index < order.length }"
      >
        <button
          type="button"
          role="switch"
          :aria-label="row.title"
          :aria-checked="index < order.length"
          :disabled="disabled || row.locked || (!row.enabled && index >= order.length)"
          class="source-toggle"
          @click="toggle(row.id)"
        >
          <VIcon
            :icon="
              row.locked
                ? 'mdi-lock-outline'
                : index < order.length
                  ? 'mdi-checkbox-marked'
                  : 'mdi-checkbox-blank-outline'
            "
            :color="index < order.length ? 'primary' : undefined"
            size="20"
          />
          <span class="source-name">
            {{ row.title }}
            <span v-if="row.note" class="d-block text-caption text-medium-emphasis">{{ row.note }}</span>
          </span>
        </button>
        <template v-if="index < order.length">
          <span class="source-rank text-caption">{{ index + 1 }}</span>
          <template v-if="order.length > 1">
            <VBtn
              size="small"
              variant="text"
              icon="mdi-chevron-up"
              :aria-label="t('resource.sources.up', { name: row.title })"
              :disabled="disabled || index === 0"
              @click="move(index, -1)"
            />
            <VBtn
              size="small"
              variant="text"
              icon="mdi-chevron-down"
              :aria-label="t('resource.sources.down', { name: row.title })"
              :disabled="disabled || index === order.length - 1"
              @click="move(index, 1)"
            />
          </template>
        </template>
      </div>
    </div>
    <p v-if="!order.length" role="alert" class="text-caption text-error mb-0 mt-1">
      {{ t('resource.sources.required') }}
    </p>
  </section>
</template>

<style scoped>
.source-list {
  overflow: hidden;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.625rem;
}
.source-row,
.source-toggle {
  display: flex;
  align-items: center;
  min-inline-size: 0;
}
.source-row {
  padding-inline-end: 0.375rem;
}
.source-row + .source-row {
  border-block-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.is-selected {
  background: rgba(var(--v-theme-primary), 0.055);
}
.source-toggle {
  flex: 1;
  gap: 0.625rem;
  padding: 0.625rem 0.75rem;
  min-block-size: 2.875rem;
  color: inherit;
  text-align: start;
}
.source-toggle:disabled[aria-checked='false'] {
  opacity: 0.62;
}
.source-name {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.source-rank {
  min-inline-size: 1.6rem;
  color: var(--mp-primary-fg);
  font-variant-numeric: tabular-nums;
  text-align: center;
}
</style>
