
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getShift, openShift, closeShift, getShiftLiveSummary, OpenShiftRequest, CloseShiftRequest, currentShiftKey } from '../api/shifts';

import { useAuth } from '../context/AuthContext';

export const useCurrentShift = (branchId: string, monitorConnection = false) => {
    const { user } = useAuth();
    return useQuery({
        queryKey: currentShiftKey(branchId, user?.id, user?.tenantId),
        queryFn: () => getShift(branchId, monitorConnection ? 7500 : undefined),
        refetchInterval: monitorConnection ? 30_000 : false,
        enabled: !!branchId && !!user,
        retry: false,
        staleTime: 0,
    });
};

export const useOpenShift = () => {
    const { user } = useAuth();
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: OpenShiftRequest) => openShift(data),
        onSuccess: (newShift, variables) => {
            // Set data immediately in cache — modal closes without waiting for a refetch
            queryClient.setQueryData(currentShiftKey(variables.branchId, user?.id, user?.tenantId), newShift);
        },
    });
};

export const useCloseShift = () => {
    const { user } = useAuth();
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: CloseShiftRequest) => closeShift(data),
        onSuccess: (data) => {
            queryClient.setQueryData(currentShiftKey(data.shift.branchId, user?.id, user?.tenantId), null);
            void queryClient.invalidateQueries({ queryKey: ['open-cashiers'] });
            void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        },
    });
};

export const useShiftLiveSummary = (shiftId: string | null) => {
    return useQuery({
        queryKey: ['shift-live-summary', shiftId],
        queryFn: () => getShiftLiveSummary(shiftId!),
        enabled: !!shiftId,
        refetchInterval: 30 * 1000,
        staleTime: 0,
    });
};
