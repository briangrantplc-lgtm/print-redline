/** YYYY-MM-DD of the Monday that starts this date's week, moved by whole weeks. */
export function monday(date: string, weeks = 0): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + weeks * 7)
  return d.toISOString().slice(0, 10)
}
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
