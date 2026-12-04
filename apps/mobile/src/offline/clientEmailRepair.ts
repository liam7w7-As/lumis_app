import type { Operation } from './types';

export function canRepairClientEmail(operation: Operation): boolean {
    return operation.path === '/api/clients' && operation.method === 'POST' && !operation.receipt
        && operation.code === 'VALIDATION_ERROR' && operation.error === 'Email inválido';
}
