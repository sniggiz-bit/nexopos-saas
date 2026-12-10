const rememberedKey = 'nexopos_remembered_session';
const signedOutKey = 'nexopos_signed_out';
const sessionKeys = ['token', 'user', 'impersonating', '__prev_session_token', '__prev_session_user'];
interface StoredSession { token: string; user: Record<string, unknown> }
function parseSession(token: unknown, user: unknown): StoredSession | null {
    if (typeof token !== 'string' || !token || !user || typeof user !== 'object') return null;
    const identity = user as Record<string, unknown>;
    if (typeof identity.id !== 'string' || typeof identity.email !== 'string' || typeof identity.role !== 'string') return null;
    return { token, user: identity };
}
function readRemembered(): StoredSession | null {
    try { const saved = JSON.parse(localStorage.getItem(rememberedKey) || 'null'); return saved ? parseSession(saved.token, saved.user) : null; }
    catch { return null; }
}
function persist(session: StoredSession) {
    try { localStorage.setItem(rememberedKey, JSON.stringify(session)); } catch { /* The active tab can still operate. */ }
}
export function restoreSession(): StoredSession | null {
    try {
        if (sessionStorage.getItem(signedOutKey) === '1') return null;
        const current = parseSession(sessionStorage.getItem('token'), JSON.parse(sessionStorage.getItem('user') || 'null'));
        if (current) {
            // Existing tabs retain their cashier, even if another tab logs in as someone else.
            if (!sessionStorage.getItem('impersonating') && !readRemembered()) persist(current);
            return current;
        }
    } catch { /* Recover an incomplete tab from the remembered device session. */ }
    const saved = readRemembered();
    if (saved) {
        sessionStorage.setItem('token', saved.token); sessionStorage.setItem('user', JSON.stringify(saved.user));
    }
    return saved;
}
export function saveSession(token: string, user: unknown) {
    const session = parseSession(token, user);
    if (!session) throw new Error('La respuesta de inicio de sesión no es válida.');
    sessionStorage.removeItem(signedOutKey);
    sessionStorage.setItem('token', token); sessionStorage.setItem('user', JSON.stringify(user));
    if (!sessionStorage.getItem('impersonating')) persist(session);
}
export function updateSessionUser(token: string, user: unknown) {
    if (sessionStorage.getItem('token') !== token) return;
    sessionStorage.setItem('user', JSON.stringify(user));
    const session = parseSession(token, user);
    if (session && readRemembered()?.token === token && !sessionStorage.getItem('impersonating')) persist(session);
}
export function forgetSession() {
    const token = sessionStorage.getItem('token');
    const originalToken = sessionStorage.getItem('__prev_session_token');
    // Logging out of one cashier tab never removes a different cashier's remembered access.
    try { const remembered = readRemembered()?.token; if (remembered && (remembered === token || remembered === originalToken)) localStorage.removeItem(rememberedKey); } catch { /* Storage may be unavailable. */ }
    for (const key of sessionKeys) sessionStorage.removeItem(key);
    sessionStorage.setItem(signedOutKey, '1');
}
