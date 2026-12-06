import type { ShareScope } from '../../shared/contracts/index.ts';
import type { InviteValidationResult, TrainerLink } from '../../types/calotrix.ts';
import { apiRequest } from './apiClient.ts';

export async function validateInviteApi(params: {
  inviteId?: string;
  code?: string;
  rawInput?: string;
}): Promise<InviteValidationResult> {
  return apiRequest('/api/invites/validate', {
    method: 'POST',
    authMode: 'none',
    body: params,
    timeoutMs: 10_000,
    fallbackError: 'Could not validate invitation.',
  });
}

export async function acceptInviteApi(params: {
  idToken: string;
  code: string;
  inviteId?: string;
  clientName: string;
  clientGoal?: string;
  sharing?: {
    shareFood?: boolean;
    shareWorkouts?: boolean;
    shareWeight?: boolean;
    sharePhotos?: boolean;
  };
}): Promise<{
  ok?: boolean;
  error?: string;
  code?: string;
  trainerLink?: TrainerLink;
  trainerUid?: string;
  trainerName?: string;
}> {
  return apiRequest('/api/invites/accept', {
    method: 'POST',
    explicitToken: params.idToken,
    body: {
      code: params.code,
      inviteId: params.inviteId,
      clientName: params.clientName,
      clientGoal: params.clientGoal,
      sharing: params.sharing,
    },
    timeoutMs: 12_000,
    fallbackError: 'Could not accept invitation.',
  });
}

export async function checkTrainerClientAccessApi(params: {
  clientId: string;
  scope?: ShareScope;
}): Promise<{
  allowed: boolean;
  linkId?: string;
  reason?: string;
  sharing?: {
    shareFood: boolean;
    shareWorkouts: boolean;
    shareWeight: boolean;
    sharePhotos: boolean;
  };
}> {
  const qs = params.scope ? `?scope=${encodeURIComponent(params.scope)}` : '';
  return apiRequest(`/api/trainer/clients/${encodeURIComponent(params.clientId)}/access${qs}`, {
    method: 'GET',
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Trainer access verification failed.',
  });
}
