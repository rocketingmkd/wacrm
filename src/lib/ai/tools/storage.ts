/** True when Supabase says the table isn't there, i.e. migration 082 was
 *  not applied yet: Postgres 42P01, or PostgREST's schema cache miss. */
export function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

export const NOT_INSTALLED_MESSAGE =
  'As ferramentas ainda não foram instaladas no banco (migração 082).'
