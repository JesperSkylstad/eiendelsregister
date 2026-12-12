import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { identify, validateImage, InputError } from "../identify.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function withServer(opts, fn) {
  const server = createApp(opts).listen(0);
  await new Promise((r) => server.once("listening", r));
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}
const post = (url, body) => fetch(url + "/api/identify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("validateImage avviser feil input", () => {
  assert.throws(() => validateImage({ image: "", mediaType: "image/png" }), InputError);
  assert.throws(() => validateImage({ image: PNG, mediaType: "image/bmp" }), InputError);
  assert.throws(() => validateImage({ image: "ikke base64!", mediaType: "image/png" }), InputError);
  assert.doesNotThrow(() => validateImage({ image: PNG, mediaType: "image/png" }));
});

test("identify sender bilde og leser JSON-svar", async () => {
  let sent;
  const fake = { beta: { messages: { create: async (p) => { sent = p; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ navn: "Kaffetrakter", kategori: "Kjøkkenutstyr", merke: "Moccamaster", modell: null, tilstand: "Brukt", verdi_nok: 800.4, beskrivelse: "Sort.", sikkerhet: 1.3 }) }] }; } } } };
  const r = await identify({ image: PNG, mediaType: "image/png" }, fake);
  assert.equal(sent.messages[0].content[0].source.data, PNG);
  assert.equal(sent.model, "claude-opus-5-5");
  assert.equal(r.navn, "Kaffetrakter");
  assert.equal(r.verdi_nok, 800);
  assert.equal(r.sikkerhet, 1);
});

test("identify gir 422 ved avslag", async () => {
  const fake = { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } };
  await assert.rejects(identify({ image: PNG, mediaType: "image/png" }, fake), (e) => e.status === 422);
});

test("API: 400 ved ugyldig bilde, 200 ved suksess", async () => {
  await withServer({ identifyFn: (b) => identify(b, { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"navn":"x","sikkerhet":0.5,"verdi_nok":1}' }] }) } } }) }, async (url) => {
    assert.equal((await post(url, { image: "", mediaType: "image/png" })).status, 400);
    const ok = await post(url, { image: PNG, mediaType: "image/png" });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).navn, "x");
    assert.equal((await fetch(url + "/api/health")).status, 200);
    assert.equal((await fetch(url + "/")).status, 200);
  });
});
