/** 订阅内置 PT 来源由宿主保留。其它来源键及范围均按不透明字符串处理。 */
export const BT_SOURCE = 'builtin.bt'

/** 旧订阅未保存顺序时只延续 PT 及原有明确绑定，不能自动选上新插件。 */
export function sourceOrder(order?: string[] | null, bound?: string | null) {
  return order ? [...order] : bound ? [BT_SOURCE, bound] : [BT_SOURCE]
}

/** 在分组确认框预览实际顺序。切换时保留顺位，不自动把旧范围扩大到原来源的全站。 */
export function bindingOrder(
  order: string[] | null | undefined,
  bound: string | null | undefined,
  target: string,
  unbind: boolean,
) {
  const saved = sourceOrder(order, bound)
  if (unbind) return saved.filter(id => id !== target)
  if (saved.includes(target)) return saved.filter(id => id !== bound || id === target)
  if (bound && saved.includes(bound)) return saved.map(id => (id === bound ? target : id))
  return [...saved, target]
}
