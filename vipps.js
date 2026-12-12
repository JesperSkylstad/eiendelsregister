import { randomUUID } from "node:crypto";

// Pakker priset etter faktisk kostnad: Vipps-gebyr (prosent + fast) trekkes fra, og resten deles på kostnaden per bilde.
// Standard: 2,99 % + 1 kr i gebyr og 1 øre per bilde (Haiku koster rundt 0,6 øre; resten er buffer for valuta og store bilder).
export function packages({ prices = [20, 50, 100], feePct = 2.99, feeFixedKr = 1, costOre = 1 } = {}) {
  return prices.map((kr) => ({ kr, bilder: Math.max(0, Math.floor(((kr - kr * feePct / 100 - feeFixedKr) * 100) / costOre)) }));
}

export function vippsConfig(env = process.env) {
  const c = { clientId: env.VIPPS_CLIENT_ID, clientSecret: env.VIPPS_CLIENT_SECRET, subKey: env.VIPPS_SUBSCRIPTION_KEY, msn: env.VIPPS_MSN };
  if (!c.clientId || !c.clientSecret || !c.subKey || !c.msn) return null;
  return { ...c, base: env.VIPPS_TEST === "false" ? "https://api.vipps.no" : "https://apitest.vipps.no" };
}

// Liten klient for Vipps MobilePay ePayment API.
export function vippsClient(cfg, fetchFn = fetch) {
  let token = null, tokenExp = 0;
  const common = () => ({
    "Ocp-Apim-Subscription-Key": cfg.subKey, "Merchant-Serial-Number": cfg.msn, "content-type": "application/json",
    "Vipps-System-Name": "eiendelsregister", "Vipps-System-Version": "1.0", "Vipps-System-Plugin-Name": "eiendelsregister", "Vipps-System-Plugin-Version": "1.0",
  });
  async function auth() {
    if (token && Date.now() < tokenExp) return token;
    const r = await fetchFn(`${cfg.base}/accesstoken/get`, { method: "POST", headers: { ...common(), client_id: cfg.clientId, client_secret: cfg.clientSecret } });
    if (!r.ok) throw new Error(`Vipps-token feilet (${r.status})`);
    const d = await r.json();
    token = d.access_token; tokenExp = Date.now() + (Number(d.expires_in) || 3600) * 1000 - 60000;
    return token;
  }
  const call = async (method, path, body, idem) => {
    const r = await fetchFn(`${cfg.base}${path}`, {
      method, headers: { ...common(), authorization: `Bearer ${await auth()}`, ...(idem && { "Idempotency-Key": idem }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Vipps ${method} ${path} feilet (${r.status})`), { status: r.status, body: d });
    return d;
  };
  return {
    create: ({ reference, ore, returnUrl, text }) => call("POST", "/epayment/v1/payments", {
      amount: { currency: "NOK", value: ore }, paymentMethod: { type: "WALLET" }, reference, returnUrl, userFlow: "WEB_REDIRECT", paymentDescription: text,
    }, reference),
    get: (reference) => call("GET", `/epayment/v1/payments/${encodeURIComponent(reference)}`),
    capture: (reference, ore) => call("POST", `/epayment/v1/payments/${encodeURIComponent(reference)}/capture`, { modificationAmount: { currency: "NOK", value: ore } }, `${reference}-capture`),
  };
}

export const newReference = () => `eiendel-${randomUUID()}`;
export const REF = /^eiendel-[0-9a-f-]{36}$/;
