// Bakgrunnsjobber som kjøres når /api/health blir kalt (hold-våken-jobben i Supabase kaller den hvert 10. minutt):
// 1) Fullfør Vipps-kjøp der kunden lukket nettleseren før hen kom tilbake til appen.
// 2) Påminnelser om utlån: dagen før fristen (til låneren) og når fristen er passert (til begge).
import webpush from "web-push";

const osloDato = (d) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(d); // YYYY-MM-DD
const norskDato = (iso) => new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "long" }).format(new Date(`${iso}T12:00:00Z`));

export function createJobs({ sbServer, vipps, vapid, subject = "https://eiendelsregister.onrender.com", send = webpush.sendNotification, now = () => new Date(), kjopHver = 5 * 60e3, paaminnHver = 60 * 60e3 }) {
  let sisteKjop = 0, sistePaaminn = 0, kjorer = false;

  async function push(userIds, msg) {
    if (!vapid || !userIds.length) return 0;
    const subs = await sbServer(`/rest/v1/push_subs?user_id=in.(${userIds.join(",")})&select=endpoint,p256dh,auth`);
    const opts = { TTL: 86400, vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey } };
    const payload = JSON.stringify({ ...msg, url: "./?tab=lan" });
    let sent = 0;
    await Promise.all((subs || []).map(async (s) => {
      try { await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts); sent++; }
      catch (e) { if (![404, 410].includes(e.statusCode)) console.error("Push feilet", e.statusCode || e.message); }
    }));
    return sent;
  }

  async function fullforKjop() {
    if (!vipps) return 0;
    const siden = new Date(now().getTime() - 2 * 86400e3).toISOString();
    const apne = await sbServer(`/rest/v1/kjop?status=eq.startet&opprettet=gte.${encodeURIComponent(siden)}&select=reference,belop_ore`);
    let ferdige = 0;
    for (const k of apne || []) {
      try {
        const p = await vipps.get(k.reference);
        if (p.state === "AUTHORIZED") {
          await vipps.capture(k.reference, k.belop_ore);
          await sbServer("/rest/v1/rpc/fullfor_kjop", { method: "POST", body: { ref: k.reference } });
          ferdige++;
        } else if (["ABORTED", "EXPIRED", "TERMINATED"].includes(p.state)) {
          await sbServer(`/rest/v1/kjop?reference=eq.${k.reference}&status=eq.startet`, { method: "PATCH", body: { status: "avbrutt" }, prefer: "return=minimal" });
        }
      } catch (e) { console.error("Kjøp", k.reference, e.message); }
    }
    return ferdige;
  }

  async function paaminnelser() {
    const idag = osloDato(now()), imorgen = osloDato(new Date(now().getTime() + 86400e3));
    const laan = await sbServer(`/rest/v1/laan?status=eq.godkjent&til_dato=lte.${imorgen}&select=id,navn,til_dato,eier_id,laaner_id,eier_email,laaner_email,paaminnet`);
    let sendt = 0;
    for (const l of laan || []) {
      const kort = (e) => String(e || "eieren").split("@")[0];
      let ny = null;
      if (l.til_dato === imorgen && !l.paaminnet) {
        sendt += await push([l.laaner_id], { title: "Husk å levere i morgen", body: `${l.navn} skal leveres tilbake til ${kort(l.eier_email)} i morgen.` });
        ny = "for";
      } else if (l.til_dato < idag && l.paaminnet !== "sen") {
        sendt += await push([l.laaner_id], { title: "Fristen er passert", body: `${l.navn} skulle vært levert til ${kort(l.eier_email)} ${norskDato(l.til_dato)}.` });
        sendt += await push([l.eier_id], { title: "Ikke levert ennå", body: `${kort(l.laaner_email)} skulle levert ${l.navn} ${norskDato(l.til_dato)}.` });
        ny = "sen";
      }
      if (ny) await sbServer(`/rest/v1/laan?id=eq.${l.id}`, { method: "PATCH", body: { paaminnet: ny }, prefer: "return=minimal" });
    }
    return sendt;
  }

  // Kalles ofte; gjør jobben bare når det er lenge nok siden sist, og aldri to ganger samtidig.
  async function tick() {
    if (kjorer) return;
    kjorer = true;
    try {
      const t = now().getTime();
      if (t - sisteKjop >= kjopHver) { sisteKjop = t; await fullforKjop().catch((e) => console.error("Kjøpsjobb", e.message)); }
      if (t - sistePaaminn >= paaminnHver) { sistePaaminn = t; await paaminnelser().catch((e) => console.error("Påminnelser", e.message)); }
    } finally { kjorer = false; }
  }

  return { tick, fullforKjop, paaminnelser };
}
