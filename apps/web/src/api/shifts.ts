
import { api } from './client';

export const currentShiftKey = (branchId: string, userId?: string, tenantId?: string) =>
    ['current-shift', tenantId ?? '', branchId, userId ?? ''] as const;

export interface Shift {
    id: string;
    branchId: string;
    openedById: string;
    startTime: string;
    initialAmount: number;
    status: 'OPEN' | 'CLOSED';
    openedBy?: {
        name: string | null;
    };
}

export interface OpenShiftRequest {
    branchId: string;
    initialAmount: number;
    userId: string;
    tenantId: string;
}

export interface CloseShiftRequest {
    shiftId: string;
    userId: string;
    finalAmount: number;
}

export const getShift = async (branchId: string, timeout?: number): Promise<Shift | null> => {
    const response = await api.get(`/shifts/current/${branchId}`, { timeout });
    // Nest may serialize a missing shift as an empty response rather than JSON null.
    return response.data === '' || response.data == null ? null : response.data;
};

export const openShift = async (data: OpenShiftRequest, token?: string): Promise<Shift> => {
    const response = await api.post('/shifts/open', data, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
    return response.data;
};

export interface CloseShiftResponse {
    shift: Shift;
    textReport: string;
}

export const closeShift = async (data: CloseShiftRequest): Promise<CloseShiftResponse> => {
    const response = await api.post('/shifts/close', data);
    return response.data;
};

export interface ShiftLiveSummary {
    openedBy: string;
    initialAmount: number;
    salesCount: number;
    totalSales: number;
    creditCollections?: number;
    paymentMethods: {
        EFECTIVO: number;
        DEBITO: number;
        CREDITO: number;
        TRANSFERENCIA: number;
    };
    expectedAmount: number;
}

export const getShiftLiveSummary = async (shiftId: string): Promise<ShiftLiveSummary> => {
    const response = await api.get(`/shifts/summary/${shiftId}`);
    return response.data;
};
