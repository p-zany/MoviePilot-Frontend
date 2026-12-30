<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { formatResourceEpisode } from '@/utils/resourceDownload'
import type { EpisodeRow } from '@/utils/resourceEpisodes'
import type { ResourceGroupView } from '@/utils/resourceGroups'
import type { describeVersion, ResourceOutcome } from './resourceInteraction'

type Version = ReturnType<typeof describeVersion>
/** 固定一次打开时的候选与已入库记录。切换搜索或分组后销毁，重新打开再从真实回执生成。 */
const props = defineProps<{
  group: ResourceGroupView
  title: string
  rows: EpisodeRow[]
  versions: ReadonlyMap<string, Version>
  submit: (key: string, episode: number) => Promise<ResourceOutcome | undefined> | undefined
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const first = props.group.items[0]
const label = (episode: number) => formatResourceEpisode(first.resource.season!, episode)
const rows = props.rows.map(item => {
  // 多版本和未标集号的视频必须用户明确选择；展开的低匹配与低清视频可手动勾选。
  const only = item.matched.length === 1 ? props.versions.get(item.matched[0]) : undefined
  const version = item.inLibrary ? undefined : only
  return shallowReactive({
    ...item,
    version,
    checked: Boolean(version && version.level !== 'low' && !version.lowResolution),
    status: undefined as ResourceOutcome | 'pending' | undefined,
  })
})
type Row = (typeof rows)[number]
const assigning = ref<number>()
const confirmed = ref(false)
const running = ref(false)
const stopped = ref(false)
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})

const blocked = computed(() => rows.some(row => row.status === 'denied' || row.status === 'expired'))
const locked = computed(() => running.value || blocked.value)
const available = computed(() => rows.filter(row => row.version && !row.status))
const selected = computed(() => available.value.filter(row => row.checked))
const allSelected = computed(() => available.value.length > 0 && selected.value.length === available.value.length)
const needsCheck = computed(() =>
  selected.value.some(row => row.version?.warning || row.version?.choices.length || row.version?.level === 'low'),
)
const ready = computed(() => !locked.value && selected.value.length > 0 && (!needsCheck.value || confirmed.value))
const inLibrary = rows.filter(row => row.inLibrary).length
const succeeded = computed(() => rows.filter(row => row.status === 'success').length)
const failed = computed(
  () => rows.filter(row => row.status === 'failed' || row.status === 'denied' || row.status === 'expired').length,
)
const missing = computed(() => rows.filter(row => !row.inLibrary && !row.version && !row.matched.length).length)
const assignments = computed(
  () => new Map(rows.filter(row => row.version && row.checked).map(row => [row.version!.key, row.episode])),
)
const current = computed(() => rows.find(row => row.episode === assigning.value))
const options = computed(() => {
  if (!current.value) return []
  return [...current.value.matched, ...current.value.manual].map(key => props.versions.get(key)!).filter(Boolean)
})

function check(row: Row, value: boolean) {
  if (locked.value || row.status || !row.version) return
  confirmed.value = false
  row.checked = value
}
function toggleAll() {
  const select = !allSelected.value
  for (const row of available.value) check(row, select)
}

function choose(row: Row, version: Version) {
  if (locked.value || row.inLibrary || row.status) return
  if (!row.matched.includes(version.key) && !row.manual.includes(version.key)) return
  // 未勾选的旧映射在再次指派时清空，避免「全选」把一个视频分给两集。
  if (assignments.value.has(version.key) && assignments.value.get(version.key) !== row.episode) return
  for (const other of rows) {
    if (other !== row && other.version?.key === version.key) other.version = undefined
  }
  row.version = version
  check(row, true)
  assigning.value = undefined
}

function toggleVersions(row: Row) {
  assigning.value = assigning.value === row.episode ? undefined : row.episode
}

// 先冻结本次确认的列表。停止仅取消尚未开始的请求，已提交的一集等待结果后显示回执。
async function run(retry?: Row) {
  if (locked.value || (retry ? retry.status !== 'failed' : !ready.value)) return
  const queue = retry ? [retry] : selected.value
  if (new Set(queue.map(row => row.version?.id)).size !== queue.length) return
  assigning.value = undefined
  running.value = true
  stopped.value = false
  confirmed.value = false
  try {
    for (const row of queue) {
      if (disposed || stopped.value || !row.version) break
      row.status = 'pending'
      const result = await props.submit(row.version.key, row.episode)
      if (disposed) break
      row.status = result ?? 'denied'
      if (!result || result === 'denied' || result === 'expired') {
        stopped.value = true
        break
      }
    }
  } finally {
    running.value = false
  }
}
</script>

<template>
  <VDialog
    :model-value="true"
    :aria-label="t('resource.batch.title')"
    :persistent="running"
    scrollable
    max-width="46rem"
    max-height="90dvh"
    @update:model-value="visible => !visible && !running && emit('close')"
  >
    <VCard class="episode-picker">
      <VCardItem class="py-3">
        <VCardTitle>{{ t('resource.batch.title') }}</VCardTitle>
        <template #append>
          <DialogCloseBtn v-if="!running" inner-class="position-relative" @click="emit('close')" />
        </template>
      </VCardItem>
      <div class="episode-intro px-5 pb-2">
        <div class="episode-source text-body-2">
          <strong>{{
            first.media_info?.title_year || first.media_info?.title || 'TMDb ' + first.resource.media_id
          }}</strong>
          · {{ title }}
        </div>
        <div class="episode-summary">
          <span class="text-caption text-muted-foreground">{{
            t('resource.batch.counts', { total: rows.length, missing, inLibrary: inLibrary + succeeded })
          }}</span>
          <VBtn
            v-if="available.length"
            variant="text"
            color="primary"
            size="small"
            :disabled="locked"
            @click="toggleAll"
          >
            {{ t(allSelected ? 'resource.batch.clear' : 'resource.batch.select') }}
          </VBtn>
        </div>
      </div>
      <VDivider />
      <VCardText class="pa-0">
        <div v-for="row in rows" :key="row.episode" class="episode-row" :data-episode="row.episode">
          <div class="episode-main">
            <label class="episode-number num" :class="{ 'text-muted-foreground': !row.version }">
              <VIcon
                v-if="row.inLibrary || row.status === 'success'"
                icon="mdi-check-circle-outline"
                color="success"
                size="19"
              />
              <input
                v-else
                type="checkbox"
                :aria-label="label(row.episode)"
                :checked="row.checked"
                :disabled="locked || !row.version || !!row.status"
                @change="check(row, ($event.target as HTMLInputElement).checked)"
              />
              {{ label(row.episode) }}
            </label>
            <div class="episode-details">
              <template v-if="row.version">
                <span v-if="row.version.resolution" class="num text-caption text-no-wrap me-2 font-weight-semibold">{{
                  row.version.resolution
                }}</span>
                <a
                  v-if="row.version.pageUrl"
                  :href="row.version.pageUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="episode-link"
                >
                  {{ row.version.title }} <VIcon icon="mdi-open-in-new" size="13" />
                </a>
                <span v-else>{{ row.version.title }}</span>
                <div
                  v-if="row.version.warning || row.version.level === 'low' || row.manual.includes(row.version.key)"
                  class="episode-warning text-caption"
                >
                  {{ row.version.level === 'low' ? t('resource.online.level.low') + ' · ' : ''
                  }}{{ row.version.warning || t('resource.online.checkMatch') }}
                </div>
              </template>
              <span v-else-if="!row.inLibrary" class="text-muted-foreground">
                {{
                  row.matched.length
                    ? t('resource.batch.versions', { count: row.matched.length })
                    : t(row.viewOnly ? 'resource.online.viewOnly' : 'resource.batch.missing')
                }}
              </span>
            </div>
            <div class="episode-controls">
              <span v-if="row.inLibrary || row.status === 'success'" class="text-success">{{
                t('resource.online.success')
              }}</span>
              <span v-else-if="row.status === 'pending'" class="text-primary">{{ t('resource.online.pending') }}</span>
              <template v-else-if="row.status === 'failed'">
                <span class="text-error">{{ t('resource.batch.failed') }}</span>
                <VBtn variant="tonal" size="small" color="primary" :disabled="locked" @click="run(row)">{{
                  t('common.retry')
                }}</VBtn>
              </template>
              <span v-else-if="row.status === 'denied' || row.status === 'expired'" class="text-error">{{
                t('resource.online.' + row.status)
              }}</span>
              <VBtn
                v-else-if="row.matched.length > 1 || row.manual.length"
                variant="text"
                color="primary"
                size="small"
                :disabled="locked"
                :aria-expanded="assigning === row.episode"
                @click="toggleVersions(row)"
              >
                {{
                  t(
                    assigning === row.episode
                      ? 'common.close'
                      : row.version
                        ? 'resource.batch.change'
                        : 'resource.batch.choose',
                  )
                }}
              </VBtn>
            </div>
          </div>
          <div
            v-if="row.episode === assigning"
            class="episode-options"
            role="radiogroup"
            :aria-label="label(row.episode)"
          >
            <div v-for="version in options" :key="version.key" class="episode-option">
              <label>
                <input
                  type="radio"
                  name="episode-option"
                  :checked="row.version?.key === version.key"
                  :disabled="assignments.has(version.key) && assignments.get(version.key) !== row.episode"
                  @change="choose(row, version)"
                />
                <span>
                  {{ version.title }}
                  <span class="d-block text-caption text-muted-foreground">{{
                    [version.byline, version.duration, version.resolution, version.id].filter(Boolean).join(' · ')
                  }}</span>
                  <span v-if="version.warning" class="episode-warning text-caption">{{ version.warning }}</span>
                  <span
                    v-if="assignments.has(version.key) && assignments.get(version.key) !== row.episode"
                    class="d-block text-caption text-muted-foreground"
                  >
                    {{ t('resource.batch.assigned', { episode: label(assignments.get(version.key)!) }) }}
                  </span>
                </span>
              </label>
              <a
                v-if="version.pageUrl"
                class="episode-link"
                :href="version.pageUrl"
                target="_blank"
                rel="noopener noreferrer"
                :aria-label="t('resource.online.viewOriginal')"
              >
                <VIcon icon="mdi-open-in-new" size="18" />
              </a>
            </div>
          </div>
        </div>
      </VCardText>
      <VDivider />
      <div class="px-5 py-2">
        <div v-if="running || succeeded || failed || stopped" role="status" class="text-body-2">
          {{ t('resource.batch.progress', { succeeded, failed }) }}
          <span v-if="stopped">{{ t(running ? 'resource.batch.stopping' : 'resource.batch.stopped') }}</span>
        </div>
        <label v-if="needsCheck && !locked" class="episode-review">
          <input v-model="confirmed" type="checkbox" /> {{ t('resource.batch.checked') }}
        </label>
      </div>
      <VCardActions class="app-dialog-actions">
        <VSpacer />
        <VBtn v-if="running" color="primary" variant="tonal" :disabled="stopped" @click="stopped = true">{{
          t('resource.batch.stop')
        }}</VBtn>
        <template v-else>
          <VBtn variant="text" @click="emit('close')">{{
            t(succeeded || failed ? 'common.close' : 'common.cancel')
          }}</VBtn>
          <VBtn
            v-if="!blocked && ((!succeeded && !failed) || available.length)"
            color="primary"
            variant="flat"
            :disabled="!ready"
            @click="run()"
          >
            {{ t('resource.batch.confirm', { count: selected.length }) }}
          </VBtn>
        </template>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.episode-picker {
  overflow-wrap: anywhere;
  font-size: var(--mp-text-subbody);
  container-type: inline-size;
}
.episode-source {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.episode-summary,
.episode-controls,
.episode-number,
.episode-review,
.episode-option,
.episode-option label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.episode-summary,
.episode-option {
  justify-content: space-between;
}
.episode-summary {
  min-block-size: 2rem;
  margin-block-start: 0.25rem;
}
.episode-summary span {
  word-break: keep-all;
  text-wrap: balance;
}
.episode-row {
  padding: 0.875rem 1.25rem;
}
.episode-row + .episode-row {
  border-block-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.episode-main {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.375rem 1rem;
}
.episode-link {
  color: var(--mp-primary-fg);
}
.episode-link:hover {
  text-decoration: underline;
}
.episode-warning {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 500;
}
.episode-number {
  white-space: nowrap;
  font-weight: 600;
}
.episode-picker input {
  flex: none;
  inline-size: 1.125rem;
  block-size: 1.125rem;
  margin: 0;
  appearance: auto;
  accent-color: rgb(var(--v-theme-primary));
}
.episode-picker label:has(input:enabled),
.episode-picker input:enabled {
  cursor: pointer;
}
.episode-review {
  padding-block: 0.4rem;
}
.episode-options {
  margin-block-start: 0.5rem;
  padding-inline: 0.75rem;
  background: rgba(var(--v-theme-primary), 0.06);
  border-radius: 0.625rem;
  max-block-size: 40dvh;
  overflow-y: auto;
}
.episode-option label {
  padding-block: 0.625rem;
  flex: 1;
}
.episode-option label:has(input:disabled) {
  opacity: 0.65;
}
.episode-option a {
  padding: 0.375rem;
}
@container (max-width:31rem) {
  .episode-main {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .episode-details:not(:empty) {
    grid-column: 1/-1;
    grid-row: 2;
  }
  .episode-controls {
    grid-column: 2;
    grid-row: 1;
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .episode-row {
    padding: 0.625rem 1rem;
  }
}
</style>
