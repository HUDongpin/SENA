"use client";

import { useCallback, useRef } from "react";
import {
  requestSenaWorkspaceJson,
  SENA_WORKSPACE_API_ROUTES
} from "./api-client";
import type { EnterpriseCsrfToken } from "./enterprise-contracts";

export function useEnterpriseWorkspaceApi() {
  const enterpriseCsrfRef = useRef<EnterpriseCsrfToken | null>(null);
  const enterpriseCsrfGeneration = useRef(0);

  const enterpriseCsrfHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const cached = enterpriseCsrfRef.current;
    const expiry = cached ? Date.parse(cached.expiresAt) : NaN;
    if (cached && (!Number.isFinite(expiry) || expiry > Date.now())) {
      return { [cached.headerName]: cached.token };
    }
    const generation = enterpriseCsrfGeneration.current;
    try {
      const payload = await requestSenaWorkspaceJson<Partial<EnterpriseCsrfToken> & { error?: string }>(
        SENA_WORKSPACE_API_ROUTES.auth.csrf,
        { cache: "no-store" },
        { errorMessage: "Could not prepare secure request token." }
      );
      // Cancel the original consumer when refresh/reset changes the session;
      // retrying here would execute its pending mutation as the new user.
      if (generation !== enterpriseCsrfGeneration.current) {
        throw new Error("Enterprise session changed while preparing secure request token. Retry the action.");
      }
      if (!payload.token) throw new Error(payload.error || "Could not prepare secure request token.");
      const token = {
        headerName: String(payload.headerName || "x-sena-csrf-token"),
        token: String(payload.token),
        sessionId: String(payload.sessionId || ""),
        expiresAt: String(payload.expiresAt || "")
      };
      enterpriseCsrfRef.current = token;
      return { [token.headerName]: token.token };
    } catch (error) {
      if (generation !== enterpriseCsrfGeneration.current) {
        throw new Error("Enterprise session changed while preparing secure request token. Retry the action.");
      }
      throw error;
    }
  }, []);

  const enterpriseJsonHeaders = useCallback(async () => ({
    "content-type": "application/json",
    ...(await enterpriseCsrfHeaders())
  }), [enterpriseCsrfHeaders]);

  const resetEnterpriseCsrfToken = useCallback(() => {
    enterpriseCsrfGeneration.current += 1;
    enterpriseCsrfRef.current = null;
  }, []);

  return {
    enterpriseCsrfHeaders,
    enterpriseJsonHeaders,
    resetEnterpriseCsrfToken
  };
}
