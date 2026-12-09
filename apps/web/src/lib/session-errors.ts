import type { AxiosError } from 'axios';

// Ignore credential checks and responses belonging to an older session.
export function isCurrentSessionError(error: AxiosError): boolean {
    const token = sessionStorage.getItem('token');
    const authorization = error.config?.headers?.Authorization;
    const path = error.config?.url?.split('?')[0];
    // Document proxies may return a provider's 401; /auth/me confirms application expiry.
    const documentRead = error.config?.responseType === 'blob' &&
        /^\/(sales\/[^/]+\/dte\/pdf|receipts\/[^/]+|dte-config\/documents\/\d+\/\d+\/pdf)$/.test(path ?? '');
    return !documentRead && error.response?.status === 401 && !!token &&
        authorization === `Bearer ${token}` &&
        !['/auth/login', '/auth/register-tenant', '/auth/sso/validate'].includes(path ?? '');
}

export function clearSession() {
    for (const key of ['token', 'user', 'impersonating', '__prev_session_token', '__prev_session_user']) {
        sessionStorage.removeItem(key);
    }
}
