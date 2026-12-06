import { useGuoshuAuth, type GuoshuAuthState } from "@aquaponics/auth/react";

const TOKEN_STORAGE_KEY = "aquaponics_procurement_token";
export const VIDEO_GATEWAY_URL =
  import.meta.env.VITE_VIDEO_GATEWAY_URL || "https://video-gw.guoshu.dev";
export const AUTH_HUB_URL =
  import.meta.env.VITE_AUTH_HUB_URL || "https://auth.guoshu.dev";

export type AuthState = GuoshuAuthState;

export function useAuth(): AuthState {
  return useGuoshuAuth({
    storageKey: TOKEN_STORAGE_KEY,
    authHubUrl: AUTH_HUB_URL,
    legacyGatewayUrl: VIDEO_GATEWAY_URL,
  });
}
