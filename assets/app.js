/* Hotel room GST helper — DOM wiring. All arithmetic lives in gst.js. No network. */
(function () {
  "use strict";
  var G = window.HotelGST;
  var KEY = "omsme-hotel-gst-v1";
  var $ = function (id) { return document.getElementById(id); };
  var fmt = G.formatINR, pct = G.formatRate;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function niceDate(iso) {
    if (!G.isISODate(iso)) return iso || "";
    var m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return +iso.slice(8) + " " + m[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4);
  }
  // Money/rate strings -> BigInt; a bad entry counts as 0 and is reported where it matters.
  function money(id) { var v = G.parseMoney($(id).value); return v == null ? 0n : v; }

  // ---------- persisted state (BigInts stored as strings) ----------

  function defaults() {
    return {
      hotel: { name: "", gstin: "", addr: "", sac: "996311", inv: "INV/{FY}/", rv: "RV/{FY}/" },
      regimes: G.DEFAULT_REGIMES.map(function (r) {
        return { from: r.from, threshold: G.formatINR(r.threshold, true).replace(/,/g, ""), low: pct(r.lowBp).slice(0, -1), lowItc: r.lowItc, high: pct(r.highBp).slice(0, -1) };
      }),
      restSpec: "18", restOther: "5", advFallback: "18",
      register: [], log: []
    };
  }
  var S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || defaults(); } catch (e) { S = defaults(); }
  var D = defaults();
  Object.keys(D).forEach(function (k) { if (S[k] == null) S[k] = D[k]; });
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked: page still works */ } }

  // Rate table as BigInt regimes; returns { regimes, errors }.
  function regimes() {
    var out = [], errs = [];
    S.regimes.forEach(function (r, i) {
      var t = G.parseMoney(r.threshold), lo = G.parseRate(r.low), hi = G.parseRate(r.high);
      if (!G.isISODate(r.from) || t == null || lo == null || hi == null || lo > hi) { errs.push("Rate row " + (i + 1) + " is incomplete or its low rate is above its high rate; it is ignored."); return; }
      out.push({ from: r.from, label: "from " + niceDate(r.from), threshold: t, lowBp: lo, lowItc: !!r.lowItc, highBp: hi });
    });
    return { regimes: out, errors: errs };
  }
  function rateVal(s, dflt) { var v = G.parseRate(s); return v == null ? dflt : v; }

  // ---------- 1. property ----------

  var hotelFields = { "p-name": "name", "p-gstin": "gstin", "p-addr": "addr", "p-sac": "sac", "p-inv": "inv", "p-rv": "rv" };
  Object.keys(hotelFields).forEach(function (id) {
    $(id).value = S.hotel[hotelFields[id]] || "";
    $(id).addEventListener("input", function () { S.hotel[hotelFields[id]] = $(id).value.trim(); save(); hotelChanged(); });
  });
  function hotelGstin() { return S.hotel.gstin ? G.checkGstin(S.hotel.gstin) : { ok: false, error: "Enter your GSTIN to fill the place of supply and SGST/UTGST." }; }
  function hotelChanged() {
    var g = hotelGstin();
    $("p-gstin-msg").textContent = g.ok ? "State: " + g.stateName + " (" + g.state + ") · second half is " + g.levy : g.error;
    $("p-gstin-msg").className = "fine" + (g.ok ? "" : " bad");
    renderInvoice(); renderAdvance(); setSerials(false);
  }

  function renderRegimes() {
    var tb = $("regimes").tBodies[0];
    tb.innerHTML = S.regimes.map(function (r, i) {
      return "<tr data-i='" + i + "'>" +
        "<td><input type='date' data-k='from' value='" + esc(r.from) + "' aria-label='Row " + (i + 1) + " in force from'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='threshold' value='" + esc(r.threshold) + "' aria-label='Row " + (i + 1) + " threshold'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='low' value='" + esc(r.low) + "' aria-label='Row " + (i + 1) + " low rate'></td>" +
        "<td><input type='checkbox' data-k='lowItc'" + (r.lowItc ? " checked" : "") + " aria-label='Row " + (i + 1) + " ITC on low slab'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='high' value='" + esc(r.high) + "' aria-label='Row " + (i + 1) + " high rate'></td></tr>";
    }).join("");
    $("r-spec").value = S.restSpec; $("r-other").value = S.restOther; $("r-adv").value = S.advFallback;
    rateMsg();
  }
  function rateMsg() { $("r-msg").textContent = regimes().errors.join(" "); }
  $("regimes").addEventListener("input", function (e) {
    var k = e.target.getAttribute("data-k"), tr = e.target.closest("tr");
    if (!k || !tr) return;
    S.regimes[+tr.getAttribute("data-i")][k] = e.target.type === "checkbox" ? e.target.checked : e.target.value.trim();
    save(); rateMsg(); renderAll();
  });
  [["r-spec", "restSpec"], ["r-other", "restOther"], ["r-adv", "advFallback"]].forEach(function (p) {
    $(p[0]).addEventListener("input", function () { S[p[1]] = $(p[0]).value.trim(); save(); renderAll(); });
  });
  $("r-add").addEventListener("click", function () {
    var last = S.regimes[S.regimes.length - 1] || D.regimes[1];
    S.regimes.push({ from: today(), threshold: last.threshold, low: last.low, lowItc: last.lowItc, high: last.high });
    save(); renderRegimes(); renderAll();
  });
  $("r-reset").addEventListener("click", function () {
    var d = defaults(); S.regimes = d.regimes; S.restSpec = D.restSpec; S.restOther = D.restOther; S.advFallback = D.advFallback;
    save(); renderRegimes(); renderAll();
  });

  // ---------- 2. rate check ----------

  function renderCheck() {
    var bad = ["c-rate", "c-extra", "c-disc"].filter(function (id) { return G.parseMoney($(id).value) == null; });
    var note = $("c-note"), tb = $("c-table");
    note.hidden = true; tb.innerHTML = "";
    if (bad.length) { $("c-v").textContent = "—"; $("c-sub").textContent = "Enter amounts as plain numbers, e.g. 7500 or 7,500.50."; return; }
    var c = G.rateCheck({ date: $("c-date").value, rate: money("c-rate"), extra: money("c-extra"), discount: money("c-disc"), inclusive: $("c-incl").checked, regimes: regimes().regimes });
    if (!c.ok) {
      $("c-v").textContent = "Check";
      $("c-sub").textContent = c.error;
      if (c.deadZone) { note.hidden = false; note.textContent = "Inclusive prices above " + fmt(c.deadZone.above) + " and up to " + fmt(c.deadZone.upTo) + " per night fall between the slabs. Quote at most " + fmt(c.deadZone.above) + " or more than " + fmt(c.deadZone.upTo) + " inclusive, or quote the room exclusive of GST."; }
      return;
    }
    var half = c.slab.rateBp / 2n, levy = hotelGstin().ok ? hotelGstin().levy : "SGST";
    $("c-v").textContent = pct(c.slab.rateBp);
    $("c-sub").textContent = "CGST " + pct(half) + " + " + levy + " " + pct(half) + " · " + (c.slab.itc ? "input tax credit allowed" : G.noItcText($("c-date").value)) + " · rate row " + c.regime.label;
    var rows = [
      ["Transaction value per unit per day", fmt(c.value)],
      ["Slab", c.slab.band === "low" ? "Up to " + fmt(c.regime.threshold) : "Above " + fmt(c.regime.threshold)],
      ["CGST " + pct(half), fmt(c.tax.central)],
      [levy + " " + pct(half), fmt(c.tax.state)]
    ];
    tb.innerHTML = rows.map(function (r) { return "<tr><td>" + esc(r[0]) + "</td><td class='num'>" + esc(r[1]) + "</td></tr>"; }).join("") +
      "<tr class='total'><td>Guest pays per night</td><td class='num'>" + esc(fmt(c.total)) + "</td></tr>";
    var gap = c.value <= c.regime.threshold ? null : c.value - c.regime.threshold;
    if (gap != null && gap <= 50000n) { note.hidden = false; note.textContent = "Only " + fmt(gap) + " over the threshold. A discount of that much recorded on the invoice would move this room into the lower slab."; }
  }
  ["c-date", "c-rate", "c-extra", "c-disc", "c-incl"].forEach(function (id) { $(id).addEventListener("input", renderCheck); });

  // ---------- documents ----------

  function partyBlock(title, name, addr, gstin) {
    return "<div><div class='dk'>" + title + "</div><b>" + esc(name || "—") + "</b>" + (addr ? "<br>" + esc(addr) : "") +
      (gstin ? "<br>GSTIN: " + esc(gstin) : "<br><span class='dk'>Unregistered</span>") + "</div>";
  }
  function docHead(kind, no, date) {
    var g = hotelGstin(), h = S.hotel;
    return "<div class='dochead'><div><h3>" + kind + "</h3><div class='dk'>No. " + esc(no || "—") + " · Date " + esc(niceDate(date)) + "</div></div>" +
      "<div class='docright'>Place of supply: " + (g.ok ? esc(g.stateName) + " (" + g.state + ")" : "—") + "<br>Tax payable on reverse charge: No</div></div>" +
      "<div class='parties'>" + partyBlock("Supplier", h.name, h.addr, g.ok ? g.gstin : h.gstin) + "</div>";
  }
  function signLine() {
    return "<div class='sign'>For " + esc(S.hotel.name || "the supplier") + "<br><br>Authorised signatory</div>";
  }

  // ---------- 3. invoice ----------

  var lines = [];
  function blankLine(desc) { return { desc: desc || "", checkIn: $("i-date").value || today(), nights: "1", rate: "", extra: "0", discount: "0" }; }
  function renderLines() {
    $("lines").tBodies[0].innerHTML = lines.map(function (l, i) {
      var n = i + 1;
      return "<tr data-i='" + i + "'>" +
        "<td><input type='text' data-k='desc' value='" + esc(l.desc) + "' placeholder='Deluxe room 101' aria-label='Room " + n + " description'></td>" +
        "<td><input type='date' data-k='checkIn' value='" + esc(l.checkIn) + "' aria-label='Room " + n + " check-in'></td>" +
        "<td><input type='number' min='1' max='366' step='1' data-k='nights' value='" + esc(l.nights) + "' aria-label='Room " + n + " nights'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='rate' value='" + esc(l.rate) + "' aria-label='Room " + n + " rate per night'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='extra' value='" + esc(l.extra) + "' aria-label='Room " + n + " extra bed per night'></td>" +
        "<td><input type='text' inputmode='decimal' data-k='discount' value='" + esc(l.discount) + "' aria-label='Room " + n + " discount per night'></td>" +
        "<td><button type='button' class='btn ghost rm' data-rm aria-label='Remove room " + n + "'>×</button></td></tr>";
    }).join("");
  }
  $("lines").addEventListener("input", function (e) {
    var k = e.target.getAttribute("data-k"), tr = e.target.closest("tr");
    if (k && tr) { lines[+tr.getAttribute("data-i")][k] = e.target.value; renderInvoice(); }
  });
  $("lines").addEventListener("click", function (e) {
    if (!e.target.hasAttribute("data-rm")) return;
    lines.splice(+e.target.closest("tr").getAttribute("data-i"), 1);
    if (!lines.length) lines.push(blankLine());
    renderLines(); renderInvoice();
  });
  $("i-addline").addEventListener("click", function () { lines.push(blankLine()); renderLines(); renderInvoice(); });

  var lastInvoice = null;
  function renderInvoice() {
    var errs = [], parsed = lines.map(function (l, i) {
      var p = { desc: l.desc.trim(), checkIn: l.checkIn, nights: Number(l.nights), rate: G.parseMoney(l.rate), extra: G.parseMoney(l.extra), discount: G.parseMoney(l.discount) };
      ["rate", "extra", "discount"].forEach(function (k) { if (p[k] == null) { errs.push("Room " + (i + 1) + ": " + k + " is not a valid amount."); p[k] = 0n; } });
      return p;
    });
    var adv = G.parseMoney($("i-adv").value);
    if (adv == null) { errs.push("Advance is not a valid amount."); adv = 0n; }
    var R = regimes();
    var inv = G.computeInvoice(parsed, { regimes: R.regimes, inclusive: $("i-incl").checked, advance: adv });
    errs = errs.concat(inv.errors);
    var g = hotelGstin(), levy = g.ok ? g.levy : "SGST";
    if (!g.ok) errs.push("Supplier GSTIN: " + g.error);
    var gg = $("i-ggstin").value.trim(), ggc = gg ? G.checkGstin(gg) : null;
    $("i-ggstin-msg").textContent = ggc ? (ggc.ok ? "Guest registered in " + ggc.stateName + " — still CGST + " + levy + ": place of supply is the hotel." : ggc.error) : "";
    $("i-ggstin-msg").className = "fine" + (ggc && !ggc.ok ? " bad" : "");
    if (ggc && !ggc.ok) errs.push("Guest GSTIN: " + ggc.error);
    var no = $("i-no").value.trim();
    if (!G.validSerial(no)) errs.push("Invoice number must be 1–16 characters: letters, digits, '-' or '/'.");
    else if (S.register.some(function (d) { return d.no === no && d.type === "Tax invoice"; })) errs.push("Invoice number " + no + " is already in the register.");
    if (!G.isISODate($("i-date").value)) errs.push("Enter the invoice date.");
    if (adv > 0n && !$("i-advref").value.trim()) errs.push("Name the receipt voucher the advance is adjusted against.");

    var sac = esc(S.hotel.sac || "9963");
    var body = inv.rows.map(function (r) {
      var nightTxt = r.nights + (r.nights === 1 ? " night" : " nights") + " · " + niceDate(r.from) + (r.nights > 1 ? " – " + niceDate(r.to) : "");
      return "<tr><td>" + esc(r.desc) + "<div class='dk'>" + esc(nightTxt) + (r.discount > 0n ? " · " + esc(fmt(r.gross)) + " less discount " + esc(fmt(r.discount)) + " per night" : "") + "</div></td>" +
        "<td>" + sac + "</td><td class='num'>" + r.nights + "</td><td class='num'>" + esc(fmt(r.value)) + "</td><td class='num'>" + esc(fmt(r.taxable)) + "</td>" +
        "<td class='num'>" + pct(r.rateBp / 2n) + "<br>" + esc(fmt(r.central)) + "</td><td class='num'>" + pct(r.rateBp / 2n) + "<br>" + esc(fmt(r.state)) + "</td><td class='num'>" + esc(fmt(r.total)) + "</td></tr>";
    }).join("");
    var html = docHead("Tax invoice", no, $("i-date").value) +
      "<div class='parties'>" + partyBlock("Recipient", $("i-guest").value.trim(), $("i-gaddr").value.trim(), ggc && ggc.ok ? ggc.gstin : "") + "</div>" +
      "<div tabindex='0' class='tablewrap'><table class='breakdown doctable'><thead><tr><th>Description</th><th>SAC</th><th class='num'>Qty (unit-days)</th><th class='num'>Value / unit / day</th><th class='num'>Taxable value</th><th class='num'>CGST</th><th class='num'>" + levy + "</th><th class='num'>Total</th></tr></thead><tbody>" + body + "</tbody></table></div>" +
      "<table class='breakdown totals'><tbody>" +
      "<tr><td>Taxable value</td><td class='num'>" + esc(fmt(inv.taxable)) + "</td></tr>" +
      "<tr><td>CGST</td><td class='num'>" + esc(fmt(inv.central)) + "</td></tr>" +
      "<tr><td>" + levy + "</td><td class='num'>" + esc(fmt(inv.state)) + "</td></tr>" +
      "<tr class='total'><td>Invoice total</td><td class='num'>" + esc(fmt(inv.total)) + "</td></tr>" +
      (inv.advance > 0n ? "<tr><td>Less advance received (voucher " + esc($("i-advref").value.trim()) + ")</td><td class='num'>" + esc(fmt(inv.advance)) + "</td></tr><tr class='total'><td>Balance payable</td><td class='num'>" + esc(fmt(inv.balance)) + "</td></tr>" : "") +
      "</tbody></table>" +
      (inv.mixedNoItc ? "<p class='dk'>This invoice has room-nights in a no-ITC slab and others with ITC: input tax credit used for the no-ITC supplies must be reversed in your returns" + (inv.boughtInItc ? ", except, for nights from " + G.BOUGHT_IN_ROOM_ITC.fromLabel + ", credit on accommodation bought from another hotel, up to " + pct(G.BOUGHT_IN_ROOM_ITC.capBp) + " of its value" : "") + ".</p>" : "") +
      signLine();
    $("i-doc").innerHTML = html;
    var errBox = $("i-err");
    errBox.hidden = !errs.length;
    errBox.innerHTML = errs.length ? "<b>Fix before issuing:</b><ul>" + errs.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>" : "";
    $("i-issue").disabled = !!errs.length || !inv.rows.length;
    lastInvoice = errs.length ? null : { inv: inv, no: no, levy: levy };
  }
  ["i-date", "i-no", "i-ggstin", "i-guest", "i-gaddr", "i-incl", "i-adv", "i-advref"].forEach(function (id) { $(id).addEventListener("input", renderInvoice); });
  $("i-date").addEventListener("change", function () { setSerials(false); });
  $("i-issue").addEventListener("click", function () {
    var L = lastInvoice;
    if (!L) return;
    var v = L.inv;
    S.register.push({ type: "Tax invoice", no: L.no, date: $("i-date").value, guest: $("i-guest").value.trim(), gstin: $("i-ggstin").value.trim().toUpperCase(),
      taxable: String(v.taxable), central: String(v.central), state: String(v.state), total: String(v.total), advance: String(v.advance), advRef: $("i-advref").value.trim(),
      rates: v.rows.map(function (r) { return pct(r.rateBp); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(" + "), issued: new Date().toISOString() });
    save(); renderRegister(); renderInvoice();
    $("i-msg").textContent = "Invoice " + L.no + " saved to the register. Print it now, then start a new invoice.";
  });
  $("i-new").addEventListener("click", function () {
    lines = [blankLine()]; ["i-guest", "i-gaddr", "i-ggstin", "i-advref"].forEach(function (id) { $(id).value = ""; }); $("i-adv").value = "0";
    $("i-msg").textContent = ""; setSerials(true); renderLines(); renderInvoice();
  });
  $("i-print").addEventListener("click", function () { printHTML($("i-doc").innerHTML); });

  // ---------- 4. advance receipt voucher ----------

  var lastAdvance = null;
  function advanceRate() {
    var fallback = rateVal(S.advFallback, 1800n);
    var known = document.querySelector("input[name=a-basis]:checked").value === "known";
    if (!known) return { bp: fallback, why: "rate not determinable when received — fallback rate" };
    var v = G.parseMoney($("a-val").value), stay = $("a-stay").value;
    if (v == null || v <= 0n || !G.isISODate(stay)) return { error: "Enter the room value per night and the first night of the stay, or choose 'not determinable'." };
    var reg = G.regimeFor(stay, regimes().regimes);
    if (!reg) return { error: "No rate row covers " + stay + "." };
    var s = G.slab(v, reg);
    return { bp: s.rateBp, why: "room value " + fmt(v) + " per night, " + reg.label };
  }
  function renderAdvance() {
    var errs = [], amt = G.parseMoney($("a-amt").value);
    if (amt == null || amt <= 0n) { errs.push("Enter the amount received."); amt = 0n; }
    var r = advanceRate();
    if (r.error) errs.push(r.error);
    var g = hotelGstin(), levy = g.ok ? g.levy : "SGST";
    if (!g.ok) errs.push("Supplier GSTIN: " + g.error);
    var gg = $("a-ggstin").value.trim(), ggc = gg ? G.checkGstin(gg) : null;
    if (ggc && !ggc.ok) errs.push("Guest GSTIN: " + ggc.error);
    var no = $("a-no").value.trim();
    if (!G.validSerial(no)) errs.push("Voucher number must be 1–16 characters: letters, digits, '-' or '/'.");
    else if (S.register.some(function (d) { return d.no === no && d.type === "Receipt voucher"; })) errs.push("Voucher number " + no + " is already in the register.");
    if (!G.isISODate($("a-date").value)) errs.push("Enter the date the advance was received.");
    var a = G.computeAdvance(amt, r.bp || 0n);
    $("a-doc").innerHTML = docHead("Receipt voucher (advance)", no, $("a-date").value) +
      "<div class='parties'>" + partyBlock("Received from", $("a-guest").value.trim(), $("a-gaddr").value.trim(), ggc && ggc.ok ? ggc.gstin : "") + "</div>" +
      "<p>Advance towards hotel accommodation service, SAC " + esc(S.hotel.sac || "9963") + (r.why ? " · rate " + esc(pct(a.rateBp)) + " (" + esc(r.why) + ")" : "") + ".</p>" +
      "<table class='breakdown totals'><tbody>" +
      "<tr><td>Amount received</td><td class='num'>" + esc(fmt(a.amount)) + "</td></tr>" +
      "<tr><td>Taxable value</td><td class='num'>" + esc(fmt(a.taxable)) + "</td></tr>" +
      "<tr><td>CGST " + pct(a.rateBp / 2n) + "</td><td class='num'>" + esc(fmt(a.central)) + "</td></tr>" +
      "<tr><td>" + levy + " " + pct(a.rateBp / 2n) + "</td><td class='num'>" + esc(fmt(a.state)) + "</td></tr>" +
      "</tbody></table><p class='dk'>To be adjusted against the tax invoice for the stay.</p>" + signLine();
    var errBox = $("a-err");
    errBox.hidden = !errs.length;
    errBox.innerHTML = errs.length ? "<b>Fix before issuing:</b><ul>" + errs.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>" : "";
    $("a-issue").disabled = !!errs.length;
    lastAdvance = errs.length ? null : { a: a, no: no };
  }
  ["a-date", "a-no", "a-amt", "a-guest", "a-gaddr", "a-ggstin", "a-val", "a-stay"].forEach(function (id) { $(id).addEventListener("input", renderAdvance); });
  document.querySelectorAll("input[name=a-basis]").forEach(function (r) { r.addEventListener("change", renderAdvance); });
  $("a-date").addEventListener("change", function () { setSerials(false); });
  $("a-issue").addEventListener("click", function () {
    var L = lastAdvance;
    if (!L) return;
    var a = L.a;
    S.register.push({ type: "Receipt voucher", no: L.no, date: $("a-date").value, guest: $("a-guest").value.trim(), gstin: $("a-ggstin").value.trim().toUpperCase(),
      taxable: String(a.taxable), central: String(a.central), state: String(a.state), total: String(a.amount), advance: "0", advRef: "", rates: pct(a.rateBp), issued: new Date().toISOString() });
    save(); renderRegister(); renderAdvance();
    $("a-msg").textContent = "Voucher " + L.no + " saved. Use its number in “Against receipt voucher no.” on the final invoice.";
  });
  $("a-new").addEventListener("click", function () {
    ["a-guest", "a-gaddr", "a-ggstin"].forEach(function (id) { $(id).value = ""; });
    $("a-msg").textContent = ""; setSerials(true); renderAdvance();
  });
  $("a-print").addEventListener("click", function () { printHTML($("a-doc").innerHTML); });

  // Fill the next serial in each series. force=false only fills when empty or still auto.
  var autoInv = "", autoRv = "";
  function setSerials(force) {
    var used = S.register.map(function (d) { return d.no; });
    var iDate = G.isISODate($("i-date").value) ? $("i-date").value : today();
    var aDate = G.isISODate($("a-date").value) ? $("a-date").value : today();
    var ni = G.nextSerial(G.serialPrefix(S.hotel.inv || "INV/{FY}/", iDate), used);
    var na = G.nextSerial(G.serialPrefix(S.hotel.rv || "RV/{FY}/", aDate), used);
    if (force || !$("i-no").value || $("i-no").value === autoInv) $("i-no").value = ni;
    if (force || !$("a-no").value || $("a-no").value === autoRv) $("a-no").value = na;
    autoInv = ni; autoRv = na;
    renderInvoice(); renderAdvance();
  }

  // ---------- 5. specified premises ----------

  var lastDecision = null;
  function renderPremises() {
    var R = regimes().regimes, tb = $("s-table");
    var fy = $("s-fy").value.trim(), m = /^(\d{4})-(\d{2})$/.exec(fy);
    var ok = m && String((+m[1] + 1) % 100).padStart(2, "0") === m[2];
    var max = G.parseMoney($("s-max").value), turn = G.parseMoney($("s-turn").value), itc = G.parseMoney($("s-itc").value);
    lastDecision = null; tb.innerHTML = "";
    if (!ok || max == null || turn == null || itc == null) {
      $("s-v").textContent = "—";
      $("s-sub").textContent = !ok ? "Enter the financial year as 2026-27." : "Enter amounts as plain numbers.";
      $("s-record").disabled = true; return;
    }
    var reg = G.regimeFor(m[1] + "-04-01", R) || R[R.length - 1];
    if (!reg) { $("s-v").textContent = "—"; $("s-sub").textContent = "The rate table is empty."; $("s-record").disabled = true; return; }
    var spec = rateVal(S.restSpec, 1800n), other = rateVal(S.restOther, 500n);
    var r = G.specifiedPremises({ prevFyMax: max, threshold: reg.threshold, declared: $("s-decl").checked, specifiedBp: spec, otherBp: other });
    var label = { mandatory: "Specified premises", declared: "Specified (by declaration)", not: "Not specified premises" }[r.status];
    $("s-v").textContent = label;
    var fyEnd = (+m[1] + 1) + "-03-31";
    $("s-sub").textContent = r.status === "mandatory"
      ? "Previous-year value above " + fmt(reg.threshold) + " per unit per day: restaurant at " + pct(spec) + " with ITC."
      : r.status === "declared" ? "Opted in by declaration: restaurant at " + pct(spec) + " with ITC." : "Restaurant at " + pct(other) + " " + G.restaurantItcText(false, fyEnd) + ".";
    var rows = [["Restaurant rate", pct(r.restaurantBp) + " " + G.restaurantItcText(r.restaurantItc, fyEnd)], ["Room slabs (from 1 Apr " + m[1] + ")", "≤ " + fmt(reg.threshold) + ": " + pct(reg.lowBp) + (reg.lowItc ? "" : " no ITC" + ((+m[1] + 1) + "-03-31" >= G.BOUGHT_IN_ROOM_ITC.from ? " (from " + G.BOUGHT_IN_ROOM_ITC.fromLabel + ": except rooms bought from another hotel, up to " + pct(G.BOUGHT_IN_ROOM_ITC.capBp) + ")" : "")) + " · above: " + pct(reg.highBp)]];
    var cmp = null;
    if (turn > 0n) {
      cmp = G.restaurantCompare(turn, itc, spec, other);
      rows.push(["Restaurant GST as specified (after ITC)", fmt(cmp.specifiedNet)]);
      rows.push(["Restaurant GST as not specified", fmt(cmp.otherTax)]);
      rows.push(["Cheaper option", cmp.cheaper === "equal" ? "Same either way" : (cmp.cheaper === "specified" ? "Specified, by " : "Not specified, by ") + fmt(cmp.saving)]);
      if (r.status === "mandatory") rows.push(["Note", "No choice this year: the previous-year value test applies."]);
    }
    tb.innerHTML = rows.map(function (x) { return "<tr><td>" + esc(x[0]) + "</td><td class='num'>" + esc(x[1]) + "</td></tr>"; }).join("");
    var dup = S.log.some(function (l) { return l.fy === fy; });
    $("s-msg").textContent = dup ? "A decision for " + fy + " is already in the log; recording again adds a revised entry." : "";
    $("s-record").disabled = false;
    lastDecision = { fy: fy, recorded: today(), prevFyMax: String(max), declared: $("s-decl").checked, declDate: $("s-decldate").value, status: label,
      restaurant: rows[0][1], rooms: rows[1][1], notes: $("s-notes").value.trim() + (cmp ? (($("s-notes").value.trim() ? " | " : "") + "Comparison: specified " + fmt(cmp.specifiedNet) + " vs not " + fmt(cmp.otherTax)) : "") };
  }
  ["s-fy", "s-max", "s-decl", "s-decldate", "s-turn", "s-itc", "s-notes"].forEach(function (id) { $(id).addEventListener("input", renderPremises); });
  $("s-record").addEventListener("click", function () {
    var L = lastDecision;
    if (!L) return;
    S.log.push(L); save(); renderLog(); renderPremises();
    $("s-msg").textContent = "Recorded for " + L.fy + ".";
  });
  function logRows() {
    return S.log.map(function (l) {
      return [l.fy, l.recorded, fmt(BigInt(l.prevFyMax)), l.declared ? "Filed " + (l.declDate || "(date not entered)") : "None", l.status, l.restaurant, l.rooms, l.notes];
    });
  }
  function renderLog() {
    var rows = logRows();
    $("log-table").tBodies[0].innerHTML = rows.length ? rows.map(function (r) {
      return "<tr>" + r.map(function (c, i) { return "<td" + (i === 2 ? " class='num'" : "") + ">" + esc(c) + "</td>"; }).join("") + "</tr>";
    }).join("") : "<tr><td colspan='8' class='dk'>No decisions recorded yet.</td></tr>";
  }
  $("log-csv").addEventListener("click", function () {
    download("specified-premises-log.csv", G.csv([["FY", "Recorded", "Prev-FY max per unit per day", "Declaration", "Status", "Restaurant", "Room slabs", "Notes"]].concat(logRows())), "text/csv");
  });
  $("log-print").addEventListener("click", function () {
    printHTML("<h3>Specified premises — rate-decision log</h3><p>" + esc(S.hotel.name) + " · GSTIN " + esc(S.hotel.gstin) + "</p>" + $("log-table").outerHTML);
  });

  // ---------- 6. register ----------

  function renderRegister() {
    var tb = $("reg-table").tBodies[0];
    tb.innerHTML = S.register.length ? S.register.slice().reverse().map(function (d) {
      return "<tr><td>" + esc(d.type) + "</td><td>" + esc(d.no) + "</td><td>" + esc(d.date) + "</td><td>" + esc(d.guest) + "</td>" +
        ["taxable", "central", "state", "total"].map(function (k) { return "<td class='num'>" + esc(fmt(BigInt(d[k]))) + "</td>"; }).join("") + "</tr>";
    }).join("") : "<tr><td colspan='8' class='dk'>Nothing issued yet.</td></tr>";
  }
  function rupees(p) { return G.formatINR(BigInt(p), true).replace(/,/g, ""); }
  $("reg-csv").addEventListener("click", function () {
    download("gst-document-register.csv", G.csv([["Type", "Number", "Date", "Guest", "Guest GSTIN", "Rates", "Taxable", "CGST", "SGST/UTGST", "Total", "Advance adjusted", "Against voucher"]].concat(
      S.register.map(function (d) { return [d.type, d.no, d.date, d.guest, d.gstin, d.rates, rupees(d.taxable), rupees(d.central), rupees(d.state), rupees(d.total), rupees(d.advance || "0"), d.advRef]; }))), "text/csv");
  });
  $("reg-json").addEventListener("click", function () { download("hotel-gst-backup-" + today() + ".json", JSON.stringify(S, null, 1), "application/json"); });
  $("reg-restore").addEventListener("change", function (e) {
    var f = e.target.files[0]; if (!f) return;
    f.text().then(function (t) {
      var x = JSON.parse(t);
      if (!x || !Array.isArray(x.register) || !Array.isArray(x.log) || !Array.isArray(x.regimes) || !x.hotel) throw new Error("not a backup from this tool");
      x.register.concat(x.log).forEach(function (d) { ["taxable", "central", "state", "total", "prevFyMax"].forEach(function (k) { if (d[k] != null && !/^-?\d+$/.test(String(d[k]))) throw new Error("bad amount in backup"); }); });
      S = x; Object.keys(D).forEach(function (k) { if (S[k] == null) S[k] = D[k]; });
      save(); boot();
      $("reg-msg").textContent = "Backup restored.";
    }).catch(function (err) { $("reg-msg").textContent = "Could not restore: " + err.message + "."; });
    e.target.value = "";
  });
  $("reg-wipe").addEventListener("click", function () {
    if (!window.confirm("Erase the property details, rate table, register and decision log from this browser? Back up first if you need them.")) return;
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    S = defaults(); boot();
    $("reg-msg").textContent = "All data erased from this browser.";
  });

  function download(name, text, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function printHTML(html) {
    $("printdoc").innerHTML = html;
    document.body.classList.add("printing");
    window.print();
  }
  window.addEventListener("afterprint", function () { document.body.classList.remove("printing"); $("printdoc").innerHTML = ""; });

  function renderAll() { renderCheck(); renderInvoice(); renderAdvance(); renderPremises(); }

  function boot() {
    Object.keys(hotelFields).forEach(function (id) { $(id).value = S.hotel[hotelFields[id]] || ""; });
    renderRegimes(); renderRegister(); renderLog();
    hotelChanged(); renderCheck(); renderPremises();
  }

  // first load
  var t = today();
  $("c-date").value = t; $("i-date").value = t; $("a-date").value = t; $("a-stay").value = t;
  // Decisions are made before the year starts (declaration window), so default to next FY.
  var fy = G.fyOf(t), nextStart = +fy.slice(0, 4) + 1;
  $("s-fy").value = nextStart + "-" + String((nextStart + 1) % 100).padStart(2, "0");
  lines = [blankLine("Deluxe room")]; lines[0].rate = "7000";
  renderLines();
  boot();
})();
