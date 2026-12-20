/** ISO 6166 check: two letters, nine alphanumerics, one check digit (Luhn over letters as numbers). */
export function isValidIsin(raw: string): boolean {
  const isin = raw.trim().toUpperCase()
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return false
  const digits = [...isin.slice(0, 11)].map((c) => parseInt(c, 36).toString()).join('')
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 0) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return (10 - (sum % 10)) % 10 === Number(isin[11])
}
