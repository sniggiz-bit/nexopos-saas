import { localPrinter, LocalPrintError } from '@/utils/localPrinter';
import { sendSaleToPrinter, SilentPrintError } from '@/utils/silentSalePrint';
import { DirectPrintWriteError, serialPrinter } from '@/utils/serialPrinter';
import React from 'react';
import { getDtePrintData, openDtePdf } from '@/api/dte-config';
import { renderToString } from 'react-dom/server';
import { Sale } from '@/api/sales';
import { Ticket80mm } from './Ticket80mm';
import { Ticket58mm } from './Ticket58mm';
import { InvoiceA4 } from './InvoiceA4';
import { printThroughIframe } from '@/utils/print';
import { PrintFormat } from '@/hooks/usePrintSettings';
import { Tenant } from '@nexopos/shared';
import type { ThermalOptions } from '@/utils/thermalLayout';

interface ReceiptRendererProps {
    sale: Sale;
    format: PrintFormat;
    tenant?: Tenant | null;
}

export const ReceiptRenderer: React.FC<ReceiptRendererProps> = ({ sale, format, tenant }) => {
    switch (format) {
        case '80mm':
            return <Ticket80mm sale={sale} tenant={tenant ?? undefined} />;
        case '58mm':
            return <Ticket58mm sale={sale} tenantName={tenant?.name} tenant={tenant || undefined} />;
        case 'A4':
            return <InvoiceA4 sale={sale} />;
        default:
            return <Ticket80mm sale={sale} tenant={tenant ?? undefined} />;
    }
};

/**
 * Retorna true si la URL apunta a un PDF verificado del sistema (no es un mock).
 */
export function isRealDtePdf(url?: string | null): boolean {
    if (!url) return false;
    if (url.includes('ejemplo-mock')) return false;
    return /^\/api\/sales\/[a-zA-Z0-9-]+\/dte\/pdf$/.test(url);
}

/**
 * Acción de impresión principal del POS.
 *
 * Comportamiento:
 * En modo directo envía el comprobante o la boleta con timbre al puerto conectado.
 * Los errores nunca cambian automáticamente al diálogo del sistema.
 * El cobro automático siempre usa envío directo, incluso con preferencias antiguas.
 * El PDF o el diálogo HTML quedan disponibles para la impresión manual del sistema.
 */
export async function printSaleAction(
    sale: Sale,
    format: PrintFormat,
    tenant?: Tenant | null,
    useWebSerial?: boolean,
    printBytes?: (data: Uint8Array) => Promise<boolean>,
    options: ThermalOptions & { connection?: 'serial' | 'local'; automatic?: boolean } = {},
): Promise<void> {
    if (useWebSerial || options.automatic) {
        const directFormat = options.automatic && format === 'A4' ? '80mm' : format;
        if (directFormat === 'A4') throw new SilentPrintError('Venta guardada. La impresión directa requiere papel de 58 mm u 80 mm. Selecciona un formato térmico y pulsa Reimprimir.');
        if (!printBytes) throw new SilentPrintError('Venta guardada. Vincula una impresora directa y pulsa Reimprimir.');
        if (options.automatic && options.connection === 'local' && localPrinter.getSnapshot().status !== 'connected') await localPrinter.connect();
        await sendSaleToPrinter(sale, directFormat, tenant, options, { isReady: () => (options.connection === 'local' ? localPrinter : serialPrinter).getSnapshot().status === 'connected', write: printBytes }, getDtePrintData);
        return;
    }
    if (sale.dteVerifiedAt && sale.dteProviderId && isRealDtePdf(sale.dtePdfUrl)) {
        await openDtePdf('/sales/' + sale.id + '/dte/pdf', format);
        return;
    }

    // ── 3. Fallback: renderizar ticket HTML y usar diálogo del SO ──
    let html = '';
    try {
        if (format === '80mm') {
            html = renderToString(<Ticket80mm sale={sale} tenant={tenant ?? undefined} />);
        } else if (format === '58mm') {
            html = renderToString(<Ticket58mm sale={sale} tenantName={tenant?.name} tenant={tenant || undefined} />);
        } else if (format === 'A4') {
            html = renderToString(<InvoiceA4 sale={sale} />);
        }
    } catch (e) {
        console.error('[PrintSaleAction] Error rendering receipt to string:', e);
        return;
    }

    if (!html) return;

    const fullHtml = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Ticket ${sale.id}</title>
    <style>body { margin: 0; padding: 0; background: #fff; }</style>
  </head>
  <body>${html}</body>
</html>`;

    await printThroughIframe(fullHtml);
}

export function printSaleErrorMessage(error: unknown): string {
    return error instanceof DirectPrintWriteError || error instanceof LocalPrintError || error instanceof SilentPrintError ? error.message : 'Venta guardada. No se pudo abrir el comprobante. Puedes volver a abrirlo desde Ventas.';
}
