<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { VCard } from 'vuetify/components'
import type { ResourceContext } from '@/api/types'
import { resourceVersionKey } from '@/utils/resourceDownload'
import { resourceCardKey } from './resourceInteraction'

/** 卡片和行共享内容，列表模式沿用外层面板材质。 */
const props = defineProps<{ item: ResourceContext; viewType: 'row' | 'card' }>()
const { t } = useI18n()
const lookup = inject(resourceCardKey)
const state = computed(() => lookup?.(resourceVersionKey(props.item)))
const version = computed(() => state.value?.version)
const title = computed(() => props.item.media_info?.title || version.value?.mediaTitle || version.value?.title)
</script>

<template>
  <article v-if="version && state" class="online-resource h-full">
    <component
      :is="viewType === 'card' ? VCard : 'div'"
      class="version h-full"
      :class="viewType === 'card' ? 'version--card' : 'version--row pl-3 pl-md-4'"
    >
      <VAvatar v-if="viewType === 'row'" size="32" class="mr-3 mb-1 align-self-center" :title="version.source">
        <VIcon v-if="version.source === 'YouTube'" icon="mdi-youtube" size="var(--mp-icon-lg)" />
        <span v-else class="text-caption font-weight-semibold">{{ version.source.slice(0, 1) }}</span>
      </VAvatar>
      <div class="version__details py-3" :class="viewType === 'card' ? 'px-5' : 'pr-3 pr-md-4'">
        <div class="d-flex align-center flex-wrap gap-2 mb-2">
          <h3 class="text-h6 font-weight-semibold">{{ title }}</h3>
          <span v-if="version.episode" class="num text-mp-body font-weight-semibold">{{ version.episode }}</span>
          <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">
            {{ t('resource.online.title') }}
          </VChip>
        </div>
        <div class="version__meta">
          <span class="d-flex align-center gap-1 font-weight-semibold text-foreground">
            <VIcon
              v-if="viewType === 'card' && version.source === 'YouTube'"
              icon="mdi-youtube"
              size="var(--mp-icon-md)"
            />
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
          <span v-if="version.duration" class="d-flex align-center gap-1 num">
            <VIcon icon="mdi-clock-outline" size="var(--mp-icon-xs)" />
            {{ version.duration }}
          </span>
        </div>
        <div v-if="version.title !== title" class="text-subtitle-2 text-high-emphasis font-weight-medium mt-1">
          {{ version.title }}
        </div>
        <div class="text-mp-caption text-muted-foreground num mt-1">
          {{ t('resource.online.version', { id: version.id }) }}
        </div>
        <div v-if="state.outcome === 'failed' || state.outcome === 'denied'" class="version__error mt-1" role="alert">
          {{ state.outcome === 'denied' ? t('resource.online.denied') : t('resource.online.failed') }}
        </div>
      </div>
      <VCardActions class="version__action pa-2" aria-live="polite">
        <span v-if="!version.selection">{{ t('resource.online.unavailable') }}</span>
        <span v-else-if="!state.canSubmit">{{ t('resource.online.adminOnly') }}</span>
        <span v-else-if="state.outcome === 'success'" class="version__complete">
          <VIcon icon="mdi-check-circle-outline" size="var(--mp-icon-sm)" />
          {{ t('resource.online.success') }}
        </span>
        <VBtn
          v-else
          color="primary"
          variant="tonal"
          size="small"
          aria-haspopup="dialog"
          :disabled="state.disabled"
          :loading="state.pending"
          :prepend-icon="state.outcome === 'failed' ? 'mdi-refresh' : 'mdi-playlist-plus'"
          @click="state.openConfirmation"
        >
          {{ state.outcome === 'failed' ? t('common.retry') : t('resource.online.download') }}
          <template #loader>
            <VProgressCircular indeterminate width="2" size="small" :aria-label="t('resource.online.pending')" />
          </template>
        </VBtn>
      </VCardActions>
    </component>
  </article>
</template>

<style scoped>
.online-resource {
  container-type: inline-size;
}

.version {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
}

.version--row {
  grid-template-columns: auto minmax(0, 1fr);
}

.version--row .version__action {
  grid-column: 2;
}

.version__details {
  min-inline-size: 0;
}

.version__meta,
.version__action,
.version__error {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.version__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.75rem;
}

.version__action {
  align-self: end;
  justify-content: flex-end;
}

.version__action > span {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-block-size: 1.875rem;
}

.version--card {
  grid-template-rows: 1fr auto;
}

.version--card .version__action {
  border-block-start: 1px solid var(--mp-card-dock-border);
}

.version__complete {
  color: var(--mp-success-fg);
}

.version__error {
  color: var(--mp-destructive-fg);
}

@media (width < 600px) {
  .version--row .version__action {
    grid-column: 1 / -1;
  }

  .version__action {
    justify-content: center;
  }

  .version__action .v-btn {
    min-inline-size: 7rem;
  }
}

@container (min-width: 36rem) {
  .version--row {
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
  }

  .version--row .version__action {
    grid-column: 3;
    align-self: center;
    max-inline-size: 16rem;
  }
}
</style>
