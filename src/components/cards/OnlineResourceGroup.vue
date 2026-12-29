<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { VCard } from 'vuetify/components'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { groupControlsKey } from '@/composables/useResourceGroups'
import { resourceDisplayUrl, resourceSourceName, resourceVersionKey } from '@/utils/resourceDownload'
import { episodeCoverage, type ResourceGroup } from '@/utils/resourceGroups'
import { groupActionKey } from './resourceInteraction'
import OnlineResourceCard from './OnlineResourceCard.vue'

/** 频道和列表始终展示摘要，只有明确搜索单集时优先直达组内的最佳候选。 */
const props = defineProps<{
  item: ResourceContext
  group?: ResourceGroup
  single: boolean
  viewType: 'row' | 'card'
}>()
const { t } = useI18n()
const controls = inject(groupControlsKey)
const state = computed(() => (props.group ? controls?.(props.group) : undefined))
const members = computed(() => props.group?.items ?? [])
const playlist = computed(() => props.group?.playlist)
const direct = computed(() => props.single)
const link = computed(() =>
  playlist.value
    ? playlist.value.url
    : members.value.map(item => resourceDisplayUrl(item.resource.author_url)).find(Boolean),
)
const loadLabel = computed(() => t(playlist.value ? 'resource.online.searchPlaylist' : 'resource.online.searchAuthor'))
const kind = computed(() => t(playlist.value ? 'resource.online.playlist' : 'resource.online.channel'))
const details = computed(() => (direct.value ? members.value.slice(1) : members.value))
const title = computed(
  () =>
    playlist.value?.title ||
    members.value.find(item => item.resource.author_name)?.resource.author_name ||
    props.item.resource.author_id,
)
const actions = inject(groupActionKey)
const menu = computed(() =>
  props.group && title.value && !direct.value ? actions?.(props.group, title.value) : undefined,
)
const subscriptionTitle = computed(() =>
  t(menu.value?.subscribe ? 'resource.binding.title' : 'resource.binding.manage'),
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
    <button
      v-if="!direct"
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
          >{{ resourceSourceName(item.resource) }} · {{ kind }} · S{{
            String(item.resource.season).padStart(2, '0')
          }}</span
        >
      </span>
      <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">{{ t('resource.online.title') }}</VChip>
    </button>
    <div v-else class="author-caption px-4 pt-3">
      <span class="text-muted-foreground text-caption">{{ kind }}</span>
      <span class="author-name font-weight-semibold text-high-emphasis" :title="title || undefined">{{ title }}</span>
    </div>
    <div class="author-meta text-muted-foreground text-caption">
      <span>{{ t('resource.online.videos', { count: members.length }) }}</span>
      <span class="author-coverage">
        <span>{{ t(coverage.total ? 'resource.online.coverage' : 'resource.online.identified', coverage) }}</span>
        <VBtn
          v-if="state.available && coverage.total !== coverage.count"
          color="primary"
          variant="text"
          size="small"
          icon
          :aria-label="loadLabel"
          :loading="state.pending"
          :disabled="state.disabled"
          @click="state.load"
        >
          <VIcon icon="mdi-magnify" size="18" />
          <VTooltip activator="parent" location="top">{{ loadLabel }}</VTooltip>
        </VBtn>
      </span>
    </div>
    <a
      v-if="link"
      :class="playlist ? 'playlist-link' : 'author-link'"
      :href="link"
      target="_blank"
      rel="noopener noreferrer"
    >
      <VIcon :icon="playlist ? 'mdi-playlist-play' : 'mdi-account-circle-outline'" size="17" />
      {{ t(playlist ? 'resource.online.openPlaylist' : 'resource.online.channel') }}
      <VIcon icon="mdi-open-in-new" size="13" />
    </a>
    <OnlineResourceCard v-if="direct" :item="members[0]" view-type="row" grouped />
    <div v-if="details.length" class="author-actions">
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
      <VBtn
        v-if="menu?.batch"
        color="primary"
        variant="tonal"
        size="small"
        :disabled="menu.disabled || state.disabled"
        aria-haspopup="dialog"
        prepend-icon="mdi-playlist-check"
        @click="menu.open('batch')"
      >
        {{ t('resource.batch.title') }}
      </VBtn>
      <VBtn
        v-if="menu?.subscribe || menu?.manage"
        variant="text"
        color="primary"
        size="small"
        icon
        :disabled="menu.disabled || state.disabled"
        aria-haspopup="dialog"
        :aria-label="subscriptionTitle"
        @click="menu.open('subscribe')"
      >
        <VIcon :icon="menu.subscribe ? 'mdi-bell-plus-outline' : 'mdi-bell-outline'" />
        <VTooltip activator="parent" location="top">{{ subscriptionTitle }}</VTooltip>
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
/* 分组展开时仅撑开本卡，覆盖虚拟网格给所有直接子项设置的等高。 */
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
.author-coverage {
  display: inline-flex;
  align-items: center;
  min-block-size: 2rem;
  gap: 0.125rem;
}
.author-meta,
.author-link,
.playlist-link,
.author-actions {
  display: flex;
  align-items: center;
  padding-inline: 1rem;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
}
.author-link,
.playlist-link {
  align-self: start;
  color: var(--mp-primary-fg);
  min-block-size: 2rem;
  gap: 0.25rem;
  font-size: var(--mp-text-subbody);
}
.author-link:hover,
.author-link:focus-visible,
.playlist-link:hover,
.playlist-link:focus-visible {
  text-decoration: underline;
}
.author-actions {
  gap: 0.5rem;
  padding: 0.625rem 0.65rem;
  /* 视图切换悬浮按钮占右下角 56px，窄屏同样留出点击区域。 */
  padding-inline-end: 3.75rem;
}
.author-actions .v-btn:not(.v-btn--icon) {
  padding-inline: 0.375rem;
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
