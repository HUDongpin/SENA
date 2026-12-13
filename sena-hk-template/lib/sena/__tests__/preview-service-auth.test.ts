import { afterEach, describe, expect, it, vi } from "vitest";
import { withPreviewServiceAuth } from "../enterprise/preview-service-auth";

const sink = "https://preview-ops.example.test";
const authHeader = "x-vercel-trusted-oidc-idp-token";

describe("Vercel Preview service authentication", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("preserves existing request headers and refuses redirects on a trusted Preview request", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("SENA_PREVIEW_TRUSTED_SERVICE_ORIGINS", `https://preview.example.test, ${sink}`);
    vi.stubEnv("VERCEL_OIDC_TOKEN", "preview-test-token");
    const init = { headers: { "x-sena-signature": "test-signature" } };

    const request = withPreviewServiceAuth(`${sink}/api/sena-observability`, init);

    expect(request.redirect).toBe("error");
    expect(new Headers(request.headers).get(authHeader)).toBe("preview-test-token");
    expect(new Headers(request.headers).get("x-sena-signature")).toBe("test-signature");
    expect(new Headers(init.headers).has(authHeader)).toBe(false);
  });

  it("keeps the token off unrelated origins and outside Vercel Preview", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("SENA_PREVIEW_TRUSTED_SERVICE_ORIGINS", sink);
    const init = { headers: { accept: "application/json" } };

    expect(withPreviewServiceAuth("https://preview-ops.example.test.invalid/path", init)).toBe(init);
    expect(withPreviewServiceAuth("http://preview-ops.example.test/path", init)).toBe(init);

    vi.stubEnv("VERCEL_ENV", "production");
    expect(withPreviewServiceAuth(sink, init)).toBe(init);
  });
});
