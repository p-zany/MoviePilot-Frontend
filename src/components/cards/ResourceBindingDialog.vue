<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api from '@/api'
import SubscriptionSources from '@/components/field/SubscriptionSources.vue'
import { bindingOrder } from '@/utils/subscriptionSources'
import type { groupRequest } from '@/utils/resourceGroups'

/** 只在用户打开弹框后查询本人当季的绑定。绑定不写入其他季或全局来源设置。 */
interface Binding {
  subscription_id?: number
  scope_id?: string
  title?: string
  /** 本次卡片对应的宿主稳定来源键，仅用于编辑顺序，不代表已绑定。 */
  target_source_key?: string
  source_key?: string | null
  resource_sources?: string[] | null
}
const props = defineProps<{ request: NonNullable<ReturnType<typeof groupRequest>> }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const body = props.request.body
const { title, label, scope_id: scopeId } = props.request.info
const canBind = props.request.info.can_subscribe === true
const media = props.request.anchor.media_info
const heading = computed(() => t(canBind ? 'resource.binding.title' : 'resource.binding.manage'))
const binding = ref<Binding>()
const state = ref<'loading' | 'ready' | 'saving' | 'error' | 'bound' | 'unbound'>('loading')
const confirmed = ref(false)
const order = ref<string[]>([])
const ready = ref(false)
const reviewed = computed(() => confirmed.value && order.value.length > 0 && ready.value)
function changeSources(next: string[]) {
  order.value = next
  confirmed.value = false
}
// 跨来源的既有绑定不公开范围标识，不能通过同名分组解除。
const hasBinding = computed(() => Boolean(binding.value?.source_key || binding.value?.scope_id || binding.value?.title))
const current = computed(() => Boolean(scopeId) && binding.value?.scope_id === scopeId)
const allowed = computed(() => canBind || current.value)
const action = computed(() => (current.value ? 'unbind' : hasBinding.value ? 'switch' : 'bind'))
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

async function updateBinding(action: 'inspect' | 'bind' | 'unbind') {
  if (state.value === 'saving' || controller.signal.aborted) return
  if (action !== 'inspect' && (!allowed.value || !reviewed.value || state.value !== 'ready')) return
  if ((action === 'bind' && !canBind) || (action === 'unbind' && !current.value)) return
  state.value = action === 'inspect' ? 'loading' : 'saving'
  confirmed.value = false
  try {
    const info = await api.post<Binding>(
      props.request.path,
      { ...body, action, ...(action === 'inspect' ? {} : { resource_sources: order.value }) },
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
      (info.title != null && (typeof info.title !== 'string' || !info.title.trim())) ||
      (info.scope_id != null && (typeof info.scope_id !== 'string' || !info.scope_id.trim()))
    ) {
      throw new Error('Invalid group status')
    }
    binding.value = info
    if (action === 'inspect') {
      // 只有宿主根据本人搜索快照核对过的来源键才能进入选择器。
      if (!info.target_source_key || (info.resource_sources != null && !Array.isArray(info.resource_sources))) {
        throw new Error('Invalid source order')
      }
      ready.value = false
      changeSources(bindingOrder(info.resource_sources, info.source_key, info.target_source_key, current.value))
    }
    if ((action === 'bind' && !current.value) || (action === 'unbind' && hasBinding.value))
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
          {{ label }} · {{ title }}
          <span v-if="!current && binding?.title === title" class="d-block">{{ scopeId }}</span>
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
          <VAlert v-if="binding && hasBinding" type="info" density="compact" variant="tonal" class="mt-4">
            {{ t('resource.binding.current', { name: binding.title || binding.scope_id }) }}
            <span v-if="!current && binding.scope_id && title === binding.title" class="d-block">{{
              binding.scope_id
            }}</span>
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
          <SubscriptionSources
            v-if="allowed && binding?.target_source_key"
            media-type="电视剧"
            :model-value="order"
            :disabled="state !== 'ready'"
            :scope="current ? null : { source_key: binding.target_source_key, title }"
            @update:model-value="changeSources"
            @ready="ready = $event"
            class="my-3"
          >
            {{ t(current ? 'resource.sources.released' : 'resource.sources.hint') }}
          </SubscriptionSources>
          <VCheckbox
            v-if="allowed && ready"
            v-model="confirmed"
            :disabled="state !== 'ready' || !order.length"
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
          :disabled="!reviewed"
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
