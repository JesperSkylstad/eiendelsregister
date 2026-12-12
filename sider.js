// Offentlige sider Vipps krever: om tjenesten (selger, kontakt, priser) og salgsbetingelser.
// Selgeropplysningene settes i miljøvariabler (SELGER_*), så de kan endres i Render uten ny kode.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const tall = (n) => new Intl.NumberFormat("nb-NO").format(n);

export function selger(env = process.env) {
  return {
    navn: env.SELGER_NAVN || "",
    orgnr: env.SELGER_ORGNR || "",
    adresse: env.SELGER_ADRESSE || "",
    epost: env.SELGER_EPOST || "",
    telefon: env.SELGER_TELEFON || "",
  };
}

const side = (tittel, innhold) => `<!doctype html>
<html lang="nb"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(tittel)} – Eiendelsregister</title>
<link rel="icon" href="/icon.svg">
<style>
body{font:16px/1.55 system-ui,-apple-system,sans-serif;max-width:720px;margin:0 auto;padding:24px 18px 60px;color:#1d2433;background:#fbfaf7}
h1{font-size:1.7rem;margin:.2em 0 .6em}h2{font-size:1.15rem;margin:1.6em 0 .4em}
a{color:#1f6f5c}table{border-collapse:collapse;margin:.5em 0}td,th{padding:6px 14px 6px 0;text-align:left;border-bottom:1px solid #e3e0d8}
nav{display:flex;gap:16px;margin-bottom:18px;font-size:.95rem}.box{background:#fff;border:1px solid #e3e0d8;border-radius:12px;padding:14px 16px}
small{color:#5b6475}
</style></head><body>
<nav><a href="/">Åpne appen</a><a href="/om">Om tjenesten</a><a href="/salgsbetingelser">Salgsbetingelser</a></nav>
${innhold}
</body></html>`;

const kontakt = (s) => `<div class="box">
<b>${esc(s.navn) || "[Selger ikke satt]"}</b><br>
${s.orgnr ? `Org.nr. ${esc(s.orgnr)}<br>` : ""}
${s.adresse ? `${esc(s.adresse)}<br>` : ""}
${s.epost ? `E-post: <a href="mailto:${esc(s.epost)}">${esc(s.epost)}</a><br>` : ""}
${s.telefon ? `Telefon: ${esc(s.telefon)}` : ""}
</div>`;

const pristabell = (pakker) => `<table><tr><th>Pris</th><th>Antall bilder</th></tr>
${pakker.map((p) => `<tr><td>${p.kr} kr</td><td>${tall(p.bilder)}</td></tr>`).join("")}
</table><small>Alle priser er i norske kroner inkludert eventuell mva.</small>`;

export function omSide(s, pakker, startpakke) {
  return side("Om tjenesten", `<h1>Eiendelsregister</h1>
<p>Eiendelsregister er en nettapp der du tar bilde av tingene dine, og appen kjenner dem igjen og anslår verdien. Du får en oversikt over eiendelene dine som du kan bruke til forsikring, utlån i husstanden og egen oversikt.</p>
<h2>Hva vi selger</h2>
<p>Vi selger bildepakker (bildekreditt) til gjenkjenning i appen. Ett bilde som blir gjenkjent, trekker ett bilde fra saldoen din. Nye brukere får ${tall(startpakke)} bilder gratis.</p>
<p>Prisene dekker bare det gjenkjenningen og betalingen faktisk koster oss.</p>
${pristabell(pakker)}
<p>Betaling skjer med Vipps. Se <a href="/salgsbetingelser">salgsbetingelsene</a>.</p>
<h2>Kontakt</h2>
${kontakt(s)}`);
}

export function salgsbetingelser(s, pakker) {
  const navn = esc(s.navn) || "selger";
  return side("Salgsbetingelser", `<h1>Salgsbetingelser</h1>
<p><small>Gjelder fra 12. desember 2026.</small></p>
<p>Disse betingelsene gjelder kjøp av bildepakker i Eiendelsregister. Kjøpet er regulert av disse betingelsene og norsk lov, blant annet forbrukerkjøpsloven, angrerettloven og e-handelsloven.</p>

<h2>1. Parter</h2>
<p>Selger:</p>
${kontakt(s)}
<p>Kjøper er personen som er logget inn i appen og gjennomfører kjøpet.</p>

<h2>2. Produkt og pris</h2>
<p>Du kjøper en bildepakke, som er digitalt innhold i form av et antall bildegjenkjenninger i appen. Prisen står ved kjøpsknappen og under. Det kommer ingen andre kostnader i tillegg.</p>
${pristabell(pakker)}

<h2>3. Avtaleinngåelse</h2>
<p>Avtalen er bindende når du har godkjent betalingen i Vipps.</p>

<h2>4. Betaling</h2>
<p>Du betaler med Vipps. Beløpet blir trukket når betalingen er godkjent og bildene er lagt til saldoen din.</p>

<h2>5. Levering</h2>
<p>Bildene legges til saldoen din med en gang betalingen er godkjent. Du ser saldoen under «Meg» i appen. Bildene har ingen utløpsdato så lenge tjenesten er i drift.</p>

<h2>6. Angrerett</h2>
<p>Du har 14 dagers angrerett fra kjøpsdagen. Vil du angre, sender du en e-post til ${s.epost ? `<a href="mailto:${esc(s.epost)}">${esc(s.epost)}</a>` : "selger"} med navnet ditt og hvilken pakke du kjøpte. Du kan bruke <a href="https://www.regjeringen.no/no/dokumenter/standardskjema-for-angrerett/id2410375/">standard angreskjema</a>, men det er ikke påkrevd.</p>
<p>Har du brukt noen av bildene før du angrer, får du tilbake beløpet for de bildene du ikke har brukt. Bilder du har brukt, er levert og blir ikke refundert.</p>

<h2>7. Retur og tilbakebetaling</h2>
<p>Det er digitalt innhold, så det er ingenting å sende tilbake. Ved angring eller godkjent reklamasjon fjerner vi de ubrukte bildene fra saldoen din og betaler tilbake til samme Vipps-konto innen 14 dager.</p>

<h2>8. Feil og reklamasjon</h2>
<p>Hvis det er feil ved det du har kjøpt, for eksempel at bildene ikke kom på saldoen, eller at gjenkjenningen ikke virker, må du si fra innen rimelig tid etter at du oppdaget det. Ta kontakt på e-post, så retter vi feilen, gir deg nye bilder eller betaler tilbake. Bilder som går tapt fordi gjenkjenningen feiler, blir ikke trukket fra saldoen.</p>

<h2>9. Personopplysninger</h2>
<p>Vi bruker bare e-postadressen din og kjøpshistorikken til å levere tjenesten og føre regnskap. Vi selger ikke opplysninger om deg.</p>

<h2>10. Konfliktløsning</h2>
<p>Ta kontakt med oss først, så prøver vi å finne en løsning. Kommer vi ikke til enighet, kan du klage til <a href="https://www.forbrukerradet.no">Forbrukerrådet</a>, som kan mekle.</p>
<p><small>${navn} kan endre disse betingelsene. Endringer gjelder bare kjøp gjort etter at de er publisert.</small></p>`);
}
