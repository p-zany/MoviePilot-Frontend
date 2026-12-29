<script setup lang="ts">
import type { ResourceContext } from '@/api/types'
import { resourceDisplayUrl } from '@/utils/resourceDownload'
import { playlistOptions, resourcePlaylists } from '@/utils/resourceGroups'
import { useI18n } from 'vue-i18n'

/** 列表按来源及列表 ID 去重，频道链接只取视频发布者。 */
const props = defineProps<{ items: ResourceContext[]; compact?: boolean }>()
const { t } = useI18n()
const author = computed(() => props.items.map(item => resourceDisplayUrl(item.resource.author_url)).find(Boolean))
const lists = computed(() =>
  (props.items.length === 1 ? resourcePlaylists(props.items[0]) : playlistOptions(props.items)).filter(
    list => list.url,
  ),
)
</script>

<template>
  <div v-if="author || lists.length" class="resource-links">
    <a v-if="author" :href="author" class="author-link" target="_blank" rel="noopener noreferrer" @click.stop>
      <VIcon icon="mdi-account-circle-outline" size="16" />
      {{ t('resource.online.channel') }}
      <VIcon icon="mdi-open-in-new" size="13" />
    </a>
    <a
      v-for="list in compact ? lists.slice(0, 1) : lists"
      :key="list.key"
      :href="list.url"
      :title="list.title"
      class="playlist-link"
      target="_blank"
      rel="noopener noreferrer"
      @click.stop
    >
      <VIcon icon="mdi-playlist-play" size="17" />
      <span class="text-truncate">{{ list.title }}</span>
      <VIcon icon="mdi-open-in-new" size="13" />
    </a>
    <span v-if="compact && lists.length > 1" class="text-muted-foreground">+{{ lists.length - 1 }}</span>
  </div>
</template>

<style scoped>
.resource-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 0.75rem;
  padding-inline: 1rem;
  font-size: var(--mp-text-subbody);
  min-inline-size: 0;
}
.resource-links a {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--mp-primary-fg);
  min-block-size: 2rem;
  max-inline-size: 100%;
}
.playlist-link {
  flex: 1 1 8rem;
}
.resource-links a:hover,
.resource-links a:focus-visible {
  text-decoration: underline;
}
</style>
