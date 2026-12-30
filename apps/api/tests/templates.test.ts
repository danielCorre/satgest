import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../src/modules/notifications/default-templates.js';
import { renderTemplate, TEMPLATE_VARIABLES } from '../src/modules/notifications/service.js';

const base = { cliente_nombre: 'Ana', empresa_nombre: 'SAT Pruebas', empresa_telefono: '910000000', presupuesto_numero: 'PRE-2026-00001', presupuesto_total: '60,50 €', presupuesto_validez: '14/01/2027' };

describe('motor de plantillas', () => {
  it('sustituye variables y deja vacías las desconocidas', () => {
    expect(renderTemplate('Hola {{ cliente_nombre }}{{nada}}.', { cliente_nombre: 'Ana' })).toBe('Hola Ana.');
  });

  it('muestra u oculta secciones según la variable', () => {
    const t = 'A{{#x}} con {{x}}{{/x}}{{^x}} sin x{{/x}}.';
    expect(renderTemplate(t, { x: '1' })).toBe('A con 1.');
    expect(renderTemplate(t, { x: '' })).toBe('A sin x.');
    expect(renderTemplate(t, {})).toBe('A sin x.');
    expect(renderTemplate('{{#a}}[{{#b}}{{b}}{{/b}}]{{/a}}', { a: 's', b: 'n' })).toBe('[n]');
  });

  it('las plantillas por defecto solo usan variables existentes', () => {
    const known = new Set<string>(TEMPLATE_VARIABLES);
    for (const channels of Object.values(DEFAULT_TEMPLATES)) {
      for (const tpl of Object.values(channels)) {
        for (const m of `${tpl.subject ?? ''} ${tpl.body}`.matchAll(/\{\{[#^/]?\s*(\w+)\s*\}\}/g)) expect(known, m[1]).toContain(m[1]);
      }
    }
  });
});

describe('presupuesto enviado (plantilla por defecto)', () => {
  const tpl = DEFAULT_TEMPLATES.PRESUPUESTO_ENVIADO.EMAIL;

  it('con reparación: orden, equipo y enlace de seguimiento', () => {
    const vars = { ...base, ticket_numero: 'SAT-2026-00007', equipo: 'Lenovo T14', enlace_seguimiento: 'https://sat.example.com/seguimiento?n=1' };
    expect(renderTemplate(tpl.subject!, vars)).toBe('Presupuesto PRE-2026-00001 · Orden SAT-2026-00007');
    const body = renderTemplate(tpl.body, vars);
    expect(body).toContain('para la reparación de su equipo Lenovo T14.');
    expect(body).toContain('Puede aceptarlo o rechazarlo directamente en:\nhttps://sat.example.com/seguimiento?n=1');
  });

  it('sin reparación ni portal: sin huecos y con instrucciones alternativas', () => {
    const subject = renderTemplate(tpl.subject!, base);
    const body = renderTemplate(tpl.body, base);
    expect(subject).toBe('Presupuesto PRE-2026-00001');
    expect(body).toContain('(IVA incluido).');
    expect(body).not.toMatch(/su equipo \.|Orden\s*$|en:\n\n/);
    expect(body).toContain('responda a este correo o llámenos');
  });
});
