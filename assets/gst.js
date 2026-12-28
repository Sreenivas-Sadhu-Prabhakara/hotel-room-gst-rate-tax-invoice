/* Hotel room GST rate & tax-invoice helper — pure logic, no DOM, no network.
   Money is BigInt paise. Tax rates are BigInt basis points (500n = 5.00%).
   Dates are ISO "YYYY-MM-DD" strings. Works as a browser global (window.HotelGST)
   and as a CommonJS module for node --test. */
(function (root) {
  "use strict";

  var BP = 10000n; // basis points in 100%

  // ---------- numbers & money ----------

  // Non-negative decimal string -> BigInt with `dp` decimals. "" -> 0n; invalid/negative -> null.
  function parseScaled(text, dp) {
    var t = String(text == null ? "" : text).trim().replace(/,/g, "");
    if (t === "") return 0n;
    var m = /^(\d*)(?:\.(\d*))?$/.exec(t);
    if (!m || (m[1] === "" && !m[2])) return null;
    var frac = m[2] || "";
    var v = BigInt((m[1] || "0") + (frac + "0".repeat(dp)).slice(0, dp));
    if (frac.length > dp && frac.charCodeAt(dp) >= 53) v += 1n; // half-up on first dropped digit
    return v;
  }
  function parseMoney(t) { return parseScaled(t, 2); }       // rupees -> paise
  function parseRate(t) { return parseScaled(t, 2); }        // percent -> basis points

  // Integer division rounded half away from zero; d > 0.
  function divRound(n, d) {
    if (d <= 0n) throw new RangeError("divRound: divisor must be positive");
    if (n < 0n) return -divRound(-n, d);
    return (n * 2n + d) / (2n * d);
  }

  // Paise -> "₹1,23,456.78" (Indian digit grouping), no floats involved.
  function formatINR(paise, noSymbol) {
    var neg = paise < 0n, a = neg ? -paise : paise;
    var r = (a / 100n).toString(), p = (a % 100n).toString().padStart(2, "0");
    if (r.length > 3) {
      var head = r.slice(0, -3), tail = r.slice(-3);
      head = head.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
      r = head + "," + tail;
    }
    return (neg ? "-" : "") + (noSymbol ? "" : "₹") + r + "." + p;
  }
  // Basis points -> "2.5%" / "18%".
  function formatRate(bp) {
    var s = (bp / 100n).toString(), f = (bp % 100n).toString().padStart(2, "0").replace(/0+$/, "");
    return s + (f ? "." + f : "") + "%";
  }

  // ---------- dates ----------

  function isISODate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
    var d = new Date(s + "T00:00:00Z");
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  function addDays(iso, n) {
    var d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  // Indian financial year (April–March) of a date: "2025-26".
  function fyOf(iso) {
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7);
    var start = m >= 4 ? y : y - 1;
    return start + "-" + String(start + 1).slice(2);
  }

  // ---------- rate table ----------

  // Accommodation slabs by effective date. Every number here is user-editable in the UI
  // ("check current rules"); these are the defaults the tool ships with.
  var DEFAULT_REGIMES = [
    { from: "2022-07-18", label: "18 Jul 2022 – 21 Sep 2025", threshold: 750000n, lowBp: 1200n, lowItc: true, highBp: 1800n },
    { from: "2025-09-22", label: "From 22 Sep 2025", threshold: 750000n, lowBp: 500n, lowItc: false, highBp: 1800n }
  ];

  // From 1 Nov 2026 a room in the no-credit slab may still take one credit: GST on hotel
  // accommodation bought from another hotel, capped at 2.5% CGST + 2.5% SGST of its value.
  // Notification 06/2026-Central Tax (Rate), 27 Oct 2026, serial 7(i):
  // https://www.caalley.com/gst26/cgst-rate-notification-06.pdf . Nights before keep no credit at all.
  var BOUGHT_IN_ROOM_ITC = { from: "2026-11-01", fromLabel: "1 Nov 2026", capBp: 500n, rule: "Notification 06/2026-Central Tax (Rate)" };

  // Same notification, serial 7(ii): a restaurant not at specified premises (5%, no credit) may take
  // credit on restaurant service bought from another restaurant not at specified premises. No cap is
  // stated for this item. Read in the notification text on 29 Dec 2026.
  var BOUGHT_IN_RESTAURANT_ITC = { from: "2026-11-01", fromLabel: "1 Nov 2026", rule: "Notification 06/2026-Central Tax (Rate), serial 7(ii)" };

  // Restaurant credit wording for a period ending on `toIso` (a financial year's 31 March).
  function restaurantItcText(itc, toIso) {
    if (itc) return "with ITC";
    var b = BOUGHT_IN_RESTAURANT_ITC;
    return toIso >= b.from
      ? "without ITC (from " + b.fromLabel + ": except on restaurant service bought from another restaurant not at specified premises, " + b.rule + ")"
      : "without ITC";
  }

  // Wording for a room-night in a no-ITC slab, picked by the night's date.
  function noItcText(iso) {
    var b = BOUGHT_IN_ROOM_ITC;
    return iso >= b.from
      ? "no input tax credit on this supply, except on accommodation bought from another hotel, up to " + formatRate(b.capBp) + " of its value (from " + b.fromLabel + ", " + b.rule + ")"
      : "no input tax credit on this supply";
  }

  // The regime in force on a date: the latest `from` on or before it. null if none.
  function regimeFor(iso, regimes) {
    var best = null;
    for (var i = 0; i < regimes.length; i++) {
      var r = regimes[i];
      if (r.from <= iso && (!best || r.from > best.from)) best = r;
    }
    return best;
  }

  // Slab for a per-unit-per-day transaction value (pre-tax, after invoice discount).
  // "up to and including" the threshold is the low slab.
  function slab(value, regime) {
    return value <= regime.threshold
      ? { band: "low", rateBp: regime.lowBp, itc: !!regime.lowItc }
      : { band: "high", rateBp: regime.highBp, itc: true };
  }

  // Back out the transaction value from a tax-inclusive per-night price.
  // The slab depends on the pre-tax value, so some inclusive prices have no consistent
  // answer (the "dead zone"): at the low rate the value is above the threshold, at the
  // high rate it is at or below it. Those are reported, not guessed.
  function fromInclusive(incl, regime) {
    var lowV = divRound(incl * BP, BP + regime.lowBp);
    if (lowV <= regime.threshold) return { ok: true, value: lowV, slab: slab(lowV, regime) };
    var highV = divRound(incl * BP, BP + regime.highBp);
    if (highV > regime.threshold) return { ok: true, value: highV, slab: slab(highV, regime) };
    return {
      ok: false,
      deadZone: {
        above: divRound(regime.threshold * (BP + regime.lowBp), BP),
        upTo: divRound(regime.threshold * (BP + regime.highBp), BP)
      }
    };
  }

  // Equal CGST and SGST/UTGST halves on a taxable value.
  function splitTax(taxable, rateBp) {
    var half = divRound(taxable * rateBp, 2n * BP);
    return { central: half, state: half, total: half * 2n };
  }

  // One-off check: what rate applies to this room-night?
  // opts: { date, rate, extra, discount (paise), inclusive, regimes }
  function rateCheck(o) {
    var reg = regimeFor(o.date, o.regimes);
    if (!reg) return { ok: false, error: "No rate row covers " + o.date + ". Add one to the rate table." };
    var gross = o.rate + (o.extra || 0n);
    if ((o.discount || 0n) > gross) return { ok: false, error: "Discount is larger than the room charge." };
    var net = gross - (o.discount || 0n);
    var value, s;
    if (o.inclusive) {
      var b = fromInclusive(net, reg);
      if (!b.ok) return { ok: false, deadZone: b.deadZone, regime: reg,
        error: "A tax-inclusive price in this range has no consistent GST rate: reprice the room." };
      value = b.value; s = b.slab;
    } else {
      value = net; s = slab(net, reg);
    }
    var t = splitTax(value, s.rateBp);
    return { ok: true, regime: reg, value: value, slab: s, tax: t, total: value + t.total };
  }

  // ---------- invoice ----------

  // lines: [{ desc, checkIn, nights, rate, extra, discount }] money in paise.
  // Each night is rated by the rate row in force on that night, so a stay that straddles
  // a rate change splits into two invoice rows.
  function computeInvoice(lines, opts) {
    var regimes = opts.regimes, inclusive = !!opts.inclusive;
    var rows = [], errors = [];
    lines.forEach(function (ln, i) {
      var n = i + 1;
      if (!isISODate(ln.checkIn)) { errors.push("Line " + n + ": check-in date is missing or invalid."); return; }
      if (!(ln.nights >= 1 && ln.nights <= 366 && Math.floor(ln.nights) === ln.nights)) { errors.push("Line " + n + ": nights must be a whole number from 1 to 366."); return; }
      if (ln.rate <= 0n) { errors.push("Line " + n + ": enter the room rate per night."); return; }
      var cur = null;
      for (var k = 0; k < ln.nights; k++) {
        var day = addDays(ln.checkIn, k);
        var c = rateCheck({ date: day, rate: ln.rate, extra: ln.extra, discount: ln.discount, inclusive: inclusive, regimes: regimes });
        if (!c.ok) { errors.push("Line " + n + " (" + day + "): " + c.error); cur = null; return; }
        if (cur && cur.regime === c.regime && cur.value === c.value && cur.rateBp === c.slab.rateBp) {
          cur.nights++; cur.to = day;
        } else {
          cur = { line: n, desc: ln.desc || "Room accommodation", from: day, to: day, nights: 1,
                  value: c.value, rateBp: c.slab.rateBp, itc: c.slab.itc, band: c.slab.band, regime: c.regime,
                  gross: ln.rate + (ln.extra || 0n), discount: ln.discount || 0n };
          rows.push(cur);
        }
      }
    });
    var taxable = 0n, central = 0n, state = 0n;
    rows.forEach(function (r) {
      r.taxable = r.value * BigInt(r.nights);
      var t = splitTax(r.taxable, r.rateBp);
      r.central = t.central; r.state = t.state; r.total = r.taxable + t.total;
      taxable += r.taxable; central += t.central; state += t.state;
    });
    var total = taxable + central + state;
    var advance = opts.advance || 0n;
    if (advance > total) errors.push("Advance adjusted is more than the invoice total: issue a refund voucher for the excess instead.");
    return {
      ok: errors.length === 0, errors: errors, rows: rows,
      taxable: taxable, central: central, state: state, total: total,
      advance: advance, balance: total - advance,
      mixedNoItc: rows.some(function (r) { return !r.itc; }) && rows.some(function (r) { return r.itc; }),
      // a no-ITC night on or after the bought-in-room exception date
      boughtInItc: rows.some(function (r) { return !r.itc && r.to >= BOUGHT_IN_ROOM_ITC.from; })
    };
  }

  // Receipt voucher for an advance. The advance is tax-inclusive. If the rate cannot be
  // determined when the advance is received, the rule is to charge 18% (editable fallback).
  function computeAdvance(amount, rateBp) {
    var t0 = divRound(amount * BP, BP + rateBp);
    var half = divRound(t0 * rateBp, 2n * BP);
    return { amount: amount, rateBp: rateBp, taxable: amount - 2n * half, central: half, state: half };
  }

  // ---------- specified premises ----------

  // From 1 Apr 2025 a hotel premises is "specified premises" for a financial year if, in the
  // preceding FY, it supplied accommodation at a value above the threshold for any unit per
  // day, or if the supplier has declared it so. That status fixes the GST rate on restaurant
  // service supplied at the premises.
  // o: { prevFyMax, threshold, declared, specifiedBp, otherBp }
  function specifiedPremises(o) {
    var status = o.prevFyMax > o.threshold ? "mandatory" : (o.declared ? "declared" : "not");
    var sp = status !== "not";
    return { status: status, specified: sp, restaurantBp: sp ? o.specifiedBp : o.otherBp, restaurantItc: sp };
  }

  // Cash GST on restaurant turnover under each option: specified (higher rate, ITC allowed)
  // vs not (lower rate, no ITC). itc = eligible input tax attributable to the restaurant.
  function restaurantCompare(turnover, itc, specifiedBp, otherBp) {
    var hi = divRound(turnover * specifiedBp, BP), lo = divRound(turnover * otherBp, BP);
    var hiNet = hi - itc;
    if (hiNet < 0n) hiNet = 0n; // excess ITC is not a refund here; it carries forward
    return { specifiedTax: hi, specifiedNet: hiNet, otherTax: lo, cheaper: hiNet < lo ? "specified" : (hiNet > lo ? "not" : "equal"), saving: hiNet < lo ? lo - hiNet : hiNet - lo };
  }

  // ---------- GSTIN & documents ----------

  var GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  var STATES = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
    "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
    "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
    "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
    "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
    "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
    "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh"
  };
  // Union territories without a legislature levy UTGST instead of SGST.
  var UTGST = { "04": 1, "26": 1, "31": 1, "35": 1, "38": 1 };

  function gstinCheckChar(first14) {
    var sum = 0;
    for (var i = 0; i < 14; i++) {
      var p = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 ? 2 : 1);
      sum += Math.floor(p / 36) + (p % 36);
    }
    return GSTIN_CHARS[(36 - (sum % 36)) % 36];
  }
  // { ok, state, stateName, levy } or { ok:false, error }.
  function checkGstin(g) {
    g = String(g || "").trim().toUpperCase();
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { ok: false, error: "GSTIN must be 15 characters: 2-digit state code, PAN, entity number, 'Z', check character." };
    if (!STATES[g.slice(0, 2)]) return { ok: false, error: "Unknown state code " + g.slice(0, 2) + "." };
    if (gstinCheckChar(g) !== g[14]) return { ok: false, error: "Check character does not match: re-check the GSTIN for a typo." };
    return { ok: true, gstin: g, state: g.slice(0, 2), stateName: STATES[g.slice(0, 2)], levy: UTGST[g.slice(0, 2)] ? "UTGST" : "SGST" };
  }

  // Invoice / voucher serial: at most 16 characters, letters, digits, '-' and '/'.
  function validSerial(s) { return /^[A-Za-z0-9\/-]{1,16}$/.test(String(s)); }

  // Prefix template "INV/{FY}/" -> "INV/25-26/"; next number = highest used + 1.
  function serialPrefix(template, iso) {
    var fy = fyOf(iso);
    return String(template).replace("{FY}", fy.slice(2, 4) + "-" + fy.slice(5));
  }
  function nextSerial(prefix, used) {
    var max = 0;
    used.forEach(function (s) {
      if (s.indexOf(prefix) === 0) { var n = parseInt(s.slice(prefix.length), 10); if (n > max && String(n) === s.slice(prefix.length)) max = n; }
    });
    return prefix + (max + 1);
  }

  function csv(rows) {
    return rows.map(function (r) {
      return r.map(function (c) {
        var s = String(c == null ? "" : c);
        if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s; // keep spreadsheets from running cell text as a formula
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(",");
    }).join("\n") + "\n";
  }

  var api = {
    parseMoney: parseMoney, parseRate: parseRate, divRound: divRound, formatINR: formatINR, formatRate: formatRate,
    isISODate: isISODate, addDays: addDays, fyOf: fyOf,
    DEFAULT_REGIMES: DEFAULT_REGIMES, BOUGHT_IN_ROOM_ITC: BOUGHT_IN_ROOM_ITC, noItcText: noItcText, BOUGHT_IN_RESTAURANT_ITC: BOUGHT_IN_RESTAURANT_ITC, restaurantItcText: restaurantItcText, regimeFor: regimeFor, slab: slab, fromInclusive: fromInclusive,
    splitTax: splitTax, rateCheck: rateCheck, computeInvoice: computeInvoice, computeAdvance: computeAdvance,
    specifiedPremises: specifiedPremises, restaurantCompare: restaurantCompare,
    STATES: STATES, checkGstin: checkGstin, gstinCheckChar: gstinCheckChar,
    validSerial: validSerial, serialPrefix: serialPrefix, nextSerial: nextSerial, csv: csv
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HotelGST = api;
})(this);
