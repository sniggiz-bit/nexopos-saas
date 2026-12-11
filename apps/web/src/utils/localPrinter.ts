import type { WebSerialState } from './serialPrinter';
const base = 'https://127.0.0.1:18443';
const key = 'nexopos_local_printer';
function newJobId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
interface LocalConfig { token: string; printer: string }
export interface InstalledPrinter { name: string; port: string; offline: boolean; default?: boolean }
export function isVirtualPrinter(printer: InstalledPrinter): boolean {
    return /^(PORTPROMPT:|FILE:|SHRFAX:|XPSPORT:|ADOBEPDF)/i.test(printer.port || '') || /onenote/i.test(printer.port || '')
        || /(^|\\)(Microsoft Print to PDF|Microsoft XPS Document Writer|OneNote(?: for Windows 10)?|Fax|Adobe PDF|PDFCreator)$/i.test(printer.name);
}
export class LocalPrintError extends Error {
    readonly status?: number;
    constructor(message: string, status?: number) { super(message); this.status = status; }
}
export class LocalPrinter {
    private config: LocalConfig | null = null;
    private startupAttempted = false;
    private startupPromise: Promise<boolean> | null = null;
    private discoveryPromise: Promise<boolean> | null = null;
    private autoReconnectSubscribers = 0;
    private autoReconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private autoPairingPending = false;
    private reconnectPaused = false;
    private listeners = new Set<() => void>();
    private state: WebSerialState & { printers: InstalledPrinter[]; printer: string; connectorReady: boolean } = { status: 'disconnected', error: null, isPrinting: false, printers: [], printer: '', connectorReady: false };
    constructor() { try { this.config = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* The user can pair again. */ } }
    getSnapshot = () => this.state;
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    private update(patch: Partial<typeof this.state>) {
        this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener());
        if (patch.status === 'connected') this.scheduleAutoReconnect(30000, true);
        else if (patch.status === 'error' || patch.status === 'disconnected') this.scheduleAutoReconnect(5000, true);
    }
    private save() { try { localStorage.setItem(key, JSON.stringify(this.config)); } catch { /* Keep the pairing for this page. */ } }
    get isPaired() { return Boolean(this.config?.token); }
    consumeAutoPairing = () => { const pending = this.autoPairingPending; this.autoPairingPending = false; return pending; };
    startAutoReconnect = () => {
        this.autoReconnectSubscribers++;
        this.scheduleAutoReconnect(this.state.status === 'connected' ? 30000 : 5000);
        let stopped = false;
        return () => {
            if (stopped) return;
            stopped = true;
            this.autoReconnectSubscribers--;
            if (this.autoReconnectSubscribers === 0 && this.autoReconnectTimer) {
                clearTimeout(this.autoReconnectTimer); this.autoReconnectTimer = null;
            }
        };
    };
    private scheduleAutoReconnect(delay: number, replace = false) {
        if (replace && this.autoReconnectTimer) { clearTimeout(this.autoReconnectTimer); this.autoReconnectTimer = null; }
        if (this.autoReconnectTimer || this.autoReconnectSubscribers === 0 || this.reconnectPaused) return;
        this.autoReconnectTimer = setTimeout(async () => {
            this.autoReconnectTimer = null;
            if (this.autoReconnectSubscribers === 0 || this.reconnectPaused) return;
            if (!this.state.isPrinting && this.state.status !== 'connecting') await this.connect(true);
            this.scheduleAutoReconnect(this.state.status === 'connected' ? 30000 : 5000);
        }, delay);
    }
    private async loopbackPermission(): Promise<PermissionState | null> {
        try {
            if (typeof navigator === 'undefined' || !navigator.permissions) return null;
            return (await navigator.permissions.query({ name: 'loopback-network' as PermissionName })).state;
        } catch { return null; /* Unsupported browsers connect from the explicit Detect button. */ }
    }
    private async bootstrap() {
        const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch(base + '/bootstrap', { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal });
            const result = await response.json();
            this.update({ connectorReady: true });
            if (response.status === 503) throw new LocalPrintError('El conector está activo, pero Windows no pudo consultar sus impresoras. Revisa la cola de impresión de Windows.');
            if (!response.ok || result.ok !== true || typeof result.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token) || !Array.isArray(result.printers) || !result.printers.every((p: InstalledPrinter) => typeof p.name === 'string' && typeof p.offline === 'boolean' && (p.default === undefined || typeof p.default === 'boolean'))) {
                throw new LocalPrintError('El conector local no informó una configuración válida.');
            }
            return { token: result.token, printers: result.printers as InstalledPrinter[] };
        } catch (error) {
            if (error instanceof LocalPrintError) throw error;
            this.update({ connectorReady: false });
            if (await this.loopbackPermission() === 'denied') throw new LocalPrintError('El navegador bloqueó el acceso a este equipo. Permite el acceso local en los permisos del sitio y pulsa Detectar nuevamente, o utiliza Sistema.');
            throw new LocalPrintError('No se pudo acceder al conector de este equipo. Abre el conector local, permite el acceso a la red local si el navegador lo solicita y pulsa Detectar nuevamente. También puedes imprimir en modo Sistema.');
        } finally { clearTimeout(timer); }
    }
    private discover = (preferredPrinter = '') => {
        if (this.discoveryPromise) return this.discoveryPromise;
        this.update({ status: 'connecting', error: null });
        this.discoveryPromise = (async () => {
            try {
                const result = await this.bootstrap();
                const physical = result.printers.filter(p => !isVirtualPrinter(p));
                const printer = physical.find(p => p.name === preferredPrinter && !p.offline)
                    || physical.find(p => p.default && !p.offline)
                    || physical.find(p => !p.offline);
                this.config = { token: result.token, printer: printer?.name || '' }; this.save();
                this.update({ connectorReady: true, printers: result.printers });
                if (!printer) throw new LocalPrintError(physical.length ? 'El conector funciona, pero Windows informa que las impresoras están sin conexión. Enciende y conecta la impresora, revisa su estado en Windows y pulsa Detectar nuevamente.' : result.printers.length ? 'Solo hay impresoras virtuales disponibles. Conecta una impresora física para imprimir automáticamente sin ventanas.' : 'Conector detectado. No hay impresoras disponibles: instala o conecta tu impresora en Windows y vuelve a Detectar.');
                this.autoPairingPending = true;
                this.update({ connectorReady: true, printers: result.printers, printer: printer.name, status: 'connected', error: null });
                return true;
            } catch (error) {
                this.update({ status: 'error', error: error instanceof Error ? error.message : 'No se pudo detectar una impresora local.' });
                return false;
            }
        })().finally(() => { this.discoveryPromise = null; });
        return this.discoveryPromise;
    };
    initialize = () => {
        if (this.startupPromise) return this.startupPromise;
        if (this.startupAttempted) return Promise.resolve(false);
        this.startupAttempted = true;
        this.startupPromise = (async () => {
            await this.connect(true);
            return false;
        })().finally(() => { this.startupPromise = null; });
        return this.startupPromise;
    };
    private async request(path: string, body?: unknown) {
        if (!this.config?.token) throw new LocalPrintError('Abre el conector local para vincular este navegador con la impresora.');
        const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), body ? 35000 : 8000);
        try {
            const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + this.config.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
            const result = await response.json();
            this.update({ connectorReady: true });
            if (response.status === 401) throw new LocalPrintError('La vinculación local expiró.', response.status);
            if (!response.ok || result.ok !== true) throw new LocalPrintError(body ? 'No se confirmó el envío a Windows. Revisa el papel antes de reimprimir.' : 'El conector responde, pero no pudo consultar la impresora. Revisa su estado en Windows.', response.status);
            return result;
        } catch (error) {
            if (error instanceof LocalPrintError) throw error;
            throw new LocalPrintError(body ? 'No se confirmó el envío a Windows. Revisa el papel antes de reimprimir.' : 'No se pudo acceder al conector local. Ábrelo en este equipo y permite el acceso local si el navegador lo solicita.');
        } finally { clearTimeout(timer); }
    }
    pair = async (config: LocalConfig) => {
        if (!/^[a-f0-9]{64}$/.test(config.token) || typeof config.printer !== 'string' || !config.printer || config.printer.length > 256) throw new LocalPrintError('Vinculación local no válida.');
        this.config = config; this.save();
        this.update({ printer: config.printer, status: 'disconnected', error: null });
        // Returning from the connector is a navigation, not a permission-granting click.
        if (await this.loopbackPermission() === 'granted') await this.connect(true);
    };
    connect = async (automatic = false) => {
        if (automatic && await this.loopbackPermission() !== 'granted') return;
        if (this.state.isPrinting || this.state.status === 'connecting') return;
        this.reconnectPaused = false;
        if (!this.config?.token || !this.config.printer) { await this.discover(); return; }
        const preferredPrinter = this.config.printer;
        if (!automatic || this.state.status !== 'connected') this.update({ status: 'connecting', error: null });
        try {
            const result = await this.request('/printers');
            if (!Array.isArray(result.printers) || !result.printers.every((p: InstalledPrinter) => typeof p.name === 'string' && typeof p.offline === 'boolean' && (p.default === undefined || typeof p.default === 'boolean'))) throw new LocalPrintError('El conector no informó las impresoras.');
            const printer = result.printers.find((p: InstalledPrinter) => p.name === this.config?.printer);
            if (printer && isVirtualPrinter(printer)) {
                this.update({ connectorReady: true, printers: result.printers, printer: printer.name, status: 'error', error: 'La impresora seleccionada es virtual y puede abrir ventanas. Selecciona una impresora física para el envío directo.' });
                return;
            }
            this.update({ connectorReady: true, printers: result.printers, printer: printer?.name || '', status: printer && !printer.offline ? 'connected' : 'error', error: !printer ? 'Selecciona una impresora instalada en este equipo.' : printer.offline ? 'La impresora está sin conexión en Windows.' : null });
        } catch (error) {
            if (!(error instanceof LocalPrintError) || !error.status) this.update({ connectorReady: false });
            if (error instanceof LocalPrintError && error.status === 401) {
                this.config = null; this.save();
                await this.discover(preferredPrinter);
                return;
            }
            this.update({ status: 'error', error: error instanceof Error ? error.message : 'No se pudo conectar con la impresora local.' });
        }
    };
    select = async (printer: string) => { if (this.config && !this.state.isPrinting) { this.config = { ...this.config, printer }; this.save(); await this.connect(); } };
    disconnect = async () => {
        if (this.state.isPrinting) return;
        this.reconnectPaused = true;
        if (this.autoReconnectTimer) { clearTimeout(this.autoReconnectTimer); this.autoReconnectTimer = null; }
        this.update({ status: 'disconnected', error: null });
    };
    printBytes = async (bytes: Uint8Array): Promise<boolean> => {
        if (this.state.status !== 'connected' || this.state.isPrinting || !this.config?.printer) return false;
        this.update({ isPrinting: true, error: null });
        try {
            let binary = ''; for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
            await this.request('/jobs', { id: newJobId(), createdAt: Date.now(), printer: this.config.printer, data: btoa(binary) }); return true;
        } catch (error) { this.update({ status: 'error', error: error instanceof Error ? error.message : 'Impresión pendiente.' }); throw error; }
        finally { this.update({ isPrinting: false }); }
    };
}
export const localPrinter = new LocalPrinter();
const site = typeof window !== 'undefined' && ['https://nexopos.cl', 'https://www.nexopos.cl'].includes(window.location.origin) ? window.location.origin : 'https://nexopos.cl';
export const localPrinterSetupUrl = 'https://localhost:18443/' + (site === 'https://www.nexopos.cl' ? '?site=' + encodeURIComponent(site) : '');
