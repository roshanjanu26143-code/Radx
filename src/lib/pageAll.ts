type Page<T> = PromiseLike<{ data: unknown; error: { message: string } | null }> & { __row?: T }

/** The API returns at most 1000 rows for one request, so read page after page. The query needs a stable order. */
export async function pageAll<T>(query: (from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999)
    if (error) throw new Error(error.message)
    const page = (data || []) as T[]
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}
