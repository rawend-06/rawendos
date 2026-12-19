import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import type { ConfirmStatus, LoginResult, PasskeyInfo } from '@rawendos/shared';
import { api, ApiError } from '@/lib/api';

export const passkeysSupported = () => window.isSecureContext && browserSupportsWebAuthn();

/** Sluiten van het Face ID-venster is geen fout: dan zeggen we niets. */
const asApiError = (error: unknown) => {
  const name = (error as Error).name;
  if (name === 'NotAllowedError' || name === 'AbortError') return new ApiError(0, 'cancelled', 'Geannuleerd.');
  if (name === 'InvalidStateError') return new ApiError(0, 'exists', 'Dit toestel heeft al een passkey voor RawendOS.');
  if (error instanceof WebAuthnError || error instanceof DOMException) return new ApiError(0, 'passkey', 'Je toestel kon de passkey niet gebruiken. Probeer opnieuw.');
  return error;
};

async function ask() {
  const { ticket, options } = await api.post<{ ticket: string; options: PublicKeyCredentialRequestOptionsJSON }>('/api/auth/passkey/options');
  const response = await startAuthentication({ optionsJSON: options }).catch((e: unknown) => {
    throw asApiError(e);
  });
  return { ticket, response };
}

export const passkeyLogin = async (remember: boolean) => api.post<LoginResult>('/api/auth/passkey/login', { ...(await ask()), remember });
export const passkeyConfirm = async () => api.post<ConfirmStatus>('/api/auth/confirm/passkey', await ask());

export async function registerPasskey(name: string) {
  const options = await api.post<PublicKeyCredentialCreationOptionsJSON>('/api/auth/passkeys/options');
  const response = await startRegistration({ optionsJSON: options }).catch((e: unknown) => {
    throw asApiError(e);
  });
  return api.post<PasskeyInfo>('/api/auth/passkeys', { name, response });
}
