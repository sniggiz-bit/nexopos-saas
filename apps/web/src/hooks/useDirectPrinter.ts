import { useEffect, useSyncExternalStore } from 'react';
import { localPrinter } from '@/utils/localPrinter';
import { useWebSerialPrinter } from './useWebSerialPrinter';
import { usePrintSettings } from './usePrintSettings';
export function useDirectPrinter() {
    const serial = useWebSerialPrinter();
    const local = useSyncExternalStore(localPrinter.subscribe, localPrinter.getSnapshot, localPrinter.getSnapshot);
    const { directConnection, setDirectConnection, useWebSerial, setUseWebSerial, defaultFormat, setDefaultFormat } = usePrintSettings();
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
        // System printing never needs a local connection or local-network permission.
        if (!useWebSerial || directConnection !== 'local' || !paired) return;
        void localPrinter.initialize();
        const stop = localPrinter.startAutoReconnect();
        const reconnect = () => { void localPrinter.connect(true); };
        window.addEventListener('focus', reconnect);
        return () => { stop(); window.removeEventListener('focus', reconnect); };
    }, [directConnection, useWebSerial, paired]);
    return directConnection === 'local'
        ? { ...local, connect: (_baudRate?: number) => localPrinter.connect(), cancelConnect: () => undefined, disconnect: localPrinter.disconnect, printBytes: localPrinter.printBytes, isConnected: local.status === 'connected', localError: local.error }
        : { ...serial, printers: [], printer: '', localError: local.error };
}
