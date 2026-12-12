import webpush from "web-push";
import { createECDH, hkdfSync } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

// VAPID-nøkler for push-varsler. Settes de ikke eksplisitt, avledes de fra APP_PASSWORD,
// så det ikke trengs en ny hemmelighet. (Endres passordet, må varsler slås på igjen.)
export function vapidKeys(env = process.env) {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  if (!env.APP_PASSWORD) return null;
  try {
    const priv = Buffer.from(hkdfSync("sha256", env.APP_PASSWORD, "eiendelsregister", "vapid-p256", 32));
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(priv);
    return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(priv) };
  } catch { return null; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const short = (e) => String(e || "Noen").split("@")[0];

export function message(l) {
  if (l.status === "ventende") return { title: "Ny låneforespørsel", body: `${short(l.laaner_email)} vil låne ${l.navn}${l.til_dato ? ` til ${l.til_dato}` : ""}.` };
  if (l.status === "godkjent") return { title: "Du kan låne", body: `${short(l.eier_email)} sa ja til å låne deg ${l.navn}.` };
  if (l.status === "avslatt") return { title: "Forespørsel avslått", body: `${short(l.eier_email)} kan ikke låne ut ${l.navn} nå.` };
  return null;
}

// Sender varsel til den andre parten i et lån. Alt slås opp med brukerens egen innlogging,
// så radtilgangen i Supabase avgjør hva man får se og hvem man kan varsle.
export function createNotifier({ url, key, vapid, subject = "https://eiendelsregister.onrender.com", send = webpush.sendNotification, fetchFn = fetch }) {
  if (!url || !key || !vapid) return null;
  const base = url.replace(/\/$/, "");
  return async (token, laanId) => {
    if (!UUID.test(String(laanId))) throw Object.assign(new Error("Ugyldig lån."), { status: 400 });
    const h = { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json" };
    const r = await fetchFn(`${base}/rest/v1/laan?id=eq.${laanId}&select=navn,status,laaner_email,eier_email,til_dato`, { headers: h });
    const [l] = r.ok ? await r.json() : [];
    const msg = l && message(l);
    if (!msg) return 0;
    const t = await fetchFn(`${base}/rest/v1/rpc/push_targets`, { method: "POST", headers: h, body: JSON.stringify({ p_laan: laanId }) });
    const subs = t.ok ? await t.json() : [];
    const payload = JSON.stringify({ ...msg, url: "./?tab=lan" });
    const opts = { TTL: 86400, vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey } };
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try { await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts); sent++; }
      catch (e) { if (![404, 410].includes(e.statusCode)) console.error("Push feilet", e.statusCode || e.message); }
    }));
    return sent;
  };
}
