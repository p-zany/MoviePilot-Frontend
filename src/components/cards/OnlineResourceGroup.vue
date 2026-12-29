<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { VCard } from 'vuetify/components'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { authorControlsKey } from '@/composables/useResourceAuthors'
import { resourceDisplayUrl, resourceSourceName, resourceVersionKey } from '@/utils/resourceDownload'
import OnlineResourceCard from './OnlineResourceCard.vue'
import ResourceLinks from './ResourceLinks.vue'

/** 同一季同一发布频道的可见视频。明确单集时首条直接可操作，不重复出现在展开列表。 */
const props = defineProps<{
  item: ResourceContext
  group?: ResourceContext[]
  single: boolean
  viewType: 'row' | 'card'
}>()
const { t } = useI18n()
const controls = inject(authorControlsKey)
const state = computed(() => (props.group?.length ? controls?.(props.group) : undefined))
const author = computed(
  () => props.group?.find(item => item.resource.author_name)?.resource.author_name || props.item.resource.author_id,
)
const cover = computed(() => resourceDisplayUrl(props.item.resource.thumbnail_url))
const failedCover = ref<string>()
const videosId = useId()
</script>

<template>
  <OnlineResourceCard v-if="!group || !state" :item="item" :view-type="viewType" />
  <component v-else :is="viewType === 'card' ? VCard : 'div'" class="online-author">
    <OnlineResourceCard v-if="single || group.length === 1" :item="group[0]" view-type="row" grouped />
    <button
      v-else
      type="button"
      class="author-summary"
      :aria-expanded="state.expanded"
      :aria-controls="videosId"
      @click="state.toggle"
    >
      <img
        v-if="cover && failedCover !== cover"
        :src="cover"
        loading="lazy"
        referrerpolicy="no-referrer"
        alt=""
        @error="failedCover = cover"
      />
      <span class="d-flex flex-column gap-1">
        <span class="font-weight-semibold text-high-emphasis">{{ author }}</span>
        <span class="text-muted-foreground text-caption"
          >{{ resourceSourceName(item.resource) }} · S{{ String(item.resource.season).padStart(2, '0') }} ·
          {{ t('resource.online.videos', { count: group.length }) }}</span
        >
      </span>
      <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">{{ t('resource.online.title') }}</VChip>
    </button>
    <ResourceLinks :items="group" :compact="group.length > 1 && !state.expanded" />
    <div class="author-actions" v-if="group.length > 1">
      <span v-if="single" class="text-caption text-muted-foreground">{{
        t('resource.online.videos', { count: group.length })
      }}</span>
      <VBtn
        variant="text"
        color="primary"
        size="small"
        :aria-expanded="state.expanded"
        :aria-controls="videosId"
        :append-icon="state.expanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        @click="state.toggle"
      >
        {{ t(state.expanded ? 'resource.online.collapse' : 'resource.online.expand') }}
      </VBtn>
    </div>
    <div v-if="state.expanded || group.length === 1" :id="videosId" class="author-details">
      <div v-if="state.available || state.status" class="author-search">
        <span v-if="state.status" role="status" class="text-caption">{{
          t(state.status === 'empty' ? 'resource.online.noMore' : 'resource.online.expandFailed')
        }}</span>
        <VBtn
          v-if="state.available"
          color="primary"
          variant="tonal"
          size="small"
          prepend-icon="mdi-magnify"
          :loading="state.pending"
          :disabled="state.disabled"
          @click="state.load"
        >
          {{ t('resource.online.searchAuthor') }}
        </VBtn>
      </div>
      <OnlineResourceCard
        v-for="entry in single || group.length === 1 ? group.slice(1) : group"
        :key="resourceVersionKey(entry)"
        :item="entry"
        view-type="row"
        grouped
      />
    </div>
  </component>
</template>

<style scoped>
/* 频道展开时仅撑开本卡，覆盖虚拟网格给所有直接子项设置的等高。 */
.online-author.v-card {
  block-size: auto;
}
.online-author {
  align-self: start;
  inline-size: 100%;
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.author-summary {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  text-align: start;
  padding: 0.875rem 1rem 0.5rem;
  color: inherit;
}
.author-summary:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.author-summary img {
  border-radius: 0.5rem;
  inline-size: clamp(4rem, 26%, 7rem);
  aspect-ratio: 16/9;
  object-fit: cover;
}
.author-summary .v-chip {
  margin-inline-start: auto;
}
.author-actions,
.author-search {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  padding: 0.5rem 1rem;
  gap: 0.5rem;
}
/* 避开页面右下方的悬浮视图切换按钮。 */
.author-actions {
  padding-inline-end: 4rem;
}
.author-actions .v-btn {
  margin-inline-start: auto;
}
.author-details {
  overflow-y: auto;
  max-block-size: min(62dvh, 40rem);
}
.author-details > * {
  border-block-start: 1px solid var(--mp-card-dock-border);
}
</style>
