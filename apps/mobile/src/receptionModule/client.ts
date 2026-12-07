import type { ReceptionModuleAccess, ReceptionModuleMember, ReceptionModuleSession, ReceptionTextSize } from '../../../api/src/contracts/receptionModule';

export type { ReceptionModuleAccess, ReceptionModuleMember, ReceptionModuleSession, ReceptionTextSize } from '../../../api/src/contracts/receptionModule';

export type ModuleTransport = <T>(path: string, options: { token: string; method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal }) => Promise<{ data: T }>;

/** Deliberately accepts the network-only transport; this module owns its future outbox. */
export function createReceptionModuleClient(transport: ModuleTransport, token: string) {
  const base = '/api/modules/recepcion';
  return {
    session: () => transport<{ session: ReceptionModuleSession }>(base + '/session', { token }).then(result => result.data.session),
    preferences: (textSize: ReceptionTextSize) => transport<{ session: ReceptionModuleSession }>(base + '/preferences', {
      token, method: 'PUT', body: { textSize },
    }).then(result => result.data.session),
    members: () => transport<{ users: ReceptionModuleMember[] }>(base + '/access', { token }).then(result => result.data.users),
    access: (accountId: number, access: ReceptionModuleAccess) => transport<{ users: ReceptionModuleMember[] }>(base + '/access/' + accountId, {
      token, method: 'PUT', body: { access },
    }).then(result => result.data.users),
  };
}
