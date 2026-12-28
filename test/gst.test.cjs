"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../assets/gst.js");

const R = G.DEFAULT_REGIMES;
const NEW = R[1], OLD = R[0];

test("parseMoney / parseRate are exact and reject bad input", () => {
  assert.equal(G.parseMoney("7,500"), 750000n);
  assert.equal(G.parseMoney("7500.005"), 750001n);
  assert.equal(G.parseMoney(""), 0n);
  assert.equal(G.parseMoney("-1"), null);
  assert.equal(G.parseMoney("1e3"), null);
  assert.equal(G.parseRate("2.5"), 250n);
  assert.equal(G.parseRate("18"), 1800n);
});

test("formatINR uses Indian grouping without floats", () => {
  assert.equal(G.formatINR(12345678n), "₹1,23,456.78");
  assert.equal(G.formatINR(100000000n), "₹10,00,000.00");
  assert.equal(G.formatINR(99n), "₹0.99");
  assert.equal(G.formatINR(-150n), "-₹1.50");
  assert.equal(G.formatRate(250n), "2.5%");
  assert.equal(G.formatRate(1800n), "18%");
});

test("dates and financial year", () => {
  assert.equal(G.fyOf("2026-03-31"), "2025-26");
  assert.equal(G.fyOf("2026-04-01"), "2026-27");
  assert.equal(G.addDays("2025-09-21", 1), "2025-09-22");
  assert.equal(G.addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(G.isISODate("2025-02-30"), false);
  assert.equal(G.isISODate("2025-02-28"), true);
});

test("regimeFor picks the row in force on the date", () => {
  assert.equal(G.regimeFor("2025-09-21", R), OLD);
  assert.equal(G.regimeFor("2025-09-22", R), NEW);
  assert.equal(G.regimeFor("2022-07-17", R), null);
});

test("threshold is inclusive: 7,500 is the low slab, 7,500.01 the high", () => {
  assert.deepEqual(G.slab(750000n, NEW), { band: "low", rateBp: 500n, itc: false });
  assert.deepEqual(G.slab(750001n, NEW), { band: "high", rateBp: 1800n, itc: true });
  assert.deepEqual(G.slab(750000n, OLD), { band: "low", rateBp: 1200n, itc: true });
});

test("discount recorded on the invoice moves a room into the lower slab", () => {
  const c = G.rateCheck({ date: "2025-10-01", rate: 800000n, extra: 0n, discount: 60000n, inclusive: false, regimes: R });
  assert.equal(c.ok, true);
  assert.equal(c.value, 740000n);
  assert.equal(c.slab.rateBp, 500n);
  assert.equal(c.tax.central, 18500n);
  assert.equal(c.tax.state, 18500n);
  assert.equal(c.total, 777000n);
});

test("extra bed is part of the per-unit value and can push it over", () => {
  const c = G.rateCheck({ date: "2025-10-01", rate: 700000n, extra: 100000n, discount: 0n, inclusive: false, regimes: R });
  assert.equal(c.slab.rateBp, 1800n);
  assert.equal(c.tax.total, 144000n);
});

test("discount above the charge is rejected", () => {
  const c = G.rateCheck({ date: "2025-10-01", rate: 100000n, extra: 0n, discount: 100001n, inclusive: false, regimes: R });
  assert.equal(c.ok, false);
});

test("tax-inclusive tariff: backs out value, and flags the dead zone", () => {
  const lo = G.fromInclusive(787500n, NEW); // 7,875 incl = 7,500 + 5%
  assert.equal(lo.ok, true);
  assert.equal(lo.value, 750000n);
  assert.equal(lo.slab.rateBp, 500n);
  const dz = G.fromInclusive(800000n, NEW);
  assert.equal(dz.ok, false);
  assert.deepEqual(dz.deadZone, { above: 787500n, upTo: 885000n });
  assert.equal(G.fromInclusive(885000n, NEW).ok, false); // 8,850 / 1.18 = 7,500 exactly -> low, inconsistent
  const hi = G.fromInclusive(885001n, NEW);
  assert.equal(hi.ok, true);
  assert.equal(hi.slab.rateBp, 1800n);
  // Old regime 12%/18%: dead zone is 8,400 < incl <= 8,850.
  assert.equal(G.fromInclusive(840000n, OLD).ok, true);
  assert.equal(G.fromInclusive(840001n, OLD).ok, false);
});

test("invoice: stay straddling 22 Sep 2025 splits into two rows at the old and new rates", () => {
  const inv = G.computeInvoice(
    [{ desc: "Deluxe 101", checkIn: "2025-09-20", nights: 4, rate: 500000n, extra: 0n, discount: 0n }],
    { regimes: R, inclusive: false });
  assert.equal(inv.ok, true);
  assert.equal(inv.rows.length, 2);
  assert.equal(inv.rows[0].nights, 2);
  assert.equal(inv.rows[0].rateBp, 1200n);
  assert.equal(inv.rows[0].to, "2025-09-21");
  assert.equal(inv.rows[1].nights, 2);
  assert.equal(inv.rows[1].rateBp, 500n);
  assert.equal(inv.rows[1].from, "2025-09-22");
  assert.equal(inv.taxable, 2000000n);
  assert.equal(inv.central, 60000n + 25000n);
  assert.equal(inv.state, inv.central);
  assert.equal(inv.total, 2000000n + 170000n);
  assert.equal(inv.mixedNoItc, true);
});

test("invoice: two rooms in different slabs, advance adjusted", () => {
  const inv = G.computeInvoice([
    { desc: "Standard", checkIn: "2026-01-10", nights: 2, rate: 350000n, extra: 0n, discount: 0n },
    { desc: "Suite", checkIn: "2026-01-10", nights: 2, rate: 1200000n, extra: 0n, discount: 100000n }
  ], { regimes: R, inclusive: false, advance: 500000n });
  assert.equal(inv.ok, true);
  assert.equal(inv.rows[0].rateBp, 500n);
  assert.equal(inv.rows[0].taxable, 700000n);
  assert.equal(inv.rows[0].central, 17500n);
  assert.equal(inv.rows[1].rateBp, 1800n);
  assert.equal(inv.rows[1].taxable, 2200000n);
  assert.equal(inv.rows[1].central, 198000n);
  assert.equal(inv.total, 2900000n + 2n * (17500n + 198000n));
  assert.equal(inv.balance, inv.total - 500000n);
});

test("invoice: per-line validation errors and over-adjusted advance", () => {
  const inv = G.computeInvoice([
    { checkIn: "", nights: 1, rate: 100000n },
    { checkIn: "2026-01-01", nights: 0, rate: 100000n },
    { checkIn: "2021-01-01", nights: 1, rate: 100000n },
    { checkIn: "2026-01-01", nights: 1, rate: 100000n, extra: 0n, discount: 0n }
  ], { regimes: R, inclusive: false, advance: 999999999n });
  assert.equal(inv.ok, false);
  assert.equal(inv.errors.length, 4);
  assert.match(inv.errors[2], /No rate row/);
  assert.match(inv.errors[3], /refund voucher/);
});

test("advance receipt voucher: tax-inclusive split with equal halves that sum exactly", () => {
  const a = G.computeAdvance(1000000n, 1800n);
  assert.equal(a.central, a.state);
  assert.equal(a.taxable + a.central + a.state, 1000000n);
  assert.equal(a.taxable, 847458n);
  const b = G.computeAdvance(525000n, 500n);
  assert.equal(b.taxable, 500000n);
  assert.equal(b.central, 12500n);
});

test("specified premises status for the year", () => {
  const base = { threshold: 750000n, specifiedBp: 1800n, otherBp: 500n };
  assert.deepEqual(G.specifiedPremises({ ...base, prevFyMax: 750001n, declared: false }),
    { status: "mandatory", specified: true, restaurantBp: 1800n, restaurantItc: true });
  assert.equal(G.specifiedPremises({ ...base, prevFyMax: 750000n, declared: false }).status, "not");
  assert.equal(G.specifiedPremises({ ...base, prevFyMax: 750000n, declared: false }).restaurantBp, 500n);
  assert.equal(G.specifiedPremises({ ...base, prevFyMax: 400000n, declared: true }).status, "declared");
});

test("restaurant comparison: ITC makes the higher rate cheaper only past break-even", () => {
  // 10 lakh turnover: 5% = 50,000; 18% = 1,80,000 less ITC.
  const a = G.restaurantCompare(100000000n, 10000000n, 1800n, 500n);
  assert.equal(a.otherTax, 5000000n);
  assert.equal(a.specifiedNet, 8000000n);
  assert.equal(a.cheaper, "not");
  assert.equal(a.saving, 3000000n);
  const b = G.restaurantCompare(100000000n, 14000000n, 1800n, 500n);
  assert.equal(b.cheaper, "specified");
  assert.equal(G.restaurantCompare(100000000n, 13000000n, 1800n, 500n).cheaper, "equal");
});

test("GSTIN: format, state code and check character", () => {
  const ok = G.checkGstin("27aapfu0939f1zv");
  assert.equal(ok.ok, true);
  assert.equal(ok.stateName, "Maharashtra");
  assert.equal(ok.levy, "SGST");
  assert.equal(G.checkGstin("27AAPFU0939F1ZW").ok, false);
  assert.equal(G.checkGstin("27AAPFU0939F1Z").ok, false);
  assert.equal(G.checkGstin("99AAPFU0939F1ZV").ok, false);
  const ut = "04AAPFU0939F1Z";
  assert.equal(G.checkGstin(ut + G.gstinCheckChar(ut)).levy, "UTGST");
});

test("serials: 16-char limit, FY prefix, next number", () => {
  assert.equal(G.validSerial("INV/25-26/1234"), true);
  assert.equal(G.validSerial("INV/2025-26/00001"), false); // 17 chars
  assert.equal(G.validSerial("INV 1"), false);
  assert.equal(G.serialPrefix("INV/{FY}/", "2026-03-31"), "INV/25-26/");
  assert.equal(G.nextSerial("INV/25-26/", ["INV/25-26/1", "INV/25-26/7", "RV/25-26/9", "INV/24-25/40"]), "INV/25-26/8");
  assert.equal(G.nextSerial("INV/26-27/", []), "INV/26-27/1");
});

test("csv quotes and defuses formula-looking cells", () => {
  assert.equal(G.csv([["a,b", 'x"y', "=SUM(A1)", "-12.50"]]), '"a,b","x""y",\'=SUM(A1),-12.50\n');
});

test("5% rooms: bought-in-room credit exception starts 1 Nov 2026, not a day earlier", () => {
  assert.equal(G.BOUGHT_IN_ROOM_ITC.from, "2026-11-01");
  assert.equal(G.noItcText("2026-10-31"), "no input tax credit on this supply");
  assert.match(G.noItcText("2026-11-01"), /^no input tax credit on this supply, except on accommodation bought from another hotel, up to 5% of its value/);
  // the slab itself does not change: still no ITC at 5%
  assert.deepEqual(G.slab(750000n, G.regimeFor("2026-11-01", R)), { band: "low", rateBp: 500n, itc: false });
  const mixed = (checkIn, nights) => G.computeInvoice([
    { desc: "Standard", checkIn, nights, rate: 350000n, extra: 0n, discount: 0n },
    { desc: "Suite", checkIn, nights, rate: 1200000n, extra: 0n, discount: 0n }
  ], { regimes: R, inclusive: false, advance: 0n });
  assert.equal(mixed("2026-10-30", 2).boughtInItc, false); // last night 31 Oct
  assert.equal(mixed("2026-10-31", 2).boughtInItc, true);  // second night 1 Nov
  assert.equal(mixed("2026-10-31", 2).total, mixed("2026-10-30", 2).total); // wording only, no amount changes
});

test("review: 5% restaurant credit exception (serial 7(ii)) is named for years after 1 Nov 2026 only", () => {
  assert.equal(G.BOUGHT_IN_RESTAURANT_ITC.from, "2026-11-01");
  assert.equal(G.restaurantItcText(false, "2026-03-31"), "without ITC"); // FY 2025-26
  assert.match(G.restaurantItcText(false, "2027-03-31"), /^without ITC \(from 1 Nov 2026: except on restaurant service bought from another restaurant not at specified premises, Notification 06\/2026-Central Tax \(Rate\), serial 7\(ii\)\)$/);
  assert.equal(G.restaurantItcText(true, "2027-03-31"), "with ITC");
  assert.equal(G.restaurantItcText(false, "2026-10-31"), "without ITC"); // the day before
  assert.match(G.restaurantItcText(false, "2026-11-01"), /except/);    // the day itself
});
