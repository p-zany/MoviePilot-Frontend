<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { VCard } from 'vuetify/components'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { authorControlsKey } from '@/composables/useResourceAuthors'
import { resourceDisplayUrl, resourceSourceName, resourceVersionKey } from '@/utils/resourceDownload'
import { episodeCoverage, type ResourceGroup } from '@/utils/resourceGroups'
import OnlineResourceCard from './OnlineResourceCard.vue'
import ResourceLinks from './ResourceLinks.vue'

/** 频道和列表始终展示摘要，只有明确搜索单集时优先直达频道内的最佳候选。 */
const props = defineProps<{
  item: ResourceContext
  group?: ResourceGroup
  single: boolean
  viewType: 'row' | 'card'
}>()
const { t } = useI18n()
const controls = inject(authorControlsKey)
const state = computed(() => (props.group ? controls?.(props.group) : undefined))
const members = computed(() => props.group?.items ?? [])
const playlist = computed(() => props.group?.playlist)
const direct = computed(() => props.single && !playlist.value)
const details = computed(() => (direct.value ? members.value.slice(1) : members.value))
const title = computed(
  () =>
    playlist.value?.title ||
    members.value.find(item => item.resource.author_name)?.resource.author_name ||
    props.item.resource.author_id,
)
const cover = computed(() => resourceDisplayUrl(props.item.resource.thumbnail_url))
const coverage = computed(() => episodeCoverage(members.value))
const failedCover = ref<string>()
const videosId = useId()
</script>

<template>
  <OnlineResourceCard v-if="!group || !state" :item="item" :view-type="viewType" />
  <component
    v-else
    :is="viewType === 'card' ? VCard : 'div'"
    class="online-author"
    :class="{ 'online-playlist': playlist }"
  >
    <OnlineResourceCard v-if="direct" :item="members[0]" view-type="row" grouped />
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
      <span class="author-caption">
        <span class="author-name font-weight-semibold text-high-emphasis" :title="title || undefined">{{ title }}</span>
        <span class="text-muted-foreground text-caption"
          >{{ resourceSourceName(item.resource) }} · S{{ String(item.resource.season).padStart(2, '0') }}</span
        >
      </span>
      <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">{{ t('resource.online.title') }}</VChip>
    </button>
    <div v-if="!direct || details.length" class="author-meta text-muted-foreground text-caption">
      <span>{{ t('resource.online.videos', { count: members.length }) }}</span>
      <span v-if="!direct">{{
        t(coverage.total ? 'resource.online.coverage' : 'resource.online.identified', coverage)
      }}</span>
    </div>
    <a v-if="playlist?.url" class="playlist-link" :href="playlist.url" target="_blank" rel="noopener noreferrer">
      <VIcon icon="mdi-playlist-play" size="17" />
      {{ t('resource.online.openPlaylist') }}
      <VIcon icon="mdi-open-in-new" size="13" />
    </a>
    <ResourceLinks v-else-if="!playlist" :items="members" :channel="!direct" :compact="!state.expanded" />
    <div v-if="details.length || state.available" class="author-actions">
      <VBtn
        v-if="details.length"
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
      <VBtn
        v-if="state.available"
        color="primary"
        :variant="coverage.total === coverage.count ? 'text' : 'tonal'"
        size="small"
        prepend-icon="mdi-magnify"
        :loading="state.pending"
        :disabled="state.disabled"
        @click="state.load"
      >
        {{ t('resource.online.searchAuthor') }}
      </VBtn>
    </div>
    <span v-if="state.status" role="status" class="px-4 pb-2 text-caption">{{
      t(state.status === 'empty' ? 'resource.online.noMore' : 'resource.online.expandFailed')
    }}</span>
    <div v-if="state.expanded && details.length" :id="videosId" class="author-details">
      <OnlineResourceCard
        v-for="entry in details"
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
  gap: 0.625rem;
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
  flex: none;
}
.author-caption {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-inline-size: 0;
  flex: 1;
}
.author-name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.author-summary .v-chip {
  flex: none;
  max-inline-size: none;
}
.author-meta,
.playlist-link,
.author-actions {
  display: flex;
  align-items: center;
  padding-inline: 1rem;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
}
.playlist-link {
  align-self: start;
  color: var(--mp-primary-fg);
  min-block-size: 2rem;
  gap: 0.25rem;
  font-size: var(--mp-text-subbody);
}
.playlist-link:hover,
.playlist-link:focus-visible {
  text-decoration: underline;
}
.author-actions {
  gap: 0.5rem;
  padding: 0.625rem 1rem;
  /* 视图切换悬浮按钮占右下角 56px，窄屏同样留出点击区域。 */
  padding-inline-end: 4rem;
  justify-content: space-between;
}
.author-actions .v-btn {
  padding-inline: 0.625rem;
  min-block-size: 1.875rem;
  block-size: auto;
  max-inline-size: 100%;
}
.author-actions :deep(.v-btn__content) {
  white-space: normal;
}
.author-details {
  overflow-y: auto;
  max-block-size: min(62dvh, 40rem);
}
.author-details > * {
  border-block-start: 1px solid var(--mp-card-dock-border);
}
</style>
