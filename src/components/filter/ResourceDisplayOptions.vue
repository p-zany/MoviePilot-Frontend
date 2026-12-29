<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { playlistOptions } from '@/utils/resourceGroups'

/** 仅调整在线候选排序；选定播放列表后可跨频道查看该列表内的本次搜索结果。 */
const props = defineProps<{ items: ResourceContext[] }>()
const sourceOrder = defineModel<boolean>('sourceOrder', { required: true })
const playlist = defineModel<string>('playlist', { required: true })
const { t } = useI18n()
const lists = computed(() => playlistOptions(props.items))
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
</script>
<template>
  <div v-if="canSort || lists.length" class="online-options mb-3">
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
    <div v-if="lists.length" class="playlist-picker">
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
  gap: 0.875rem;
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
.online-order {
  flex-shrink: 0;
}
</style>
