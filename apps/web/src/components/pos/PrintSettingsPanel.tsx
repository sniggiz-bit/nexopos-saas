import { localPrinter, localPrinterSetupUrl, isVirtualPrinter } from '@/utils/localPrinter';
import { useId, useState } from 'react';
import { Printer, Usb, Monitor, CheckCircle2, AlertTriangle, RefreshCw, ChevronDown, X } from 'lucide-react';
import { useDirectPrinter } from '@/hooks/useDirectPrinter';
import { usePrintSettings } from '@/hooks/usePrintSettings';
import { Button } from '@/components/ui/button';
import { printThroughIframe } from '@/utils/print';
import { printerTestHtml } from '@/utils/printerTest';
import { generatePrinterTest } from './receipts/ReceiptToEscPos';

interface PrintSettingsPanelProps { compact?: boolean; onClose?: () => void }
export function PrintSettingsPanel({ compact = false, onClose }: PrintSettingsPanelProps) {
    const { status, error, localError, isConnected, isPrinting, connect, cancelConnect, disconnect, printBytes, printers, printer } = useDirectPrinter();
    const { autoPrint, setAutoPrint, defaultFormat, setDefaultFormat, useWebSerial, setUseWebSerial,
        serialBaudRate, setSerialBaudRate, columns80, setColumns80, cutPaper, setCutPaper, directConnection, setDirectConnection } = usePrintSettings();
    const [testResult, setTestResult] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);
    const [installRequested, setInstallRequested] = useState(false);
    const modeId = useId();
    const direct = useWebSerial;
    const prepareInstall = () => {
        setInstallRequested(true);
        setDirectConnection('local'); setUseWebSerial(true);
        if (defaultFormat === 'A4') setDefaultFormat('80mm');
    };
    const busy = testing || (direct && (isPrinting || status === 'connecting'));
    const useSystemPrinting = () => { setUseWebSerial(false); setTestResult(null); };
    const statusInfo = {
        connected: { label: directConnection === 'local' ? 'Conectado (Windows)' : 'Conectado (serial)', icon: CheckCircle2, color: 'text-emerald-500' },
        connecting: { label: 'Conectando...', icon: RefreshCw, color: 'text-amber-500' },
        unavailable: { label: 'No disponible', icon: AlertTriangle, color: 'text-amber-500' },
        disconnected: { label: 'Desconectado', icon: Usb, color: 'text-muted-foreground' },
        error: { label: 'Revisar conexión', icon: AlertTriangle, color: 'text-red-500' },
    };
    const connection = statusInfo[status]; const StatusIcon = connection.icon;
    const printTest = async () => {
        setTesting(true); setTestResult(null);
        try {
            if (direct) {
                if (defaultFormat === 'A4') throw new Error('Selecciona papel de 58 mm u 80 mm para imprimir directamente.');
                const sent = await printBytes(generatePrinterTest(defaultFormat, { columns80, cutPaper }));
                setTestResult(sent ? 'Prueba enviada al puerto. Comprueba el texto y el ancho en el papel.' : 'Conecta la impresora para enviar la prueba.');
            } else {
                await printThroughIframe(printerTestHtml(defaultFormat, { columns80 }));
                setTestResult('Prueba abierta. Elige la impresora en el diálogo del sistema.');
            }
        } catch (error) { setTestResult(error instanceof Error ? error.message : 'No se pudo enviar la prueba.'); }
        finally { setTesting(false); }
    };
    return <div className={'flex min-h-0 flex-1 flex-col ' + (compact ? '' : 'rounded-xl border border-border bg-background')}>
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
                <div className="rounded-lg bg-primary/10 p-2 text-primary"><Printer className="h-4 w-4" /></div>
                <div><h3 className="text-sm font-semibold">Configuración de impresión</h3><p className="text-[11px] text-muted-foreground">Se guarda en este navegador</p></div>
            </div>
            {onClose && <button type="button" onClick={onClose} aria-label="Cerrar configuración de impresión" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><X className="h-4 w-4" /></button>}
        </div>
        <div data-testid="print-settings-scroll" className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-foreground">Modo de impresión</legend>
                <div className="grid grid-cols-2 gap-2">
                    {[{ value: false, title: 'Sistema', detail: 'Cualquier marca y modelo', icon: Monitor }, { value: true, title: 'Directa', detail: 'Térmicas ESC/POS, sin diálogo', icon: Usb }].map(mode => <label key={mode.title} className="relative cursor-pointer">
                        <input type="radio" name={modeId} checked={direct === mode.value} onChange={() => { setUseWebSerial(mode.value); setTestResult(null); }} className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" />
                        <span className="flex h-full items-start gap-2 rounded-lg border border-border p-2.5 peer-checked:border-primary peer-checked:bg-primary/10 peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
                            <mode.icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><span><span className="block text-xs font-semibold">{mode.title}</span><span className="block text-[10px] leading-4 text-muted-foreground">{mode.detail}</span></span>
                        </span>
                    </label>)}
                </div>
            </fieldset>
            {!direct && <section aria-label="Impresión universal" className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
                <p className="text-sm font-semibold">Imprime con cualquier impresora instalada</p>
                <p className="text-xs leading-5 text-muted-foreground">No necesitas instalar el conector. Pulsa Imprimir prueba sin venta y elige tu impresora en la ventana de Windows. Funciona con cualquier marca y modelo con su controlador instalado.</p>
            </section>}

            {direct && directConnection === 'local' && <section aria-label="Instalar impresora" className="space-y-3 rounded-lg border border-primary/25 bg-primary/5 p-3">
                <div><p className="text-sm font-semibold">Conectar impresora térmica de Windows</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Para Windows 10 u 11 de 64 bits. Para impresión directa de térmicas ESC/POS. Si tu modelo usa otro lenguaje, elige Sistema.</p></div>
                {direct && directConnection === 'local' && isConnected ? <p role="status" className="text-xs font-medium text-emerald-600">Impresora lista: {printer}. Pulsa Imprimir prueba sin venta.</p> : <>
                    <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-muted-foreground"><li>Descarga y abre el instalador.</li><li>Vuelve a esta pestaña y pulsa Detectar impresora.</li><li>Pulsa Imprimir prueba sin venta.</li></ol>
                    <a href="/downloads/nexopos-print-installer.exe" download onClick={prepareInstall} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Printer className="h-4 w-4" />{installRequested ? 'Descargar instalador nuevamente' : 'Descargar e instalar impresora'}</a>
                    {installRequested && <p role="status" className="text-xs leading-5 text-muted-foreground">Abre el archivo descargado. Puedes mantener esta pestaña abierta: al terminar pulsa Detectar impresora. Confirma el certificado localhost de este equipo y autoriza el acceso local si se solicita.</p>}
                </>}
                <Button type="button" variant="outline" className="w-full" disabled={isPrinting || status === 'connecting'} onClick={() => { setDirectConnection('local'); setUseWebSerial(true); void localPrinter.connect(); }}><RefreshCw className="mr-2 h-4 w-4" />{status === 'connecting' ? 'Buscando conector...' : 'Ya lo instalé: Detectar impresora'}</Button>
                <ol aria-label="Estado de la conexión" className="space-y-1 text-xs text-muted-foreground"><li>1. Conector: {localPrinter.getSnapshot().connectorReady ? 'detectado en este equipo' : 'pendiente de detectar'}</li><li>2. Impresora: {printer || 'selecciona una impresora disponible'}</li><li>3. Prueba: imprime sin registrar una venta</li></ol>
                {localError && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{localError}</p>}
                <Button type="button" variant="outline" className="w-full" onClick={useSystemPrinting}>Usar Sistema: cualquier impresora</Button>
                <a href={localPrinterSetupUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-xs text-primary underline">Abrir diagnóstico del conector</a>
            </section>}
            <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-foreground">Formato de papel</legend>
                <div className="grid grid-cols-3 gap-2">
                    {(['80mm', '58mm', 'A4'] as const).map(format => <button key={format} type="button" disabled={direct && format === 'A4'} aria-pressed={defaultFormat === format} onClick={() => { setDefaultFormat(format); setTestResult(null); }} className={'h-9 rounded-lg border text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ' + (defaultFormat === format ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted')}>{format}</button>)}
                </div>
                {direct && <p className="text-[11px] text-muted-foreground">Directa imprime inmediatamente en papel térmico. Para A4 selecciona Sistema.</p>}
            </fieldset>
            {direct ? <ToggleRow label="Auto-imprimir al vender" description="Siempre activo en modo Directa" value={autoPrint} disabled onChange={setAutoPrint} /> : <p className="text-xs text-muted-foreground">Sistema se usa para impresión manual. Para imprimir automáticamente al cobrar, conecta la impresora directa.</p>}
            {direct ? <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
                <label className="block space-y-1 text-[11px]"><span className="block text-muted-foreground">Conexión directa</span><select aria-label="Conexión directa" disabled={busy} value={directConnection} onChange={e => setDirectConnection(e.target.value as 'serial' | 'local')} className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"><option value="local">Impresoras de Windows · USB, red o Bluetooth</option><option value="serial">Puerto serial / COM</option></select></label>
                <div className="flex items-center justify-between gap-2">
                    <span className={'inline-flex min-w-0 items-center gap-1.5 text-xs ' + connection.color}><StatusIcon className={'h-3.5 w-3.5 shrink-0 ' + (status === 'connecting' ? 'animate-spin' : '')} />{connection.label}</span>
                    {status !== 'unavailable' && <Button size="sm" variant="outline" className="h-8 shrink-0 text-xs" aria-label={status === 'connecting' && directConnection === 'serial' ? 'Cancelar conexión serial' : directConnection === 'local' ? isConnected ? 'Desconectar impresora instalada' : 'Conectar impresora instalada' : isConnected ? 'Desconectar impresora serial' : 'Conectar impresora serial'} disabled={isPrinting || testing || (status === 'connecting' && directConnection === 'local')} onClick={async () => { if (status === 'connecting') cancelConnect(); else if (isConnected) await disconnect(); else await connect(serialBaudRate); }}>{status === 'connecting' && directConnection === 'serial' ? 'Cancelar' : isConnected ? 'Desconectar' : 'Conectar'}</Button>}
                </div>
                {directConnection === 'local' ? <div className="space-y-2">
                    <p className="text-[11px] leading-4 text-muted-foreground">Usa una impresora térmica ESC/POS instalada en Windows, sin filtro de marca ni puerto COM.</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs"><a href={localPrinterSetupUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">Abrir conector local</a><a href="/downloads/nexopos-print-installer.exe" download onClick={prepareInstall} className="text-primary underline">Instalar o actualizar conector</a></div>
                    {printers.length > 0 && <label className="block space-y-1 text-[11px]"><span>Impresora instalada</span><select aria-label="Impresora instalada" value={printer} disabled={busy} onChange={e => void localPrinter.select(e.target.value)} className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"><option value="">Selecciona una impresora</option>{printers.map(p => <option key={p.name} value={p.name} disabled={p.offline || isVirtualPrinter(p)}>{p.name}{p.default ? ' · predeterminada' : ''}{p.offline ? ' · sin conexión' : ''}{isVirtualPrinter(p) ? ' · virtual (solo impresión manual)' : ''}</option>)}</select></label>}
                </div> : <p className="text-[11px] leading-4 text-muted-foreground">Requiere una impresora ESC/POS con puerto COM. Una impresora instalada en USB001 o similar usa la opción Impresoras de Windows.</p>}
                {status === 'unavailable' && <p role="status" className="text-xs text-amber-500">Este navegador no permite abrir puertos COM. Elige Impresoras de Windows para usar el conector local.</p>}
                {error && directConnection !== 'local' && status !== 'unavailable' && <p role="alert" className="text-xs text-red-500">{error}</p>}
                <details className="group border-t border-border pt-2">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Ajustes de la impresora<ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" /></summary>
                    <div className="mt-3 space-y-3">
                        <div className={'grid gap-3 ' + (defaultFormat === '80mm' ? 'grid-cols-2' : 'grid-cols-1')}>
                            {directConnection === 'serial' && <label className="space-y-1 text-[11px]"><span className="block text-muted-foreground">Velocidad serial</span><select aria-label="Velocidad serial" value={serialBaudRate} onChange={e => setSerialBaudRate(Number(e.target.value))} disabled={isConnected || busy} className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs">{[9600, 19200, 38400, 57600, 115200].map(rate => <option key={rate} value={rate}>{rate} baudios</option>)}</select></label>}
                            {defaultFormat === '80mm' && <label className="space-y-1 text-[11px]"><span className="block text-muted-foreground">Ancho de texto</span><select aria-label="Columnas para 80 mm" value={columns80} onChange={e => setColumns80(Number(e.target.value) as 42 | 48)} className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"><option value={48}>48 columnas</option><option value={42}>42 columnas</option></select></label>}
                        </div>
                        <ToggleRow label="Corte automático de papel" description="Para impresoras con cortador" value={cutPaper} onChange={setCutPaper} />
                    </div>
                </details>
            </div> : <div className="space-y-2 rounded-lg bg-muted/40 p-3">
                <p className="text-xs leading-5 text-muted-foreground">{defaultFormat === 'A4' ? 'A4 utiliza el diálogo de impresión del sistema.' : 'Elige una impresora instalada en el diálogo del sistema.'}</p>
                {localError && <p role="status" className="text-xs leading-5 text-amber-500">La impresora local no quedó lista: {localError}</p>}
            </div>}
            <p className="text-[11px] leading-4 text-muted-foreground">{direct ? 'Al confirmar el pago se imprime el comprobante o la boleta con su timbre, sin diálogos.' : 'Las boletas con timbre se abren desde su PDF.'}</p>
        </div>
        <div data-testid="print-settings-actions" className="shrink-0 space-y-2 border-t border-border bg-muted/20 px-4 py-3">
            <Button size="sm" className="h-9 w-full gap-2" disabled={busy || (direct && !isConnected)} onClick={printTest}><Printer className="h-3.5 w-3.5" />{testing ? 'Enviando prueba...' : 'Imprimir prueba sin venta'}</Button>
            <p role="status" className="text-center text-[11px] leading-4 text-muted-foreground">{testResult || (direct ? isConnected ? 'Imprime al confirmar el pago' : 'Conecta la impresora para probar' : 'No registra una venta ni emite documentos')}</p>
        </div>
    </div>;
}
function ToggleRow({ label, description, value, onChange, disabled = false }: { label: string; description: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
    return <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><p className="text-xs font-medium">{label}</p><p className="text-[11px] leading-4 text-muted-foreground">{description}</p></div>
        <button type="button" role="switch" disabled={disabled} aria-label={label} aria-checked={value} onClick={() => onChange(!value)} className={'inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ' + (value ? 'bg-primary' : 'bg-muted-foreground/40')}><span className={'h-4 w-4 rounded-full bg-white shadow-sm transition-transform ' + (value ? 'translate-x-4' : 'translate-x-0')} /></button>
    </div>;
}
