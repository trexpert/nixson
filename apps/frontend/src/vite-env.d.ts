/// <reference types="vite/client" />

interface Window {
  __NIXSON_CONFIG__?: {
    VITE_OIDC_AUTHORITY?: string;
    VITE_OIDC_CLIENT_ID?: string;
  };
}
