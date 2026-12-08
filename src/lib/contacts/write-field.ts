import type { SupabaseClient } from '@supabase/supabase-js'

export const WRITABLE_CONTACT_COLUMNS = ['name', 'email', 'company'] as const

/**
 * Write one contact field for the automations engine and the AI tools.
 * `field` is a built-in column or `custom:<custom_field_id>`. The caller
 * guarantees `contactId` belongs to `accountId`; the service-role client
 * bypasses RLS, so the custom field is checked here.
 */
export async function writeContactField(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; field: string; value: string },
): Promise<{ writable: boolean; error: string | null }> {
  const { accountId, contactId, field, value } = args
  const refused = { writable: false, error: null }

  if (field.startsWith('custom:')) {
    const customFieldId = field.slice('custom:'.length)
    if (!customFieldId) return refused
    const { data: owned } = await db
      .from('custom_fields')
      .select('id')
      .eq('id', customFieldId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!owned) return refused
    // Upsert on UNIQUE(contact_id, custom_field_id): overwrite, never duplicate.
    const result = await db
      .from('contact_custom_values')
      .upsert(
        { contact_id: contactId, custom_field_id: customFieldId, value },
        { onConflict: 'contact_id,custom_field_id' },
      )
    return { writable: true, error: result?.error?.message ?? null }
  }

  if (!(WRITABLE_CONTACT_COLUMNS as readonly string[]).includes(field)) return refused
  const result = await db
    .from('contacts')
    .update({ [field]: value, updated_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('account_id', accountId)
  return { writable: true, error: result?.error?.message ?? null }
}
