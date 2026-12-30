/**
 * VeriFactu (Real Decreto 1007/2023 y Orden HAC/1177/2024).
 *
 * Implementado:
 *  - Huella (hash) SHA-256 encadenada de cada registro de alta según la especificación de la AEAT.
 *  - URL del código QR tributario.
 *  - Generación del XML RegistroAlta (SuministroLR) para su envío.
 *  - Cliente SOAP con certificado electrónico (mTLS) para remitir los registros a la AEAT.
 *
 * El envío requiere configurar VERIFACTU_CERT_PATH / VERIFACTU_CERT_PASSWORD y validar el
 * software en el entorno de pruebas de la AEAT antes de usarlo en producción (docs/INTEGRACIONES.md).
 */
import fs from 'node:fs';
import https from 'node:https';
import { env } from '../config/env.js';
import { sha256 } from './crypto.js';
import type { CompanySettings, Invoice, InvoiceLine } from '../generated/prisma/client.js';
import { calculateTotals } from './money.js';

export const QR_BASE = {
  pruebas: 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR',
  produccion: 'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR',
};

const SOAP_ENDPOINT = {
  pruebas: 'https://prewww1.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
  produccion: 'https://www1.agenciatributaria.gob.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
};

const NS_LR = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroLR.xsd';
const NS_INFO = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd';

/** Fecha dd-mm-aaaa en hora peninsular. */
export function aeatDate(d: Date): string {
  const p = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  return `${get('day')}-${get('month')}-${get('year')}`;
}

/** Fecha-hora ISO 8601 con huso horario (p. ej. 2026-01-15T10:20:30+01:00). */
export function aeatTimestamp(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'longOffset',
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  const offset = get('timeZoneName').replace('GMT', '') || '+00:00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}:${get('second')}${offset}`;
}

export const amount = (n: number) => n.toFixed(2);

export function invoiceTypeCode(type: Invoice['type'], rectifiedType?: Invoice['type'] | null): string {
  if (type === 'SIMPLIFICADA') return 'F2';
  if (type === 'RECTIFICATIVA') return rectifiedType === 'SIMPLIFICADA' ? 'R5' : 'R4';
  return 'F1';
}

/** Huella del registro de alta (SHA-256, hexadecimal en mayúsculas). */
export function registroAltaHash(f: {
  issuerNif: string;
  number: string;
  issueDate: Date;
  typeCode: string;
  taxTotal: number;
  total: number;
  previousHash: string | null;
  generatedAt: string;
}): string {
  const chain = [
    `IDEmisorFactura=${f.issuerNif.trim()}`,
    `NumSerieFactura=${f.number.trim()}`,
    `FechaExpedicionFactura=${aeatDate(f.issueDate)}`,
    `TipoFactura=${f.typeCode}`,
    `CuotaTotal=${amount(f.taxTotal)}`,
    `ImporteTotal=${amount(f.total)}`,
    `Huella=${f.previousHash ?? ''}`,
    `FechaHoraHusoGenRegistro=${f.generatedAt}`,
  ].join('&');
  return sha256(chain).toUpperCase();
}

export function qrUrl(issuerNif: string, number: string, issueDate: Date, total: number) {
  const params = new URLSearchParams({ nif: issuerNif, numserie: number, fecha: aeatDate(issueDate), importe: amount(total) });
  return `${QR_BASE[env.VERIFACTU_ENVIRONMENT]}?${params.toString()}`;
}

const x = (s: string | null | undefined) => (s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

type InvoiceForXml = Invoice & { lines: InvoiceLine[]; rectifiedInvoice?: Invoice | null };

/** XML de un RegistroAlta (sin envoltorio SOAP). */
export function registroAltaXml(inv: InvoiceForXml, company: CompanySettings, previous: Invoice | null): string {
  const totals = calculateTotals(
    inv.lines.map((l) => ({ quantity: l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), discountPct: l.discountPct.toNumber(), taxRate: l.taxRate.toNumber() })),
    inv.globalDiscountPct.toNumber(),
  );
  const desglose = totals.breakdown
    .map((b) =>
      b.rate === 0
        ? `<sum1:DetalleDesglose><sum1:ClaveRegimen>01</sum1:ClaveRegimen><sum1:OperacionExenta>E1</sum1:OperacionExenta><sum1:BaseImponibleOimporteNoSujeto>${amount(b.base)}</sum1:BaseImponibleOimporteNoSujeto></sum1:DetalleDesglose>`
        : `<sum1:DetalleDesglose><sum1:ClaveRegimen>01</sum1:ClaveRegimen><sum1:CalificacionOperacion>S1</sum1:CalificacionOperacion><sum1:TipoImpositivo>${amount(b.rate)}</sum1:TipoImpositivo><sum1:BaseImponibleOimporteNoSujeto>${amount(b.base)}</sum1:BaseImponibleOimporteNoSujeto><sum1:CuotaRepercutida>${amount(b.tax)}</sum1:CuotaRepercutida></sum1:DetalleDesglose>`,
    )
    .join('');
  const rect =
    inv.type === 'RECTIFICATIVA' && inv.rectifiedInvoice
      ? `<sum1:TipoRectificativa>I</sum1:TipoRectificativa><sum1:FacturasRectificadas><sum1:IDFacturaRectificada><sum1:IDEmisorFactura>${x(company.taxId)}</sum1:IDEmisorFactura><sum1:NumSerieFactura>${x(inv.rectifiedInvoice.number)}</sum1:NumSerieFactura><sum1:FechaExpedicionFactura>${aeatDate(inv.rectifiedInvoice.issueDate!)}</sum1:FechaExpedicionFactura></sum1:IDFacturaRectificada></sum1:FacturasRectificadas>`
      : '';
  const dest =
    inv.type !== 'SIMPLIFICADA' && inv.customerTaxId
      ? `<sum1:Destinatarios><sum1:IDDestinatario><sum1:NombreRazon>${x(inv.customerName)}</sum1:NombreRazon><sum1:NIF>${x(inv.customerTaxId)}</sum1:NIF></sum1:IDDestinatario></sum1:Destinatarios>`
      : '';
  const chain = previous
    ? `<sum1:RegistroAnterior><sum1:IDEmisorFactura>${x(company.taxId)}</sum1:IDEmisorFactura><sum1:NumSerieFactura>${x(previous.number)}</sum1:NumSerieFactura><sum1:FechaExpedicionFactura>${aeatDate(previous.issueDate!)}</sum1:FechaExpedicionFactura><sum1:Huella>${previous.vfHash}</sum1:Huella></sum1:RegistroAnterior>`
    : '<sum1:PrimerRegistro>S</sum1:PrimerRegistro>';
  return `<sum1:RegistroAlta>
<sum1:IDVersion>1.0</sum1:IDVersion>
<sum1:IDFactura><sum1:IDEmisorFactura>${x(company.taxId)}</sum1:IDEmisorFactura><sum1:NumSerieFactura>${x(inv.number)}</sum1:NumSerieFactura><sum1:FechaExpedicionFactura>${aeatDate(inv.issueDate!)}</sum1:FechaExpedicionFactura></sum1:IDFactura>
<sum1:NombreRazonEmisor>${x(company.legalName)}</sum1:NombreRazonEmisor>
<sum1:TipoFactura>${inv.vfInvoiceTypeCode}</sum1:TipoFactura>${rect}
<sum1:DescripcionOperacion>Servicios de reparación y asistencia técnica</sum1:DescripcionOperacion>${dest}
<sum1:Desglose>${desglose}</sum1:Desglose>
<sum1:CuotaTotal>${amount(inv.taxTotal.toNumber())}</sum1:CuotaTotal>
<sum1:ImporteTotal>${amount(inv.total.toNumber())}</sum1:ImporteTotal>
<sum1:Encadenamiento>${chain}</sum1:Encadenamiento>
<sum1:SistemaInformatico><sum1:NombreRazon>${x(env.VERIFACTU_PRODUCER_NAME ?? company.legalName)}</sum1:NombreRazon><sum1:NIF>${x(env.VERIFACTU_PRODUCER_NIF ?? company.taxId)}</sum1:NIF><sum1:NombreSistemaInformatico>${x(env.VERIFACTU_SOFTWARE_NAME)}</sum1:NombreSistemaInformatico><sum1:IdSistemaInformatico>${x(env.VERIFACTU_SOFTWARE_ID)}</sum1:IdSistemaInformatico><sum1:Version>${x(env.VERIFACTU_SOFTWARE_VERSION)}</sum1:Version><sum1:NumeroInstalacion>${x(env.VERIFACTU_INSTALLATION_NUMBER)}</sum1:NumeroInstalacion><sum1:TipoUsoPosibleSoloVerifactu>S</sum1:TipoUsoPosibleSoloVerifactu><sum1:TipoUsoPosibleMultiOT>N</sum1:TipoUsoPosibleMultiOT><sum1:IndicadorMultiplesOT>N</sum1:IndicadorMultiplesOT></sum1:SistemaInformatico>
<sum1:FechaHoraHusoGenRegistro>${inv.vfGeneratedAt}</sum1:FechaHoraHusoGenRegistro>
<sum1:TipoHuella>01</sum1:TipoHuella>
<sum1:Huella>${inv.vfHash}</sum1:Huella>
</sum1:RegistroAlta>`;
}

export function soapEnvelope(company: CompanySettings, registros: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sum="${NS_LR}" xmlns:sum1="${NS_INFO}">
<soapenv:Header/>
<soapenv:Body>
<sum:RegFactuSistemaFacturacion>
<sum:Cabecera><sum1:ObligadoEmision><sum1:NombreRazon>${x(company.legalName)}</sum1:NombreRazon><sum1:NIF>${x(company.taxId)}</sum1:NIF></sum1:ObligadoEmision></sum:Cabecera>
${registros.map((r) => `<sum:RegistroFactura>${r}</sum:RegistroFactura>`).join('\n')}
</sum:RegFactuSistemaFacturacion>
</soapenv:Body>
</soapenv:Envelope>`;
}

export const verifactuSubmissionConfigured = () => Boolean(env.VERIFACTU_CERT_PATH && fs.existsSync(env.VERIFACTU_CERT_PATH));

/** Envía el lote a la AEAT con el certificado configurado y devuelve la respuesta en bruto. */
export function submitSoap(xml: string): Promise<{ status: number; body: string }> {
  if (!verifactuSubmissionConfigured()) return Promise.reject(new Error('Certificado VeriFactu no configurado (VERIFACTU_CERT_PATH)'));
  const url = new URL(SOAP_ENDPOINT[env.VERIFACTU_ENVIRONMENT]);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method: 'POST',
        hostname: url.hostname,
        path: url.pathname,
        pfx: fs.readFileSync(env.VERIFACTU_CERT_PATH!),
        passphrase: env.VERIFACTU_CERT_PASSWORD,
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '' },
        timeout: 60_000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado con la AEAT')));
    req.write(xml);
    req.end();
  });
}

/** Extrae el estado de cada registro de la respuesta de la AEAT. */
export function parseSubmissionResponse(body: string) {
  const lines = [...body.matchAll(/<[\w:]*RespuestaLinea>([\s\S]*?)<\/[\w:]*RespuestaLinea>/g)].map((m) => {
    const block = m[1]!;
    const get = (tag: string) => new RegExp(`<[\\w:]*${tag}>([^<]*)<`).exec(block)?.[1] ?? null;
    return { number: get('NumSerieFactura'), state: get('EstadoRegistro'), errorCode: get('CodigoErrorRegistro'), error: get('DescripcionErrorRegistro') };
  });
  const csv = /<[\w:]*CSV>([^<]*)</.exec(body)?.[1] ?? null;
  const status = /<[\w:]*EstadoEnvio>([^<]*)</.exec(body)?.[1] ?? null;
  return { status, csv, lines };
}
