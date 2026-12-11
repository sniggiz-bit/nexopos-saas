import { useEffect, useSyncExternalStore } from 'react';
import { localPrinter } from '@/utils/localPrinter';
import { useWebSerialPrinter } from './useWebSerialPrinter';
import { usePrintSettings } from './usePrintSettings';
export function useDirectPrinter() {
    const serial = useWebSerialPrinter();
    const local = useSyncExternalStore(localPrinter.subscribe, localPrinter.getSnapshot, localPrinter.getSnapshot);
    const { mode, directConnection, setDirectConnection, setUseWebSerial, defaultFormat, setDefaultFormat } = usePrintSettings();
    useEffect(() => {
        const prefix = '#nexopos-printer=';
        if (!location.hash.startsWith(prefix)) return;
        const fragment = location.hash.slice(prefix.length);
        history.replaceState(history.state, '', location.pathname + location.search);
        try {
            const config = JSON.parse(decodeURIComponent(fragment));
            if (typeof config.token !== 'string' || !/^[a-f0-9]{64}$/.test(config.token) || typeof config.printer !== 'string' || !config.printer || config.printer.length > 256) return;
            setDirectConnection('local'); setUseWebSerial(true);
            if (defaultFormat === 'A4') setDefaultFormat('80mm');
            void localPrinter.pair(config).catch(() => undefined);
        } catch { /* Only an explicit local pairing is accepted. */ }
    }, [setDirectConnection, setUseWebSerial, defaultFormat, setDefaultFormat]);
    const paired = localPrinter.isPaired;
    useEffect(() => {
        // Restore legacy discovery only until a configured transport or an explicit mode is known.
        if (mode === 'system' || (directConnection !== 'local' && (mode !== 'automatic' || paired || serial.isConnected))) return;
        void localPrinter.initialize();
        const stop = localPrinter.startAutoReconnect();
        const reconnect = () => { void localPrinter.connect(true); };
        window.addEventListener('focus', reconnect);
        return () => { stop(); window.removeEventListener('focus', reconnect); };
    }, [directConnection, mode, paired, serial.isConnected]);
    useEffect(() => {
        if (mode !== 'automatic') return;
        if (directConnection === 'serial' && serial.isConnected) setUseWebSerial(true);
        else if (local.status === 'connected' && localPrinter.consumeAutoPairing()) {
            setDirectConnection('local'); setUseWebSerial(true);
        }
    }, [mode, directConnection, serial.isConnected, local.status, setDirectConnection, setUseWebSerial]);
    return directConnection === 'local'
        ? { ...local, connect: (_baudRate?: number) => localPrinter.connect(), cancelConnect: () => undefined, disconnect: localPrinter.disconnect, printBytes: localPrinter.printBytes, isConnected: local.status === 'connected', localError: local.error }
        : { ...serial, printers: [], printer: '', localError: local.error };
}
