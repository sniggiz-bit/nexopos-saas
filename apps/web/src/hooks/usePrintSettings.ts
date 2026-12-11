import { useMemo, useSyncExternalStore } from 'react';
export type PrintFormat = '80mm' | '58mm' | 'A4';
interface PrintSettings {
    mode: 'automatic' | 'direct' | 'system';
    autoPrint: boolean; defaultFormat: PrintFormat; useWebSerial: boolean;
    directConnection: 'serial' | 'local'; serialBaudRate: number; columns80: 42 | 48; cutPaper: boolean;
}
const key = 'nexopos_print_settings';
const printerKey = 'nexopos_local_printer';
const event = 'nexopos:print-settings';
let fallback = '';
const emptySnapshot = JSON.stringify(['', '']);
const getSnapshot = () => { try { return JSON.stringify([localStorage.getItem(key) || '', localStorage.getItem(printerKey) || '']); } catch { return JSON.stringify([fallback, '']); } };
function readSettings(snapshot: string): PrintSettings {
    let saved: any = {}; let paired = false;
    try {
        const [raw, printerRaw] = JSON.parse(snapshot);
        try { saved = JSON.parse(raw) || {}; } catch { /* Invalid preferences use defaults. */ }
        try {
            const printer = JSON.parse(printerRaw);
            paired = typeof printer?.token === 'string' && /^[a-f0-9]{64}$/.test(printer.token) && typeof printer.printer === 'string' && !!printer.printer.trim() && printer.printer.length <= 256;
        } catch { /* Only a complete previous pairing can restore Direct. */ }
    } catch { /* Use defaults for invalid snapshots. */ }
    const mode = ['direct', 'system', 'automatic'].includes(saved.mode) ? saved.mode
        : saved.useWebSerial === false && saved.autoPrint === false ? 'system' : 'automatic';
    const direct = mode === 'direct' || (mode === 'automatic' && (saved.useWebSerial === true || paired));
    // A saved A4 format must never silently turn a direct printer into system printing.
    const format: PrintFormat = ['80mm', '58mm', 'A4'].includes(saved.defaultFormat) && !(direct && saved.defaultFormat === 'A4') ? saved.defaultFormat : '80mm';
    return {
        mode, autoPrint: direct || saved.autoPrint === true, useWebSerial: direct,
        defaultFormat: format, directConnection: mode === 'automatic' && paired && saved.useWebSerial !== true ? 'local' : saved.directConnection === 'serial' ? 'serial' : 'local',
        serialBaudRate: [9600, 19200, 38400, 57600, 115200].includes(saved.serialBaudRate) ? saved.serialBaudRate : 9600,
        columns80: saved.columns80 === 42 ? 42 : 48, cutPaper: saved.cutPaper !== false,
    };
}
const subscribe = (listener: () => void) => {
    const onStorage = (e: StorageEvent) => { if (e.key === key || e.key === printerKey || e.key === null) listener(); };
    window.addEventListener('storage', onStorage); window.addEventListener(event, listener);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(event, listener); };
};
function update(patch: Partial<PrintSettings>) {
    fallback = JSON.stringify({ ...readSettings(getSnapshot()), ...patch });
    try { localStorage.setItem(key, fallback); } catch { /* Keep settings for this session. */ }
    window.dispatchEvent(new Event(event));
}
export function usePrintSettings() {
    const raw = useSyncExternalStore(subscribe, getSnapshot, () => emptySnapshot);
    const settings = useMemo(() => readSettings(raw), [raw]);
    return { ...settings,
        setAutoPrint: (autoPrint: boolean) => update({ autoPrint }),
        setDefaultFormat: (defaultFormat: PrintFormat) => update({ defaultFormat }),
        setUseWebSerial: (useWebSerial: boolean) => update({ useWebSerial, mode: useWebSerial ? 'direct' : 'system', autoPrint: useWebSerial }),
        setDirectConnection: (directConnection: 'serial' | 'local') => update({ directConnection }),
        setSerialBaudRate: (serialBaudRate: number) => update({ serialBaudRate }),
        setColumns80: (columns80: 42 | 48) => update({ columns80 }),
        setCutPaper: (cutPaper: boolean) => update({ cutPaper }),
    };
}
