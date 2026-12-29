// Supabase Edge Function: exness-connect
// Read-only connection verification. No order endpoints are called.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

function baseUrl(value: string): string {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  const allowed = host === "exness.com" || host.endsWith(".exness.com") ||
    host === "exness-api.com" || host.endsWith(".exness-api.com");
  if (url.protocol !== "https:" || !allowed || url.username || url.password ||
      (url.pathname !== "" && url.pathname !== "/") || url.search || url.hash) {
    throw new Error("Exness host must be a valid HTTPS DNS or account access-point URL");
  }
  return url.origin;
}

async function loadSigningKey(hex: string): Promise<CryptoKey> {
  const input = hex.trim();
  if (!/^[0-9a-fA-F]{128}$/.test(input)) {
    throw new Error("Exness private key must be 128 hexadecimal characters");
  }
  const raw = Uint8Array.from(input.match(/.{2}/g)!, x => parseInt(x, 16));
  const prefix = new Uint8Array([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
    0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
  ]);
  const pkcs8 = new Uint8Array([...prefix, ...raw.slice(0, 32)]);
  const key = await crypto.subtle.importKey(
    "pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", key);
  if (!jwk.x || !fromB64url(jwk.x).every((byte, i) => byte === raw[i + 32])) {
    throw new Error("Exness private key public half does not match its seed");
  }
  return key;
}

async function signedGet(
  host: string,
  pathWithQuery: string,
  apiKey: string,
  privateKey: CryptoKey,
): Promise<Record<string, unknown>> {
  const timestamp = Date.now();
  const emptyBodyHash = await crypto.subtle.digest("SHA-256", new Uint8Array());
  const payload = new TextEncoder().encode(JSON.stringify({
    api_key: apiKey,
    idempotency_key: "",
    timestamp,
    sign_version: 1,
    method: "GET",
    path: pathWithQuery,
    body_hash: b64url(new Uint8Array(emptyBodyHash)),
  }));
  const signature = await crypto.subtle.sign("Ed25519", privateKey, payload);
  const response = await fetch(host + pathWithQuery, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Accept": "application/json",
      "User-Agent": "AI-Trading-Engine/1.0",
      "EXN-API-KEY": apiKey,
      "EXN-IDEMPOTENCY-KEY": "",
      "EXN-TIMESTAMP": String(timestamp),
      "EXN-SIGN-VERSION": "1",
      "EXN-DATA": b64url(payload),
      "EXN-SIGN": b64url(new Uint8Array(signature)),
    },
  });
  if (!response.ok) throw new Error(`Exness API request failed: HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Exness returned an unexpected response");
  }
  return data as Record<string, unknown>;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return Response.json({ success: false, status: "METHOD_NOT_ALLOWED", trading_enabled: false },
      { status: 405, headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get("EXNESS_API_KEY");
    const privateKeyHex = Deno.env.get("EXNESS_API_SECRET");
    const accountId = Deno.env.get("EXN_ACCOUNT_ID");
    const gatewayValue = Deno.env.get("EXN_DISCOVERY_BASE_URL");

    if (!apiKey || !privateKeyHex || !accountId || !gatewayValue) {
      throw new Error("One or more required Exness secrets are missing");
    }
    if (!/^[1-9][0-9]*$/.test(accountId) || BigInt(accountId) > 18446744073709551615n) {
      throw new Error("EXN_ACCOUNT_ID must be a positive uint64 decimal string");
    }

    const gateway = baseUrl(gatewayValue);
    const signingKey = await loadSigningKey(privateKeyHex);

    // Resolve the account-specific REST host using the DNS gateway.
    const discoveryPath = `/v1/trading/access-point?account_id=${accountId}`;
    const discovery = await signedGet(gateway, discoveryPath, apiKey, signingKey);
    if (typeof discovery.access_point !== "string" || !discovery.access_point) {
      throw new Error("Exness discovery response did not contain an access point");
    }
    const accessPoint = baseUrl(discovery.access_point);

    // Verify credentials and account scope with a read-only GET.
    const accountPath = `/v1/configuration/accounts/${accountId}/account`;
    const account = await signedGet(accessPoint, accountPath, apiKey, signingKey);

    return Response.json({
      success: true,
      status: "CONNECTED",
      trading_enabled: false,
      account_verified: true,
      account_id: accountId,
      access_point: accessPoint,
      account_fields_returned: Object.keys(account).length,
      message: "Exness read-only authentication verified. No orders were sent.",
    }, { headers: corsHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected connection error";
    return Response.json({
      success: false,
      status: "NOT_CONNECTED",
      trading_enabled: false,
      error: message,
    }, { status: 200, headers: corsHeaders });
  }
});
