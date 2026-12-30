<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import Draggable from 'vuedraggable'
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
// 鼠标可以拖动整行。触屏保留行内滚动，手柄始终支持拖动和键盘操作。
const finePointer = useMediaQuery('(pointer: fine)')
// 本次编辑保留未勾选项的位置。宿主只接收已选来源的优先级。
const priority = ref<string[]>([])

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

// 首次加载或外部切换订阅时，以已保存的顺序为准，其余来源沿用目录顺序。
watch([options, order], ([sources, selected], [previous]) => {
  const active = priority.value.filter(id => selected.includes(id))
  if (sources !== previous || active.length !== selected.length || active.some((id, i) => id !== selected[i])) {
    priority.value = [...new Set([...selected, ...sources.map(source => source.id)])]
  }
})

const rows = computed(() => {
  const available = new Map(options.value.map(item => [item.id, item]))
  return priority.value.map(id => {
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
    return {
      id,
      title: duplicate ? title + ' · ' + id : title,
      locked,
      enabled,
      note,
      rank: order.value.indexOf(id) + 1,
    }
  })
})

function toggle(id: string) {
  if (props.disabled || props.scope?.source_key === id) return
  const selected = new Set(order.value)
  if (!selected.delete(id)) {
    if (!options.value.some(option => option.id === id && option.can_search)) return
    selected.add(id)
  }
  order.value = priority.value.filter(key => selected.has(key))
}

// 拖动与键盘共用同一顺序，只替换已勾选的位置。相对顺序不变时无需再次确认。
function reorder(selected: string[]) {
  if (props.disabled || selected.length !== order.value.length || selected.every((id, i) => id === order.value[i]))
    return
  let index = 0
  priority.value = priority.value.map(id => (order.value.includes(id) ? selected[index++] : id))
  order.value = selected
}

function onDrag(items: { id: string }[]) {
  reorder(items.map(item => item.id).filter(id => order.value.includes(id)))
}

async function move(event: KeyboardEvent, index: number, step: -1 | 1) {
  const next = index + step
  if (props.disabled || next < 0 || next >= order.value.length) return
  const handle = event.currentTarget as HTMLElement
  const result = [...order.value]
  result.splice(next, 0, ...result.splice(index, 1))
  reorder(result)
  await nextTick()
  handle.focus()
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
    <Draggable
      v-else
      :model-value="rows"
      item-key="id"
      :handle="finePointer ? '.source-row.is-selected' : '.source-handle'"
      class="source-list"
      ghost-class="source-ghost"
      fallback-class="source-preview"
      :fallback-on-body="true"
      :animation="150"
      :fallback-tolerance="4"
      :disabled="disabled || order.length < 2"
      @update:model-value="onDrag"
    >
      <template #item="{ element: row }">
        <div class="source-row" :class="{ 'is-selected': row.rank > 0 }">
          <button
            type="button"
            role="switch"
            :aria-label="row.title"
            :aria-checked="row.rank > 0"
            :disabled="disabled || row.locked || (!row.enabled && !row.rank)"
            class="source-toggle"
            @click="toggle(row.id)"
          >
            <VIcon
              :icon="row.locked ? 'mdi-lock-outline' : row.rank ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'"
              :color="row.rank ? 'primary' : undefined"
              size="20"
            />
            <span class="source-name">
              {{ row.title }}
              <span v-if="row.note" class="d-block text-caption text-medium-emphasis">{{ row.note }}</span>
            </span>
          </button>
          <button
            v-if="row.rank && order.length > 1"
            type="button"
            class="source-handle"
            :aria-label="t('resource.sources.reorder', { name: row.title })"
            :title="t('resource.sources.reorderHint')"
            aria-keyshortcuts="ArrowUp ArrowDown"
            :disabled="disabled"
            @keydown.up.prevent="move($event, row.rank - 1, -1)"
            @keydown.down.prevent="move($event, row.rank - 1, 1)"
          >
            <VIcon icon="mdi-drag-vertical" size="22" aria-hidden="true" />
          </button>
        </div>
      </template>
    </Draggable>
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
@media (pointer: fine) {
  .source-row:has(.source-handle:enabled) .source-toggle {
    cursor: grab;
    user-select: none;
  }
}
.source-handle {
  inline-size: 2.75rem;
  min-block-size: 2.75rem;
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  cursor: grab;
  touch-action: none;
}
.source-handle:active {
  cursor: grabbing;
}
.source-handle:hover,
.source-handle:focus-visible {
  color: var(--mp-primary-fg);
}
.source-handle:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -4px;
  border-radius: 0.5rem;
}
.source-ghost > * {
  visibility: hidden;
}
/* 触控预览挂在 body 下，避免弹窗的定位偏移。 */
.source-preview {
  color: var(--mp-fg);
  background: var(--mp-surface);
  border-radius: 0.625rem;
  box-shadow: var(--app-surface-shadow);
}
</style>
