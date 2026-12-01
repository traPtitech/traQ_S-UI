type Result = { status?: unknown; errorMessage?: unknown; error?: unknown }

export const speakingPermissionErrors = (body: unknown): string[] => {
  const results =
    typeof body === 'object' && body !== null && 'results' in body
      ? body.results
      : body
  if (!Array.isArray(results)) return []
  return results
    .filter(
      (r): r is Result =>
        typeof r === 'object' && r !== null && r.status !== 'success'
    )
    .map(r => String(r.errorMessage ?? r.error ?? r.status))
}
