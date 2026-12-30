<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ResourceContext } from '@/api/types'

/** 排序、低匹配和低清显隐只影响当前搜索的展示。 */
const props = defineProps<{ items: ResourceContext[]; lowCount: number; lowResolutionCount: number }>()
const sourceOrder = defineModel<boolean>('sourceOrder', { required: true })
const showLow = defineModel<boolean>('showLow', { required: true })
const showLowResolution = defineModel<boolean>('showLowResolution', { required: true })
const { t } = useI18n()
const canSort = computed(() => props.items.length > 1 && props.items.some(item => item.resource.source_order != null))
</script>
<template>
  <div v-if="canSort || lowCount || lowResolutionCount" class="online-options mb-3">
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
    <VBtn
      v-if="lowResolutionCount"
      class="low-toggle"
      color="primary"
      :variant="showLowResolution ? 'tonal' : 'text'"
      :aria-pressed="showLowResolution"
      :title="t('resource.online.lowResolutionHint')"
      size="small"
      :prepend-icon="showLowResolution ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
      @click="showLowResolution = !showLowResolution"
    >
      {{
        t(showLowResolution ? 'resource.online.hideLowResolution' : 'resource.online.showLowResolution', {
          count: lowResolutionCount,
        })
      }}
    </VBtn>
  </div>
</template>
<style scoped>
.online-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.online-order {
  max-inline-size: 100%;
}
.online-order .v-btn {
  padding-inline: 0.75rem;
  min-inline-size: 0;
}
@media (width < 600px) {
  .online-options {
    gap: 0.5rem;
  }
  .online-order .v-btn,
  .low-toggle {
    padding-inline: 0.5rem;
  }
}
</style>
