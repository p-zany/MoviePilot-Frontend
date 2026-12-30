<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import SubscriptionSources from '@/components/field/SubscriptionSources.vue'
import { BT_SOURCE } from '@/utils/subscriptionSources'

type SubscribeMode = 'normal' | 'best_version' | 'best_version_full'

const props = defineProps<{
  modelValue?: boolean
  type?: string
  modes?: SubscribeMode[]
  /** 显式提供时在普通订阅提交前允许调整优先级。 */
  defaultSources?: string[]
  mediaTitle?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'choose', mode: SubscribeMode, sources?: string[]): void
  (e: 'close'): void
}>()

const { t } = useI18n()
const order = ref(props.defaultSources?.slice())
function choose(mode: SubscribeMode) {
  if (!order.value) emit('choose', mode)
  else if (mode === 'normal' && order.value.length) emit('choose', mode, order.value)
  else if (mode !== 'normal') emit('choose', mode, [BT_SOURCE])
}

const modeItems = computed<SubscribeMode[]>(() =>
  props.modes?.length
    ? props.modes
    : props.type === '电视剧'
      ? ['normal', 'best_version', 'best_version_full']
      : ['normal', 'best_version'],
)

const confirmMovie = computed(
  () => props.type === '电影' && modeItems.value.length === 1 && modeItems.value[0] === 'normal',
)

const optionMeta: Record<SubscribeMode, { icon: string; title: string }> = {
  normal: {
    icon: 'mdi-plus-circle-outline',
    title: t('dialog.subscribeMode.normal'),
  },
  best_version: {
    icon: 'mdi-refresh',
    title:
      props.type === '电视剧' ? t('dialog.subscribeMode.bestVersionEpisode') : t('dialog.subscribeMode.bestVersion'),
  },
  best_version_full: {
    icon: 'mdi-quality-high',
    title: t('dialog.subscribeMode.bestVersionFull'),
  },
}
</script>

<template>
  <VDialog
    :model-value="modelValue"
    max-width="28rem"
    scrollable
    @update:model-value="emit('update:modelValue', $event)"
  >
    <VCard>
      <VCardTitle class="text-lg font-weight-bold px-5 pt-5">
        {{ t(confirmMovie ? 'resource.sources.movie' : 'dialog.subscribeMode.title') }}
      </VCardTitle>
      <VDivider />
      <VCardText v-if="order || confirmMovie">
        <p class="font-weight-medium">{{ mediaTitle }}</p>
        <SubscriptionSources v-if="order" v-model="order" media-type="电影" />
        <p v-if="modeItems.length > 1" class="text-caption mt-3 mb-0">{{ t('resource.sources.ptOnly') }}</p>
      </VCardText>
      <VCardActions v-if="confirmMovie" class="app-dialog-actions">
        <VSpacer />
        <VBtn variant="text" @click="emit('close')">{{ t('common.cancel') }}</VBtn>
        <VBtn variant="flat" color="primary" :disabled="order?.length === 0" @click="choose('normal')">{{
          t('resource.binding.bind')
        }}</VBtn>
      </VCardActions>
      <VList v-else class="py-2">
        <VListItem
          v-for="mode in modeItems"
          :key="mode"
          :prepend-icon="optionMeta[mode].icon"
          :title="optionMeta[mode].title"
          :disabled="mode === 'normal' && order?.length === 0"
          @click="choose(mode)"
        />
      </VList>
      <VDialogCloseBtn @click="emit('close')" />
    </VCard>
  </VDialog>
</template>
