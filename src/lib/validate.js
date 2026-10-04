const num = (v) => (v === '' || v == null ? NaN : Number(v))

// Live checks for the result form. Returns the derived total and plain-language problems.
export function validateResult({ accredited, valid, rejected, partyVotes, registered }, parties) {
  const a = num(accredited), v = num(valid), r = num(rejected)
  const total = Number.isFinite(v) && Number.isFinite(r) ? v + r : NaN
  const partySum = parties.reduce((s, p) => s + (num(partyVotes[p.id]) || 0), 0)
  const errors = []
  const missing = [accredited, valid, rejected].some((x) => x === '') || parties.some((p) => partyVotes[p.id] === '' || partyVotes[p.id] == null)
  const bad = [a, v, r, ...parties.map((p) => num(partyVotes[p.id]))].some((x) => Number.isFinite(x) && (x < 0 || !Number.isInteger(x)))
  if (bad) errors.push('Use whole numbers of 0 or more.')
  if (registered != null && a > registered) errors.push(`Accredited voters (${a}) cannot be more than registered voters (${registered}).`)
  if (Number.isFinite(total) && Number.isFinite(a) && total > a) errors.push(`Total votes cast (${total}) cannot be more than accredited voters (${a}).`)
  if (Number.isFinite(v) && partySum !== v) errors.push(`Party votes add up to ${partySum}, but valid votes is ${v}.`)
  return { total, partySum, errors, missing, ok: !missing && errors.length === 0 }
}
