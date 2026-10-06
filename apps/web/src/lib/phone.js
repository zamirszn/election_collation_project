// Nigerian numbers are usually typed as 0801 234 5678. Supabase Auth expects international format.
export function normalizePhone(input) {
  const raw = String(input ?? '').trim().replace(/[\s()-]/g, '')
  if (!raw) return ''
  if (raw.startsWith('+')) return raw
  if (/^0\d{10}$/.test(raw)) return `+234${raw.slice(1)}`
  if (/^234\d{10}$/.test(raw)) return `+${raw}`
  return raw
}
export const isValidPhone = (p) => /^\+\d{8,15}$/.test(p)
