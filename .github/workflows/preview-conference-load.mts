import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const { SENA_PREVIEW_ORIGIN, SENA_PREVIEW_DEPLOYMENT_ID, SENA_SOURCE_SHA, SENA_OUTPUT_DIR } = process.env;
const origin = new URL(SENA_PREVIEW_ORIGIN ?? "");
if (!/^sena-[a-z0-9]+-peter-dongpin-hu-s-projects\.vercel\.app$/.test(origin.hostname)
  || origin.href !== `https://${origin.hostname}/`
  || !/^dpl_[A-Za-z0-9]+$/.test(SENA_PREVIEW_DEPLOYMENT_ID ?? "")
  || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() !== SENA_SOURCE_SHA) {
  throw new Error("The runner requires the verified immutable Preview URL and exact source commit");
}
if (!SENA_OUTPUT_DIR) throw new Error("An evidence output path is required");
mkdirSync(SENA_OUTPUT_DIR, { recursive: true });
const output = (name: string, value: unknown) => {
  const content = JSON.stringify(value, null, 2) + "\n";
  writeFileSync(resolve(SENA_OUTPUT_DIR, name), content);
  writeFileSync(resolve(SENA_OUTPUT_DIR, name + ".sha256"),
    createHash("sha256").update(content).digest("hex") + "  " + name + "\n");
};

const { runEnterpriseConferenceLoadRehearsal } = await import(pathToFileURL(
  resolve("lib/sena/enterprise/conference-load-rehearsal.ts")
).href);

let oidcToken: Promise<string> | undefined;
let renewAt = 0;
async function requestToken() {
  const endpoint = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL ?? "");
  endpoint.searchParams.set("audience", "sena-preview-conference-load");
  const response = await fetch(endpoint, {
    headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("GitHub workload identity could not be renewed");
  const { value } = await response.json() as { value: string };
  if (!value) throw new Error("GitHub returned an empty workload identity");
  console.log(`::add-mask::${value}`);
  return value;
}
function currentToken() {
  if (!oidcToken || Date.now() >= renewAt) {
    renewAt = Date.now() + 150_000;
    oidcToken = requestToken();
  }
  return oidcToken;
}

const supported = new Set(["/workspace/sena", "/api/sena/docs?format=openapi"]);
const all: number[] = [];
const sustain: number[] = [];
let errors = 0;
let sustainErrors = 0;
let startedAt = 0;
function rollup(durations: number[], failed: number) {
  const ranked = [...durations].sort((a, b) => a - b);
  return {
    requests: ranked.length,
    errorRatePercent: ranked.length ? Number((100 * failed / ranked.length).toFixed(2)) : 0,
    p95Ms: ranked.length ? ranked[Math.ceil(ranked.length * 0.95) - 1] : 0
  };
}
function abort(reason: string) {
  const artifact = {
    abortedEarly: true, reason, recordedAt: new Date().toISOString(),
    sourceSha: SENA_SOURCE_SHA, deploymentId: SENA_PREVIEW_DEPLOYMENT_ID, targetHost: origin.hostname,
    users: 50, durationSeconds: 1800, ...rollup(all, errors), sustain: rollup(sustain, sustainErrors),
    binderRan: false, productionTargetRefused: true
  };
  output("conference-load-rehearsal-abort.json", artifact);
  console.log(JSON.stringify(artifact));
  process.exit(1);
}
const monitoredFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== origin.origin || !supported.has(url.pathname + url.search)) throw new Error("Unexpected load target");
  const at = Date.now();
  let success = false;
  try {
    const headers = new Headers(init?.headers);
    headers.set("x-vercel-trusted-oidc-idp-token", await currentToken());
    const response = await fetch(url, { ...init, headers, redirect: "error" });
    const body = await response.arrayBuffer();
    success = response.ok;
    return new Response(body, { status: response.status });
  } finally {
    const elapsed = Date.now() - at;
    all.push(elapsed);
    if (!success) errors += 1;
    if (at - startedAt >= 120_000) {
      sustain.push(elapsed);
      if (!success) sustainErrors += 1;
    }
    if (all.length >= 100 && all.length % 100 === 0) {
      const current = [rollup(all, errors), rollup(sustain, sustainErrors)].filter(item => item.requests >= 100);
      if (current.some(item => item.errorRatePercent > 1)) abort("error-rate");
      if (current.some(item => item.p95Ms > 2000)) abort("p95-latency");
    }
  }
};

await currentToken();
for (const path of supported) {
  const response = await fetch(new URL(path, origin), {
    headers: { "x-vercel-trusted-oidc-idp-token": await currentToken() },
    redirect: "error", signal: AbortSignal.timeout(5000)
  });
  await response.arrayBuffer();
  if (!response.ok) abort("preview-route-preflight");
}
startedAt = Date.now();
const progress = setInterval(() => {
  console.log(JSON.stringify({ elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    aggregate: rollup(all, errors), sustain: rollup(sustain, sustainErrors) }));
}, 60_000);
try {
  const artifact = await runEnterpriseConferenceLoadRehearsal({
    env: {
      SENA_LOAD_REQUIRE_PRODUCTION_TARGET: "1",
      SENA_LOAD_TARGET_URL: origin.origin,
      SENA_LOAD_TARGET_USERS: "50",
      SENA_LOAD_CONCURRENCY: "50",
      SENA_LOAD_RAMP_SECONDS: "120",
      SENA_LOAD_DURATION_SECONDS: "1800",
      SENA_LOAD_THINK_TIME_MS: "1000",
      SENA_LOAD_MAX_ERROR_RATE_PERCENT: "1",
      SENA_LOAD_MAX_P95_MS: "2000"
    },
    fetchImpl: monitoredFetch
  });
  output("conference-load-rehearsal.json", artifact);
  const passed = artifact.status === "pass" && artifact.summary.sustainErrorRatePercent <= 1
    && artifact.summary.sustainP95Ms <= 2000;
  output("conference-load-verdict.json", { passed, targetHost: origin.hostname, deploymentId: SENA_PREVIEW_DEPLOYMENT_ID,
    sourceSha: SENA_SOURCE_SHA, summary: artifact.summary });
  console.log(JSON.stringify({ passed, summary: artifact.summary }));
  if (!passed) process.exitCode = 1;
} finally {
  clearInterval(progress);
}
