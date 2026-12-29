<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { playlistOptions, resourceAuthorKey, type ResourceView } from '@/utils/resourceGroups'

/** 浏览、排序、低匹配开关只影响当前搜索的展示。列表筛选仍可平铺一个列表中的所有相关视频。 */
const props = defineProps<{ items: ResourceContext[]; visibleItems: ResourceContext[]; lowCount: number }>()
const sourceOrder = defineModel<boolean>('sourceOrder', { required: true })
const showLow = defineModel<boolean>('showLow', { required: true })
const view = defineModel<ResourceView>('view', { required: true })
const playlist = defineModel<string>('playlist', { required: true })
const { t } = useI18n()
const lists = computed(() => playlistOptions(props.items, new Set(props.visibleItems)))
const options = computed(() => [
  { title: t('resource.online.allLists'), value: '', subtitle: '' },
  ...lists.value.map(list => ({
    title: list.title,
    value: list.key,
    subtitle: list.source + ' · ' + t('resource.online.videos', { count: list.count }),
  })),
])
const selected = computed(() => lists.value.find(item => item.key === playlist.value))
const canSort = computed(() => props.items.length > 1 && props.items.some(item => item.resource.source_order != null))
const canGroup = computed(() => lists.value.length > 0 || props.items.some(resourceAuthorKey))
const modes = ['channel', 'playlist', 'videos'] as const
</script>
<template>
  <div v-if="canSort || canGroup || lowCount" class="online-options mb-3">
    <VBtnGroup v-if="canGroup" density="compact" color="primary" variant="tonal" class="online-view">
      <VBtn
        v-for="mode in modes"
        :key="mode"
        size="small"
        :active="view === mode"
        :aria-pressed="view === mode"
        :disabled="mode === 'playlist' && !lists.length"
        @click="view = mode"
        >{{ t('resource.online.browse.' + mode) }}</VBtn
      >
    </VBtnGroup>
    <VBtnGroup v-if="canSort" density="compact" color="primary" variant="tonal" class="online-order">
      <VBtn
        v-for="original in [false, true]"
        :key="String(original)"
        size="small"
        :active="sourceOrder === original"
        :aria-pressed="sourceOrder === original"
        @click="sourceOrder = original"
      >
        {{ t(original ? 'resource.online.sourceOrder' : 'resource.online.bestMatch') }}
      </VBtn>
    </VBtnGroup>
    <VBtn
      v-if="lowCount"
      class="low-toggle"
      color="primary"
      :variant="showLow ? 'tonal' : 'text'"
      :aria-pressed="showLow"
      size="small"
      :prepend-icon="showLow ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
      @click="showLow = !showLow"
      >{{ t(showLow ? 'resource.online.hideLow' : 'resource.online.showLow', { count: lowCount }) }}</VBtn
    >
    <div v-if="view === 'playlist' && lists.length" class="playlist-picker">
      <VSelect
        v-model="playlist"
        :items="options"
        :label="t('resource.online.playlist')"
        :mobile-layout="false"
        density="compact"
        hide-details
        :menu-props="{ maxWidth: 'min(30rem, 92vw)', activatorProps: { 'aria-label': t('resource.online.playlist') } }"
      >
        <template #selection="{ item }"
          ><span class="text-truncate">{{ item.title }}</span></template
        >
        <template #item="{ item, props: itemProps }">
          <VListItem role="option" v-bind="itemProps" :title="item.title" :subtitle="item.raw.subtitle" />
        </template>
      </VSelect>
      <a
        v-if="selected?.url"
        :href="selected.url"
        target="_blank"
        rel="noopener noreferrer"
        :title="selected.title"
        class="playlist-link"
        :aria-label="selected.title"
        ><VIcon icon="mdi-open-in-new" size="18"
      /></a>
    </div>
  </div>
</template>
<style scoped>
.online-options,
.playlist-picker {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.online-options {
  flex-wrap: wrap;
  gap: 0.75rem;
}
.playlist-picker {
  flex: 1 1 14rem;
  min-inline-size: 0;
  max-inline-size: 28rem;
}
.playlist-picker :deep(.v-select__selection) {
  min-inline-size: 0;
  max-inline-size: 100%;
}
.playlist-link {
  display: grid;
  place-items: center;
  min-inline-size: 2.25rem;
  min-block-size: 2.25rem;
  color: var(--mp-primary-fg);
}
.online-view,
.online-order {
  max-inline-size: 100%;
}
.online-view .v-btn,
.online-order .v-btn {
  padding-inline: 0.75rem;
  min-inline-size: 0;
}
@media (width < 600px) {
  .online-options {
    gap: 0.5rem;
  }
  .online-view {
    inline-size: 100%;
  }
  .online-view .v-btn {
    flex: 1 1 auto;
    padding-inline: 0.25rem;
  }
  .online-order .v-btn,
  .low-toggle {
    padding-inline: 0.5rem;
  }
}
</style>
