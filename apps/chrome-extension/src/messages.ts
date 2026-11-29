export function pageRequest(
  value: unknown,
): 'openPanel' | 'pageSettings' | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== 1 ||
    !('type' in value)
  )
    return;
  if (value.type === 'openPanel' || value.type === 'pageSettings')
    return value.type;
}
