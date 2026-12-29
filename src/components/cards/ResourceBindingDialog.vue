<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api from '@/api'
import type { groupRequest } from '@/utils/resourceGroups'

/** 只在用户打开弹框后查询本人当季的绑定。绑定不写入其他季或全局来源设置。 */
interface Binding {
  subscription_id?: number
  kind?: 'author' | 'playlist'
  group_id?: string
  title?: string
}
const props = defineProps<{ title: string; request: NonNullable<ReturnType<typeof groupRequest>> }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const body = props.request.body
const kind = 'playlist_id' in body ? 'playlist' : 'author'
const groupId = 'playlist_id' in body ? body.playlist_id : body.author_id
const media = props.request.anchor.media_info
const canBind = props.request.anchor.resource.can_subscribe === true
const heading = computed(() => t(canBind ? 'resource.binding.title' : 'resource.binding.manage'))
const binding = ref<Binding>()
const state = ref<'loading' | 'ready' | 'saving' | 'error' | 'bound' | 'unbound'>('loading')
const confirmed = ref(false)
const current = computed(() => binding.value?.kind === kind && binding.value?.group_id === groupId)
const allowed = computed(() => canBind || current.value)
const action = computed(() => (current.value ? 'unbind' : binding.value?.group_id ? 'switch' : 'bind'))
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

async function updateBinding(action: 'inspect' | 'bind' | 'unbind') {
  if (state.value === 'saving' || controller.signal.aborted) return
  if (action !== 'inspect' && (!allowed.value || !confirmed.value || state.value !== 'ready')) return
  if ((action === 'bind' && !canBind) || (action === 'unbind' && !current.value)) return
  state.value = action === 'inspect' ? 'loading' : 'saving'
  confirmed.value = false
  try {
    const info = await api.post<Binding>(
      props.request.path,
      { ...body, action },
      {
        feedback: 'silent',
        signal: controller.signal,
      },
    )
    if (controller.signal.aborted) return
    if (
      !info ||
      typeof info !== 'object' ||
      Array.isArray(info) ||
      (info.group_id &&
        (!info.kind || !['author', 'playlist'].includes(info.kind) || typeof info.group_id !== 'string'))
    ) {
      throw new Error('Invalid group status')
    }
    binding.value = info
    if ((action === 'bind' && !current.value) || (action === 'unbind' && info.group_id))
      throw new Error('Group status was not updated')
    state.value = action === 'inspect' ? 'ready' : action === 'bind' ? 'bound' : 'unbound'
  } catch {
    if (!controller.signal.aborted) state.value = 'error'
  }
}
onMounted(() => void updateBinding('inspect'))
</script>

<template>
  <VDialog
    :model-value="true"
    :aria-label="heading"
    :persistent="state === 'saving'"
    scrollable
    max-width="31rem"
    max-height="90dvh"
    @update:model-value="visible => !visible && state !== 'saving' && emit('close')"
  >
    <VCard class="resource-binding">
      <VCardItem class="py-3">
        <VCardTitle>{{ heading }}</VCardTitle>
        <template #append>
          <DialogCloseBtn v-if="state !== 'saving'" inner-class="position-relative" @click="emit('close')" />
        </template>
      </VCardItem>
      <VDivider />
      <VCardText>
        <div class="font-weight-medium">
          {{ media?.title_year || media?.title || 'TMDb ' + body.media_id }} · S{{
            String(body.season).padStart(2, '0')
          }}
        </div>
        <div class="text-muted-foreground mt-1">
          {{ t(kind === 'author' ? 'resource.online.channel' : 'resource.online.playlist') }} · {{ title }}
          <span v-if="!current && binding?.title === title" class="d-block">{{ groupId }}</span>
        </div>
        <VProgressLinear v-if="state === 'loading'" indeterminate class="my-4" :aria-label="t('common.loading')" />
        <VAlert v-else-if="state === 'error'" type="error" variant="tonal" density="compact" class="mt-4">
          {{ t('resource.binding.error') }}
        </VAlert>
        <VAlert
          v-else-if="state === 'bound' || state === 'unbound'"
          type="success"
          variant="tonal"
          density="compact"
          class="mt-4"
        >
          {{ t('resource.binding.' + state) }}
        </VAlert>
        <template v-else>
          <VAlert v-if="binding?.group_id" type="info" density="compact" variant="tonal" class="mt-4">
            {{ t('resource.binding.current', { name: binding.title || binding.group_id }) }}
            <span v-if="!current && title === binding.title" class="d-block">{{ binding.group_id }}</span>
          </VAlert>
          <p v-if="!allowed" class="mt-4 mb-0">{{ t('resource.binding.disabled') }}</p>
          <p v-else class="mt-4 mb-2">
            {{
              t(
                current
                  ? 'resource.binding.revert'
                  : binding?.subscription_id
                    ? 'resource.binding.reuse'
                    : 'resource.binding.create',
              )
            }}
          </p>
          <p v-if="!current && canBind">{{ t('resource.binding.scope') }}</p>
          <VCheckbox
            v-if="allowed"
            v-model="confirmed"
            :disabled="state !== 'ready'"
            density="compact"
            hide-details
            :mobile-layout="false"
            :label="t(current ? 'resource.binding.reviewUnbind' : 'resource.binding.review')"
          />
        </template>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions">
        <VSpacer />
        <VBtn variant="text" :disabled="state === 'saving'" @click="emit('close')">
          {{ t(state === 'ready' && allowed ? 'common.cancel' : 'common.close') }}
        </VBtn>
        <VBtn v-if="state === 'error'" variant="tonal" color="primary" @click="updateBinding('inspect')">{{
          t('common.retry')
        }}</VBtn>
        <VBtn
          v-if="allowed && (state === 'ready' || state === 'saving')"
          variant="flat"
          color="primary"
          :loading="state === 'saving'"
          :disabled="!confirmed"
          @click="updateBinding(current ? 'unbind' : 'bind')"
        >
          {{ t('resource.binding.' + action) }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.resource-binding {
  overflow-wrap: anywhere;
}
</style>
