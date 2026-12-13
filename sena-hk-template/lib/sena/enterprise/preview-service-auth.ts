import { getVercelOidcTokenSync } from "@vercel/oidc";

export function withPreviewServiceAuth(target: string | URL, init: RequestInit): RequestInit {
  if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview") return init;
  const trustedOrigins = process.env.SENA_PREVIEW_TRUSTED_SERVICE_ORIGINS
    ?.split(",")
    .map((origin) => origin.trim());
  if (!trustedOrigins?.length) return init;

  const url = new URL(target);
  if (url.protocol !== "https:" || !trustedOrigins.includes(url.origin)) return init;

  const headers = new Headers(init.headers);
  headers.set("x-vercel-trusted-oidc-idp-token", getVercelOidcTokenSync());
  // Never send the deployment's identity to a redirect destination.
  return { ...init, headers, redirect: "error" };
}
