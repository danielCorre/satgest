import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../src/lib/crypto.js';
import { calculateTotals } from '../src/lib/money.js';
import { validateSpanishTaxId } from '../src/lib/validators.js';

describe('calculateTotals (importes en céntimos)', () => {
  it('suma bases, aplica descuento por línea e IVA por tipo', () => {
    const t = calculateTotals([
      { quantity: 1.5, unitPrice: 35, taxRate: 21 },
      { quantity: 1, unitPrice: 89.9, discountPct: 10, taxRate: 21 },
    ]);
    expect(t.taxBase).toBe(133.41);
    expect(t.taxTotal).toBe(28.02);
    expect(t.total).toBe(161.43);
    expect(t.discountTotal).toBe(8.99);
  });

  it('no arrastra errores de coma flotante (0,1 + 0,2)', () => {
    const t = calculateTotals([
      { quantity: 1, unitPrice: 0.1, taxRate: 0 },
      { quantity: 1, unitPrice: 0.2, taxRate: 0 },
    ]);
    expect(t.total).toBe(0.3);
  });

  it('desglosa varios tipos de IVA y aplica el descuento global', () => {
    const t = calculateTotals(
      [
        { quantity: 2, unitPrice: 50, taxRate: 21 },
        { quantity: 1, unitPrice: 10, taxRate: 10 },
      ],
      10,
    );
    expect(t.breakdown).toEqual([
      { rate: 21, base: 90, tax: 18.9 },
      { rate: 10, base: 9, tax: 0.9 },
    ]);
    expect(t.total).toBe(118.8);
  });

  it('redondea medio céntimo alejándose de cero, también en negativos (abonos)', () => {
    expect(calculateTotals([{ quantity: 1, unitPrice: 0.05, taxRate: 10 }]).taxTotal).toBe(0.01);
    const credit = calculateTotals([{ quantity: -1, unitPrice: 0.05, taxRate: 10 }]);
    expect(credit.taxTotal).toBe(-0.01);
    expect(credit.total).toBe(-0.06);
  });
});

describe('validateSpanishTaxId', () => {
  it.each([
    ['12345678Z', true],
    ['12345678A', false],
    ['X1234567L', true],
    ['B12345674', true],
    ['B12345675', false],
    ['P2807900B', true],
    ['P2807900C', false],
    ['AB1234567', null],
  ])('%s → %s', (v, expected) => expect(validateSpanishTaxId(v)).toBe(expected));
});

describe('cifrado de datos sensibles', () => {
  it('cifra con AES-256-GCM, con IV aleatorio, y descifra', () => {
    const a = encrypt('PIN 1234');
    const b = encrypt('PIN 1234');
    expect(a).not.toContain('1234');
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe('PIN 1234');
  });

  it('detecta la manipulación del texto cifrado', () => {
    const c = encrypt('secreto');
    const tampered = c.slice(0, -4) + (c.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(() => decrypt(tampered)).toThrow();
  });
});
