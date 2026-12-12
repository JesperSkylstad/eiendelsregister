import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp, supabaseVerifier } from "../server.js";
import { identify, estimate, estimateParams, validateImage, InputError, requestParams, normalize } from "../identify.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function withServer(opts, fn) {
  const server = createApp(opts).listen(0);
  await new Promise((r) => server.once("listening", r));
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}
const post = (url, body, pw) => fetch(url + "/api/identify", { method: "POST", headers: { "content-type": "application/json", ...(pw != null && { "x-app-password": encodeURIComponent(pw) }) }, body: JSON.stringify(body) });

test("validateImage avviser feil input", () => {
  assert.throws(() => validateImage({ image: "", mediaType: "image/png" }), InputError);
  assert.throws(() => validateImage({ image: PNG, mediaType: "image/bmp" }), InputError);
  assert.throws(() => validateImage({ image: "ikke base64!", mediaType: "image/png" }), InputError);
  assert.doesNotThrow(() => validateImage({ image: PNG, mediaType: "image/png" }));
});

test("identify sender bilde og leser liste med gjenstander", async () => {
  let sent;
  const svar = { gjenstander: [
    { navn: "Kaffetrakter", antall: 1, kategori: "Kjøkkenutstyr", merke: "Moccamaster", modell: null, tilstand: "Brukt", verdi_nok: 800.4, beskrivelse: "Sort.", sikkerhet: 1.3, boks: { x1: 10, y1: 20, x2: 110, y2: 220 } },
    { navn: "Stol", antall: 4, kategori: "Møbler", merke: null, modell: null, tilstand: "Pent brukt", verdi_nok: 300, beskrivelse: "Eik.", sikkerhet: 0.8, boks: { x1: 900, y1: 700, x2: 50, y2: 5000 } },
  ] };
  const fake = { beta: { messages: { create: async (p) => { sent = p; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(svar) }] }; } } } };
  const r = await identify({ image: PNG, mediaType: "image/png", width: 1000, height: 800 }, fake);
  assert.equal(sent.messages[0].content[0].source.data, PNG);
  assert.match(sent.messages[0].content[1].text, /1000 x 800 piksler/);
  assert.equal(sent.model, "claude-haiku-5-5");
  assert.equal(sent.fallbacks, undefined);
  assert.equal(r.gjenstander.length, 2);
  assert.equal(r.gjenstander[0].verdi_nok, 800);
  assert.equal(r.gjenstander[0].sikkerhet, 1);
  assert.deepEqual(r.gjenstander[0].boks, { x1: 10, y1: 20, x2: 110, y2: 220 });
  assert.equal(r.gjenstander[1].antall, 4);
  assert.deepEqual(r.gjenstander[1].boks, { x1: 50, y1: 700, x2: 900, y2: 800 }, "rammen sorteres og klemmes til bildet");
});

test("normalize retter ugyldige verdier og fjerner små rammer", () => {
  const [g] = normalize({ gjenstander: [{ navn: "x", antall: 0, kategori: "Tull", tilstand: "Rart", verdi_nok: -5, sikkerhet: "?", boks: { x1: 5, y1: 5, x2: 6, y2: 6 } }] }, { width: 100, height: 100 });
  assert.equal(g.antall, 1); assert.equal(g.kategori, "Annet"); assert.equal(g.tilstand, "Brukt");
  assert.equal(g.verdi_nok, 0); assert.equal(g.sikkerhet, 0); assert.equal(g.boks, null);
  assert.deepEqual(normalize({}), []);
  assert.equal(normalize({ gjenstander: Array(50).fill({ navn: "a" }) }).length, 30);
});

test("validateImage avviser ugyldig bildestørrelse", () => {
  assert.throws(() => validateImage({ image: PNG, mediaType: "image/png", width: -1, height: 10 }), InputError);
  assert.throws(() => validateImage({ image: PNG, mediaType: "image/png", width: 1.5, height: 10 }), InputError);
  assert.doesNotThrow(() => validateImage({ image: PNG, mediaType: "image/png", width: 1092, height: 819 }));
});

test("identify gir 422 ved avslag", async () => {
  const fake = { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } };
  await assert.rejects(identify({ image: PNG, mediaType: "image/png" }, fake), (e) => e.status === 422);
});

test("API: 400 ved ugyldig bilde, 200 ved suksess", async () => {
  await withServer({ password: "", verifyToken: null, identifyFn: (b) => identify(b, { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"gjenstander":[{"navn":"x","sikkerhet":0.5,"verdi_nok":1}]}' }] }) } } }) }, async (url) => {
    assert.equal((await post(url, { image: "", mediaType: "image/png" })).status, 400);
    const ok = await post(url, { image: PNG, mediaType: "image/png" });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).gjenstander[0].navn, "x");
    assert.equal((await fetch(url + "/api/health")).status, 200);
    assert.equal((await fetch(url + "/")).status, 200);
  });
});

test("modellvalg: fallback bare for modeller som støtter det", () => {
  const input = { image: PNG, mediaType: "image/png" };
  assert.equal(requestParams(input, "claude-haiku-5-5").fallbacks, undefined);
  const opus = requestParams(input, "claude-opus-5-5");
  assert.equal(opus.fallbacks, "default");
  assert.deepEqual(opus.betas, ["server-side-fallback-2026-07-01"]);
});

test("API: passord kreves når APP_PASSWORD er satt", async () => {
  await withServer({ password: "hemmelig æøå", verifyToken: null, identifyFn: async () => ({ navn: "ok" }) }, async (url) => {
    assert.equal((await post(url, { image: PNG, mediaType: "image/png" })).status, 401);
    assert.equal((await post(url, { image: PNG, mediaType: "image/png" }, "feil")).status, 401);
    assert.equal((await post(url, { image: PNG, mediaType: "image/png" }, "hemmelig æøå")).status, 200);
    assert.equal((await (await fetch(url + "/api/health")).json()).passwordRequired, true);
  });
});

test("API: grense per time", async () => {
  await withServer({ password: "", verifyToken: null, maxPerHour: 2, identifyFn: async () => ({ navn: "ok" }) }, async (url) => {
    const body = { image: PNG, mediaType: "image/png" };
    assert.equal((await post(url, body)).status, 200);
    assert.equal((await post(url, body)).status, 200);
    assert.equal((await post(url, body)).status, 429);
  });
});

test("API: Supabase-innlogging gir tilgang, ugyldig token avvises", async () => {
  const verifyToken = async (t) => t === "god";
  await withServer({ password: "", verifyToken, identifyFn: async () => ({ navn: "ok" }) }, async (url) => {
    const body = JSON.stringify({ image: PNG, mediaType: "image/png" });
    const call = (h) => fetch(url + "/api/identify", { method: "POST", headers: { "content-type": "application/json", ...h }, body });
    assert.equal((await call({})).status, 401);
    assert.equal((await call({ authorization: "Bearer darlig" })).status, 401);
    assert.equal((await call({ authorization: "Bearer god" })).status, 200);
  });
});

test("API: passord virker fortsatt når innlogging også er satt opp", async () => {
  await withServer({ password: "pw", verifyToken: async () => false, identifyFn: async () => ({ navn: "ok" }) }, async (url) => {
    assert.equal((await post(url, { image: PNG, mediaType: "image/png" }, "pw")).status, 200);
  });
});

test("API: config gir Supabase-verdier bare når de er satt", async () => {
  await withServer({ password: "", supabase: {}, verifyToken: null }, async (url) => {
    assert.deepEqual(await (await fetch(url + "/api/config")).json(), {});
    assert.equal((await fetch(url + "/vendor/supabase.js")).status, 200);
  });
  await withServer({ password: "", supabase: { url: "https://x.supabase.co", key: "pub" }, verifyToken: null }, async (url) => {
    assert.deepEqual(await (await fetch(url + "/api/config")).json(), { supabaseUrl: "https://x.supabase.co", supabaseKey: "pub" });
  });
});

test("supabaseVerifier sjekker e-post mot ALLOWED_EMAILS", async () => {
  const fake = (email, ok = true, member = false) => async (u, opts) => {
    assert.equal(opts.headers.authorization, "Bearer tok");
    if (u.endsWith("/rpc/i_husstand")) return { ok: true, json: async () => member };
    assert.equal(u, "https://x.supabase.co/auth/v1/user");
    return { ok, json: async () => ({ email }) };
  };
  const cfg = { url: "https://x.supabase.co/", key: "k", allowedEmails: ["Meg@Example.com", ""] };
  assert.equal((await supabaseVerifier(cfg, fake("meg@example.com"))("tok")).free, true);
  assert.equal(await supabaseVerifier(cfg, fake("annen@example.com"))("tok"), false);
  assert.equal(await supabaseVerifier(cfg, fake("meg@example.com", false))("tok"), false);
  assert.equal((await supabaseVerifier({ ...cfg, allowedEmails: [] }, fake("hvem@som.helst"))("tok")).free, false);
  assert.deepEqual(await supabaseVerifier(cfg, fake("invitert@example.com", true, true))("tok"), { id: undefined, email: "invitert@example.com", free: false });
  assert.equal(supabaseVerifier({}), null);
});

test("estimate sender navnet og leser pris og kategori", async () => {
  let sent;
  const fake = { beta: { messages: { create: async (p) => { sent = p; return { stop_reason: "end_turn", content: [{ type: "text", text: '{"verdi_nok":899.6,"kategori":"Ukjent"}' }] }; } } } };
  const r = await estimate({ navn: "Apple AirPods Pro (2. generasjon)", tilstand: "Pent brukt" }, fake);
  assert.deepEqual(r, { verdi_nok: 900, kategori: "Annet" });
  assert.match(sent.messages[0].content, /AirPods Pro/);
  assert.match(sent.messages[0].content, /Pent brukt/);
  await assert.rejects(estimate({ navn: " " }, fake), InputError);
  await assert.rejects(estimate({ navn: "x", tilstand: "Knust" }, fake), InputError);
  assert.equal(estimateParams({ navn: "x" }, "claude-haiku-5-5").fallbacks, undefined);
});

test("API: estimate krever tilgang og gir 400 ved manglende navn", async () => {
  await withServer({ password: "pw", verifyToken: null, estimateFn: (b) => estimate(b, { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"verdi_nok":500,"kategori":"Elektronikk"}' }] }) } } }) }, async (url) => {
    const call = (body, pw) => fetch(url + "/api/estimate", { method: "POST", headers: { "content-type": "application/json", ...(pw && { "x-app-password": pw }) }, body: JSON.stringify(body) });
    assert.equal((await call({ navn: "TV" })).status, 401);
    assert.equal((await call({}, "pw")).status, 400);
    const ok = await call({ navn: "TV" }, "pw");
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { verdi_nok: 500, kategori: "Elektronikk" });
  });
});

test("push: VAPID-nøkler avledes stabilt fra APP_PASSWORD", async () => {
  const { vapidKeys } = await import("../push.js");
  const a = vapidKeys({ APP_PASSWORD: "abc" }), b = vapidKeys({ APP_PASSWORD: "abc" });
  assert.deepEqual(a, b);
  assert.equal(Buffer.from(a.publicKey, "base64url").length, 65);
  assert.notDeepEqual(vapidKeys({ APP_PASSWORD: "annet" }), a);
  assert.equal(vapidKeys({}), null);
});

test("push: varsel går til den andre parten med riktig tekst", async () => {
  const { vapidKeys, createNotifier } = await import("../push.js");
  const calls = [], sent = [];
  const fetchFn = async (u, o) => {
    calls.push([u, o?.headers?.authorization]);
    if (u.includes("/rest/v1/laan")) return { ok: true, json: async () => [{ navn: "Telt", status: "ventende", laaner_email: "jesper@x.no", eier_email: "morten@x.no", til_dato: "2026-12-20" }] };
    return { ok: true, json: async () => [{ endpoint: "https://push/1", p256dh: "p", auth: "a" }] };
  };
  const notify = createNotifier({ url: "https://s.co", key: "pub", vapid: vapidKeys({ APP_PASSWORD: "x" }), fetchFn, send: async (sub, payload) => sent.push([sub.endpoint, JSON.parse(payload)]) });
  const id = "6f1c1f9e-2b7a-4c1e-9a7e-0d6b2f3c4a5b";
  assert.equal(await notify("tok", id), 1);
  assert.equal(sent[0][0], "https://push/1");
  assert.match(sent[0][1].body, /jesper vil låne Telt til 2026-12-20/);
  assert.ok(calls.every(([, a]) => a === "Bearer tok"));
  await assert.rejects(notify("tok", "x'; drop"), (e) => e.status === 400);
});

test("fart: uten tenking og lav effort på Haiku, ikke disabled på modeller som avviser det", () => {
  const img = { image: PNG, mediaType: "image/png" };
  const h = requestParams(img, "claude-haiku-5-5");
  assert.deepEqual(h.thinking, { type: "disabled" });
  assert.equal(h.output_config.effort, "low");
  assert.equal(requestParams(img, "claude-opus-5-5").thinking, undefined);
  assert.deepEqual(estimateParams({ navn: "x" }, "claude-haiku-5-5").thinking, { type: "disabled" });
});

test("én ting: egen instruks, bare én oppføring og ingen ramme", async () => {
  const p = requestParams({ image: PNG, mediaType: "image/png", mode: "en" }, "claude-haiku-5-5");
  assert.match(p.messages[0].content[1].text, /nøyaktig én oppføring/);
  const two = '{"gjenstander":[{"navn":"a","sikkerhet":0.9,"verdi_nok":1,"boks":{"x1":0,"y1":0,"x2":0,"y2":0}},{"navn":"b","sikkerhet":0.5,"verdi_nok":1}]}';
  const fake = { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: two }] }) } } };
  const r = await identify({ image: PNG, mediaType: "image/png", width: 10, height: 10, mode: "en" }, fake);
  assert.equal(r.gjenstander.length, 1);
  assert.equal(r.gjenstander[0].boks, null);
  assert.throws(() => validateImage({ image: PNG, mediaType: "image/png", mode: "alle" }), InputError);
});

test("kreditt: pakkene dekker bare kostnad og gebyr", async () => {
  const { packages } = await import("../vipps.js");
  assert.deepEqual(packages(), [{ kr: 20, bilder: 1840 }, { kr: 50, bilder: 4750 }, { kr: 100, bilder: 9601 }]);
});

test("kreditt: tom saldo gir 402, vellykket bilde trekker ett, alle trekkes likt", async () => {
  let saldo = 1; const rpc = [];
  const fetchFn = async (u) => {
    rpc.push(u.split("/rpc/")[1]);
    if (u.endsWith("min_kreditt")) return { ok: true, json: async () => saldo };
    if (u.endsWith("bruk_bilde")) { saldo--; return { ok: true, json: async () => saldo }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const verifyToken = async (t) => t === "eier" ? { id: "e", email: "e@x", free: true } : { id: "u", email: "u@x", free: false };
  await withServer({ password: "", verifyToken, kreditt: true, supabase: { url: "https://s.co", key: "k" }, fetchFn, identifyFn: async () => ({ gjenstander: [] }) }, async (url) => {
    const call = (tok) => fetch(url + "/api/identify", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` }, body: "{}" });
    const a = await call("bruker"); assert.equal(a.status, 200); assert.equal((await a.json()).bilderIgjen, 0);
    const b = await call("bruker"); assert.equal(b.status, 402);
    const c = await call("eier"); assert.equal(c.status, 402);
    assert.deepEqual(rpc, ["min_kreditt", "bruk_bilde", "min_kreditt", "min_kreditt"]);
    const k = await (await fetch(url + "/api/kreditt", { headers: { authorization: "Bearer eier" } })).json();
    assert.equal(k.gratis, false); assert.equal(k.aktiv, true); assert.equal(k.bilder, 0);
  });
});

test("vipps: godkjent betaling trekkes og fullføres én gang", async () => {
  const ref = "eiendel-6f1c1f9e-2b7a-4c1e-9a7e-0d6b2f3c4a5b";
  const calls = []; let status = "startet";
  const fetchFn = async (u, o = {}) => {
    calls.push([o.method || "GET", u.replace("https://s.co", "")]);
    if (u.includes("/rest/v1/kjop?")) return { ok: true, status: 200, json: async () => [{ user_id: "u", belop_ore: 2000, bilder: 1850, status }] };
    if (u.endsWith("fullfor_kjop")) { status = "betalt"; return { ok: true, status: 200, json: async () => 1900 }; }
    if (u.endsWith("min_kreditt")) return { ok: true, json: async () => 1900 };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const vcalls = [];
  const vipps = { get: async () => ({ state: "AUTHORIZED" }), capture: async (r, ore) => vcalls.push(["capture", r, ore]), create: async () => ({}) };
  const verifyToken = async () => ({ id: "u", email: "u@x", free: false });
  await withServer({ password: "", verifyToken, kreditt: true, supabase: { url: "https://s.co", key: "k" }, serviceKey: "svc", vipps, fetchFn }, async (url) => {
    const get = () => fetch(`${url}/api/vipps/status/${ref}`, { headers: { authorization: "Bearer t" } }).then((r) => r.json());
    assert.deepEqual(await get(), { status: "betalt", bilder: 1850, saldo: 1900 });
    assert.deepEqual(vcalls, [["capture", ref, 2000]]);
    const again = await get();
    assert.equal(again.status, "betalt"); assert.equal(vcalls.length, 1);
    const bad = await fetch(`${url}/api/vipps/status/xyz`, { headers: { authorization: "Bearer t" } });
    assert.equal(bad.status, 400);
  });
});

test("vipps-klient: henter token og sender riktig betaling", async () => {
  const { vippsClient } = await import("../vipps.js");
  const calls = [];
  const fetchFn = async (u, o) => {
    calls.push({ u, h: o.headers, b: o.body && JSON.parse(o.body) });
    if (u.endsWith("/accesstoken/get")) return { ok: true, json: async () => ({ access_token: "AT", expires_in: 3600 }) };
    return { ok: true, json: async () => ({ redirectUrl: "https://vipps/pay", reference: "r" }) };
  };
  const v = vippsClient({ clientId: "c", clientSecret: "s", subKey: "k", msn: "123", base: "https://apitest.vipps.no" }, fetchFn);
  const p = await v.create({ reference: "eiendel-x", ore: 2000, returnUrl: "https://app/?betaling=eiendel-x", text: "1850 bilder" });
  assert.equal(p.redirectUrl, "https://vipps/pay");
  assert.equal(calls[0].h.client_id, "c");
  assert.equal(calls[1].u, "https://apitest.vipps.no/epayment/v1/payments");
  assert.equal(calls[1].h.authorization, "Bearer AT");
  assert.equal(calls[1].h["Idempotency-Key"], "eiendel-x");
  assert.deepEqual(calls[1].b.amount, { currency: "NOK", value: 2000 });
  assert.equal(calls[1].b.userFlow, "WEB_REDIRECT");
  await v.get("eiendel-x");
  assert.equal(calls.length, 3); // token gjenbrukes
});

test("/om og /salgsbetingelser er offentlige og viser selger, priser og angrerett", async () => {
  const selger = { navn: "Test & Co AS", orgnr: "123 456 789", adresse: "Gata 1, 0001 Oslo", epost: "post@test.no", telefon: "" };
  await withServer({ password: "hemmelig", selger, pakker: [{ kr: 20, bilder: 1840 }] }, async (url) => {
    const om = await fetch(url + "/om");
    assert.equal(om.status, 200);
    const omTxt = await om.text();
    assert.match(omTxt, /Test &amp; Co AS/); assert.match(omTxt, /123 456 789/); assert.match(omTxt, /20 kr/); assert.match(omTxt, /1\s840/);
    const sb = await (await fetch(url + "/salgsbetingelser")).text();
    for (const ord of ["Betaling", "Angrerett", "Retur", "reklamasjon", "post@test.no"]) assert.match(sb, new RegExp(ord));
  });
});

test("/personvern er offentlig, og konto kan slettes med service-nøkkel", async () => {
  const calls = [];
  const fetchFn = async (u, o = {}) => { calls.push([o.method || "GET", u.replace("https://s.co", "")]); return { ok: true, status: 200, json: async () => null }; };
  const verifyToken = async () => ({ id: "u1", email: "A@x.no", free: false });
  await withServer({ password: "", verifyToken, supabase: { url: "https://s.co", key: "k" }, serviceKey: "sk", fetchFn, selger: { navn: "S", epost: "s@x.no" } }, async (url) => {
    const pv = await (await fetch(url + "/personvern")).text();
    for (const ord of ["Behandlingsansvarlig", "Anthropic", "Datatilsynet", "Slette", "s@x.no"]) assert.match(pv, new RegExp(ord, "i"));
    assert.equal((await fetch(url + "/api/konto", { method: "DELETE" })).status, 401);
    const r = await fetch(url + "/api/konto", { method: "DELETE", headers: { authorization: "Bearer t" } });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, [["DELETE", "/rest/v1/husstand?email=eq.a%40x.no"], ["DELETE", "/auth/v1/admin/users/u1"]]);
  });
});

test("bakgrunn: fullfører betalte kjøp og sender påminnelser én gang", async () => {
  const { createJobs } = await import("../bakgrunn.js");
  const calls = [], sent = [];
  const laan = [
    { id: "l1", navn: "Drill", til_dato: "2026-12-13", eier_id: "e", laaner_id: "m", eier_email: "jesper@x", laaner_email: "morten@x", paaminnet: null },
    { id: "l2", navn: "Telt", til_dato: "2026-12-10", eier_id: "e", laaner_id: "m", eier_email: "jesper@x", laaner_email: "morten@x", paaminnet: null },
  ];
  const sbServer = async (path, o = {}) => {
    calls.push([o.method || "GET", path.split("?")[0]]);
    if (path.startsWith("/rest/v1/kjop?status=eq.startet")) return [{ reference: "r1", belop_ore: 2000 }, { reference: "r2", belop_ore: 5000 }];
    if (path.startsWith("/rest/v1/laan?status")) return laan.filter((l) => !l.done);
    if (path.startsWith("/rest/v1/laan?id=eq.")) { const l = laan.find((x) => path.includes(x.id)); l.paaminnet = o.body.paaminnet; return null; }
    if (path.startsWith("/rest/v1/push_subs")) return [{ endpoint: "https://p/" + path.match(/in\.\((.*)\)/)[1], p256dh: "k", auth: "a" }];
    return null;
  };
  const vipps = { get: async (r) => ({ state: r === "r1" ? "AUTHORIZED" : "ABORTED" }), capture: async (r, o) => calls.push(["capture", r, o]) };
  const send = async (sub, payload) => { sent.push([sub.endpoint, JSON.parse(payload).title]); };
  const j = createJobs({ sbServer, vipps, vapid: { publicKey: "p", privateKey: "q" }, send, now: () => new Date("2026-12-12T13:00:00Z") });
  await j.tick();
  assert.ok(calls.some((c) => c[0] === "capture" && c[1] === "r1" && c[2] === 2000));
  assert.ok(calls.some((c) => c[0] === "POST" && c[1] === "/rest/v1/rpc/fullfor_kjop"));
  assert.ok(calls.some((c) => c[0] === "PATCH" && c[1] === "/rest/v1/kjop"));
  assert.deepEqual(sent, [["https://p/m", "Husk å levere i morgen"], ["https://p/m", "Fristen er passert"], ["https://p/e", "Ikke levert ennå"]]);
  assert.equal(laan[0].paaminnet, "for"); assert.equal(laan[1].paaminnet, "sen");
  sent.length = 0;
  await j.paaminnelser();
  assert.equal(sent.length, 0, "ingen dobbel påminnelse");
});
