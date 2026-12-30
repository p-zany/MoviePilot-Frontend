<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { VCard } from 'vuetify/components'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'
import { groupControlsKey } from '@/composables/useResourceGroups'
import { resourceDisplayUrl, resourceSourceName, resourceVersionKey } from '@/utils/resourceDownload'
import { episodeCoverage, groupResolution, type ResourceGroupView } from '@/utils/resourceGroups'
import { groupActionKey } from './resourceInteraction'
import OnlineResourceCard from './OnlineResourceCard.vue'

/** 分组默认展示摘要，只有明确搜索单集时优先直达组内的最佳候选。 */
const props = defineProps<{
  item: ResourceContext
  group?: ResourceGroupView
  single: boolean
  viewType: 'row' | 'card'
}>()
const { t } = useI18n()
const controls = inject(groupControlsKey)
const state = computed(() => (props.group ? controls?.(props.group) : undefined))
const members = computed(() => props.group?.items ?? [])
const direct = computed(() => props.single)
const details = computed(() => (direct.value ? members.value.slice(1) : members.value))
const actions = inject(groupActionKey)
const menu = computed(() => (props.group && !direct.value ? actions?.(props.group) : undefined))
const subscriptionTitle = computed(() =>
  t(menu.value?.subscribe ? 'resource.binding.title' : 'resource.binding.manage'),
)
const cover = computed(() => resourceDisplayUrl(props.item.resource.thumbnail_url))
const coverage = computed(() => episodeCoverage(members.value))
const resolution = computed(() => groupResolution(members.value))
const failedCover = ref<string>()
const videosId = useId()
</script>

<template>
  <OnlineResourceCard v-if="!group || !state" :item="item" :view-type="viewType" />
  <component v-else :is="viewType === 'card' ? VCard : 'div'" class="online-group">
    <button
      v-if="!direct"
      type="button"
      class="group-summary"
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
      <span class="group-caption">
        <span class="group-name font-weight-semibold text-high-emphasis" :title="group.info.title">{{
          group.info.title
        }}</span>
        <span class="text-muted-foreground text-caption"
          >{{ resourceSourceName(item.resource) }} · {{ group.info.label }} · S{{
            String(item.resource.season).padStart(2, '0')
          }}</span
        >
      </span>
      <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">{{ t('resource.online.title') }}</VChip>
    </button>
    <div v-else class="group-caption px-4 pt-3">
      <span class="text-muted-foreground text-caption">{{ group.info.label }}</span>
      <span class="group-name font-weight-semibold text-high-emphasis" :title="group.info.title">{{
        group.info.title
      }}</span>
    </div>
    <div class="group-meta text-muted-foreground text-caption">
      <span>{{ t('resource.online.videos', { count: members.length }) }}</span>
      <span class="group-coverage">
        <span>{{ t(coverage.total ? 'resource.online.coverage' : 'resource.online.identified', coverage) }}</span>
        <VBtn
          v-if="state.expandLabel && coverage.total !== coverage.count"
          color="primary"
          variant="text"
          size="small"
          icon
          :aria-label="state.expandLabel"
          :loading="state.pending"
          :disabled="state.disabled"
          @click="state.load"
        >
          <VIcon icon="mdi-magnify" size="18" />
          <VTooltip activator="parent" location="top">{{ state.expandLabel }}</VTooltip>
        </VBtn>
      </span>
      <span v-if="!direct && resolution" class="num font-weight-medium">
        {{
          resolution.partial ? t('resource.online.partialResolution', { range: resolution.range }) : resolution.range
        }}
      </span>
    </div>
    <a
      v-if="group.info.page_url"
      class="group-link"
      :href="group.info.page_url"
      target="_blank"
      rel="noopener noreferrer"
    >
      <VIcon icon="mdi-link-variant" size="17" />
      {{ group.info.link_label || group.info.label }}
      <VIcon icon="mdi-open-in-new" size="13" />
    </a>
    <OnlineResourceCard v-if="direct" :item="members[0]" view-type="row" grouped />
    <div v-if="details.length" class="group-actions">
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
        variant="text"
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
    <div v-if="state.expanded && details.length" :id="videosId" class="group-details">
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
.online-group.v-card {
  block-size: auto;
}
.online-group {
  align-self: start;
  inline-size: 100%;
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.group-summary {
  display: flex;
  gap: 0.625rem;
  align-items: center;
  text-align: start;
  padding: 0.875rem 1rem 0.5rem;
  color: inherit;
}
.group-summary:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.group-summary img {
  border-radius: 0.5rem;
  inline-size: clamp(4rem, 26%, 7rem);
  aspect-ratio: 16/9;
  object-fit: cover;
  flex: none;
}
.group-caption {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-inline-size: 0;
  flex: 1;
}
.group-name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.group-summary .v-chip {
  flex: none;
  max-inline-size: none;
}
.group-coverage {
  display: inline-flex;
  align-items: center;
  min-block-size: 2rem;
  gap: 0.125rem;
}
.group-meta,
.group-link,
.group-actions {
  display: flex;
  align-items: center;
  padding-inline: 1rem;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
}
.group-link {
  align-self: start;
  color: var(--mp-primary-fg);
  min-block-size: 2rem;
  gap: 0.25rem;
  font-size: var(--mp-text-subbody);
}
.group-link:hover,
.group-link:focus-visible {
  text-decoration: underline;
}
.group-actions {
  gap: 0.5rem;
  padding: 0.625rem 0.65rem;
  /* 视图切换悬浮按钮占右下角 56px，窄屏同样留出点击区域。 */
  padding-inline-end: 3.75rem;
}
.group-actions .v-btn:not(.v-btn--icon) {
  padding-inline: 0.375rem;
  min-block-size: 1.875rem;
  block-size: auto;
  max-inline-size: 100%;
}
.group-actions :deep(.v-btn__content) {
  white-space: normal;
}
.group-details {
  overflow-y: auto;
  max-block-size: min(62dvh, 40rem);
}
.group-details > * {
  border-block-start: 1px solid var(--mp-card-dock-border);
}
</style>
