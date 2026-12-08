/** "campo: Cidade, valor: Natal", for the execution log and the test chat. */
export function formatToolInput(input: Record<string, unknown> | null | undefined): string {
  return Object.entries(input ?? {})
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');
}
