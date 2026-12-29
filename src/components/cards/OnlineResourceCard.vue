<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { VCard } from 'vuetify/components'
import type { ResourceContext } from '@/api/types'
import { resourceVersionKey } from '@/utils/resourceDownload'
import { resourceCardKey } from './resourceInteraction'
import ResourceLinks from './ResourceLinks.vue'

/** 卡片和行共享内容，列表模式沿用外层面板材质。 */
const props = defineProps<{ item: ResourceContext; viewType: 'row' | 'card'; grouped?: boolean }>()
const { t } = useI18n()
const lookup = inject(resourceCardKey)
const state = computed(() => lookup?.(resourceVersionKey(props.item)))
const version = computed(() => state.value?.version)
const title = computed(() => props.item.media_info?.title || version.value?.mediaTitle || version.value?.title)
const action = computed(() => (state.value?.outcome === 'failed' ? t('common.retry') : t('resource.online.download')))
const failedImage = ref<string>()
</script>

<template>
  <article v-if="version && state" class="online-resource" :class="{ 'h-full': !grouped }">
    <component
      :is="viewType === 'card' ? VCard : 'div'"
      class="version h-full"
      :class="viewType === 'card' ? 'version--card' : 'version--row'"
    >
      <component
        :is="state.canSubmit ? 'button' : 'div'"
        class="version__body"
        :type="state.canSubmit ? 'button' : undefined"
        :aria-haspopup="state.canSubmit ? 'dialog' : undefined"
        :disabled="state.canSubmit && state.disabled"
        @click="state.openConfirmation"
      >
        <span v-if="state.canSubmit" class="d-sr-only">{{ action }}</span>
        <span class="version__heading">
          <span class="text-h6 font-weight-semibold">{{ title }}</span>
          <span v-if="version.episode" class="num text-mp-body font-weight-semibold text-no-wrap">
            {{ version.warning ? t('resource.online.target', { episode: version.episode }) : version.episode }}
          </span>
          <VChip
            v-if="version.level"
            :color="version.level === 'high' ? 'success' : version.level === 'possible' ? 'info' : 'warning'"
            size="x-small"
            variant="tonal"
            class="rounded-sm"
            >{{ t('resource.online.level.' + version.level) }}</VChip
          >
          <VChip color="info" size="x-small" variant="tonal" class="rounded-sm">
            {{ t('resource.online.title') }}
          </VChip>
        </span>
        <img
          v-if="version.thumbnailUrl && version.thumbnailUrl !== failedImage"
          :key="version.thumbnailUrl"
          :src="version.thumbnailUrl"
          class="version__thumbnail"
          loading="lazy"
          referrerpolicy="no-referrer"
          alt=""
          @error="failedImage = version.thumbnailUrl"
        />
        <span class="version__details">
          <span v-if="version.title !== title" class="text-subtitle-2 text-high-emphasis font-weight-medium">
            {{ version.title }}
          </span>
          <span v-if="version.warning" class="version__warning">
            <strong v-if="!version.viewOnly">{{ t('resource.online.checkMatch') }}</strong> {{ version.warning }}
          </span>
          <span class="version__meta">
            <span class="font-weight-semibold text-foreground">{{ version.source }}</span>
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
            <span v-if="version.resolution">{{ version.resolution }}</span>
          </span>
        </span>
        <span v-if="state.outcome === 'failed' || state.outcome === 'denied'" class="version__error" role="alert">
          {{ state.outcome === 'denied' ? t('resource.online.denied') : t('resource.online.failed') }}
        </span>
      </component>
      <ResourceLinks v-if="!grouped" :items="[item]" />
      <VCardActions class="version__action pa-2" aria-live="polite">
        <a
          v-if="version.pageUrl"
          :href="version.pageUrl"
          class="version__link"
          target="_blank"
          rel="noopener noreferrer"
          @click.stop
        >
          {{ t('resource.online.viewOriginal') }}
          <VIcon icon="mdi-open-in-new" size="var(--mp-icon-sm)" />
        </a>
        <span v-if="!version.selection && !version.choices.length">{{
          t(
            version.viewOnly || (version.warning && !version.episode)
              ? 'resource.online.viewOnly'
              : 'resource.online.unavailable',
          )
        }}</span>
        <span v-else-if="state.outcome === 'success'" class="version__complete">
          <VIcon icon="mdi-check-circle-outline" size="var(--mp-icon-sm)" />
          {{ t('resource.online.success') }}
        </span>
        <span v-else-if="!state.canSubmit">{{ t('resource.online.adminOnly') }}</span>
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
          {{ version.choices.length ? t('resource.online.chooseEpisode') : action }}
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
  grid-template-rows: 1fr auto auto;
  overflow-wrap: anywhere;
}

.version__body {
  display: grid;
  align-content: start;
  align-items: center;
  padding: 0.875rem 1rem;
  color: inherit;
  column-gap: 0.75rem;
  grid-template-columns: auto minmax(0, 1fr);
  row-gap: 0.5rem;
  text-align: start;
}

button.version__body:enabled:hover,
button.version__body:focus-visible {
  background-color: rgba(var(--v-theme-primary), 0.05);
}

button.version__body:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.version__heading,
.version__error {
  grid-column: 1 / -1;
}

.version__heading,
.version__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.5rem;
}

.version__thumbnail {
  border-radius: 0.5rem;
  aspect-ratio: 16 / 9;
  inline-size: clamp(5.5rem, 30cqi, 8.25rem);
  object-fit: cover;
}

.version__details {
  display: grid;
  gap: 0.25rem;
  grid-column: 1 / -1;
  min-inline-size: 0;
}

.version__thumbnail + .version__details {
  grid-column: 2;
}

.version__meta,
.version__action,
.version__error {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.version__action {
  flex-wrap: wrap;
  align-self: end;
  justify-content: flex-end;
  gap: 0.5rem 1rem;
}

.version__link,
.version__action > span {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  min-block-size: 2rem;
}

.version__link {
  padding-inline: 0.5rem;
  color: var(--mp-primary-fg);
  font-weight: 500;
  margin-inline-end: auto;
}

.version__link:hover,
.version__link:focus-visible {
  text-decoration: underline;
}

.version--card .version__action {
  border-block-start: 1px solid var(--mp-card-dock-border);
}

.version__complete {
  color: var(--mp-success-fg);
}

.version__warning {
  color: var(--mp-warning-fg);
  font-size: var(--mp-text-subbody);
}

.version__error {
  color: var(--mp-destructive-fg);
}

@media (width < 600px) {
  .version__action {
    justify-content: center;
    padding-inline-end: 3.5rem !important;
  }

  .version__link {
    margin-inline-end: 0;
  }
}

@container (min-width: 40rem) {
  .version--row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: 1fr auto;
  }

  .version--row :deep(.resource-links) {
    grid-row: 2;
    grid-column: 1;
  }

  .version--row .version__action {
    grid-row: 1 / 3;
    grid-column: 2;
  }

  .version--row .version__body {
    align-content: center;
    row-gap: 0.25rem;
  }

  .version--row .version__thumbnail {
    grid-area: 1 / 1 / 3;
  }

  .version--row .version__body:has(.version__thumbnail) .version__heading {
    grid-column: 2;
  }

  .version--row .version__action {
    align-self: center;
    max-inline-size: 16rem;
  }
}
</style>
