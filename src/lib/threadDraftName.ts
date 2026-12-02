export const getThreadDraftName = ({
  text,
  customName,
  fallback = '新しいスレッド'
}: {
  text: string
  customName?: string
  fallback?: string
}) => {
  const firstLine = (customName ?? text).split(/\r\n|[\r\n]/, 1)[0] ?? ''
  // DBで名前の重複を判定する範囲に合わせて、先頭191文字までに収める。
  return (
    Array.from(firstLine.trim()).slice(0, 191).join('').trimEnd() || fallback
  )
}
