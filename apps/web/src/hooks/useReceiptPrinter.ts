import { useCallback, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import type { Sale } from '@/api/sales';
import type { Tenant } from '@nexopos/shared';
import type { PrintFormat } from './usePrintSettings';
import { printSaleAction, printSaleErrorMessage } from '@/components/pos/receipts/ReceiptRenderer';
export function useReceiptPrinter(format: PrintFormat, tenant: Tenant | null | undefined, direct: boolean, printBytes: (bytes: Uint8Array) => Promise<boolean>, columns80: 42 | 48, cutPaper: boolean, connection: 'serial' | 'local' = 'serial') {
    const jobId = useRef(0);
    const [status, setStatus] = useState<'idle' | 'printing' | 'sent' | 'failed'>('idle');
    const [sentDirect, setSentDirect] = useState(direct);
    const print = useCallback(async (sale: Sale, intent: 'manual' | 'automatic' = 'manual') => {
        const job = ++jobId.current;
        setStatus('printing');
        setSentDirect(direct || intent === 'automatic');
        try { await printSaleAction(sale, format, tenant, direct, printBytes, { columns80, cutPaper, connection, automatic: intent === 'automatic' }); if (job === jobId.current) setStatus('sent'); return true; }
        catch (error) { if (job === jobId.current) setStatus('failed'); toast.error(printSaleErrorMessage(error)); return false; }
    }, [format, tenant, direct, printBytes, columns80, cutPaper, connection]);
    const reset = useCallback(() => { jobId.current++; setStatus('idle'); }, []);
    const description = status === 'printing' ? sentDirect ? 'Enviando a la impresora...' : 'Preparando comprobante...'
        : status === 'failed' ? 'Venta guardada. Impresión pendiente.' : status === 'sent' ? sentDirect ? 'Enviado a la impresora' : 'Comprobante preparado' : 'Procesada correctamente';
    return { status, print, reset, description };
}
