/** Normaliza un identificador fiscal: mayúsculas, sin espacios ni guiones. */
export const normalizeTaxId = (v: string) => v.toUpperCase().replace(/[\s.\-]/g, '');

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

/**
 * Valida DNI, NIE y CIF españoles.
 * Devuelve null si el formato no es español (pasaportes, NIF extranjeros...), true/false si lo es.
 */
export function validateSpanishTaxId(raw: string): boolean | null {
  const v = normalizeTaxId(raw);
  if (/^\d{8}[A-Z]$/.test(v)) return DNI_LETTERS[Number(v.slice(0, 8)) % 23] === v[8];
  if (/^[XYZ]\d{7}[A-Z]$/.test(v)) {
    const num = { X: '0', Y: '1', Z: '2' }[v[0] as 'X' | 'Y' | 'Z'] + v.slice(1, 8);
    return DNI_LETTERS[Number(num) % 23] === v[8];
  }
  if (/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(v)) {
    const digits = v.slice(1, 8);
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      let n = Number(digits[i]);
      if (i % 2 === 0) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
    }
    const control = (10 - (sum % 10)) % 10;
    const last = v[8]!;
    const letter = 'JABCDEFGHI'[control]!;
    if ('PQRSNW'.includes(v[0]!)) return last === letter;
    if ('ABEH'.includes(v[0]!)) return last === String(control);
    return last === String(control) || last === letter;
  }
  return null;
}
