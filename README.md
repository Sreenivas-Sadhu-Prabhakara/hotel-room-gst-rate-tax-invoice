# Hotel room GST rate & tax-invoice helper

A free, single-page tool for small hotels, resorts and homestays in **India**. It works out
the **GST slab for each room-night** from its transaction value, issues a **SAC 9963 tax
invoice** and an **advance receipt voucher** with the right **CGST + SGST/UTGST** split, and
keeps a **yearly specified-premises decision log** for your auditor. Part of the
**Open MSME** family of free tools for micro and small businesses in India and the Philippines.

Live: <https://sreenivas-sadhu-prabhakara.github.io/hotel-room-gst-rate-tax-invoice/>

## What it does

1. **Rate check.** Enter the room charge, extra bed and the discount shown on the invoice for
   one night. You get the transaction value per unit per day, the slab, the CGST/SGST halves,
   whether input tax credit is allowed, and a hint when a small recorded discount would move
   the room into the lower slab. With tax-inclusive prices it backs out the value and flags
   the **dead zone**: inclusive prices that fit neither slab (₹7,875 to ₹8,850 with the
   default 5% / 18% slabs).
2. **Tax invoice.** Add rooms with check-in date, nights, rate, extra bed and discount. Every
   night is rated by the rate row in force on that night, so a stay across 22 Sep 2025 splits
   into rows at the old and new rates. Shows supplier and recipient GSTINs, SAC, value, rate,
   tax, place of supply and the reverse-charge statement; adjusts an advance against its
   receipt voucher. Flags invoices mixing no-ITC and ITC slabs.
3. **Advance receipt voucher.** Backs the tax out of the amount received at the expected room
   rate, or at the fallback rate (18%) when the rate cannot be determined yet.
4. **Specified premises.** For a financial year: enter the previous year's highest value per
   unit per day and whether you filed the opt-in declaration. It returns the status and the
   restaurant rate, compares the cash GST on restaurant turnover either way (18% less ITC vs
   5% without ITC), and records the decision in a log you can print or export as CSV.
5. **Register.** Every issued invoice and voucher is kept in a register with the next serial
   number worked out per series and financial year. Export CSV, back up and restore JSON.

All data stays in your browser's local storage. The page makes no network calls.

## Who it's for

Owners and accountants of small and mid-size hotels, resorts, lodges and homestays registered
under GST, who need the right rate on every invoice and a record of the yearly
specified-premises choice.

## Rules it implements

| Rule | What the tool does |
|------|--------------------|
| GST on hotel accommodation, SAC 9963, rate by value of supply per unit per day | Slab per room-night on transaction value. Defaults: from 22 Sep 2025, up to ₹7,500 at 5% without ITC (one exception from 1 Nov 2026, next row), above at 18%; from 18 Jul 2022, 12% / 18%. **Editable — check current rules.** |
| [Notification 06/2026-Central Tax (Rate)](https://www.caalley.com/gst26/cgst-rate-notification-06.pdf), 27 Oct 2026, serial 7(i) — in force from 1 Nov 2026 | A 5% room still carries no input tax credit, except GST on hotel accommodation bought from another hotel, capped at 2.5% CGST + 2.5% SGST of its value. Nights before 1 Nov 2026: no credit at all. The rate check and invoice word this by the night's date (`BOUGHT_IN_ROOM_ITC` in `assets/gst.js`); the credit itself is not computed. Checked against the notification text on 22 Dec 2026 and again on 29 Dec 2026. |
| Section 15, CGST Act — value of supply | A discount recorded on the invoice lowers the value and can change the slab. |
| Section 12(3), IGST Act — place of supply | The location of the hotel, so always CGST + SGST (UTGST in UTs without a legislature), never IGST. |
| Rule 46, CGST Rules — tax invoice | Required particulars; serial of up to 16 characters (letters, digits, `-`, `/`), unique per series. |
| Section 31(3)(d), CGST Act and rule 50, CGST Rules — receipt voucher | Voucher on advance; 18% when the rate is not determinable (editable). |
| Specified premises (from 1 Apr 2025) | Previous-FY value above the threshold for any unit, or opted in by declaration: restaurant 18% with ITC, otherwise 5% without ITC; from 1 Nov 2026 (Notification 06/2026-Central Tax (Rate), serial 7(ii)) the 5% restaurant may still take credit on restaurant service bought from another restaurant not at specified premises. The comparison does not count that credit. Rates editable. |

The GSTIN check verifies the format, the state code and the check character.

## Install and run

No build step, no dependencies. Serve the folder and open it:

```sh
python3 -m http.server 8137
```

then visit <http://localhost:8137/>. Tests (Node 18+):

```sh
node --test
```

The arithmetic is in `assets/gst.js` (pure functions, BigInt paise and basis points, no
floats); `assets/app.js` wires it to the page; `test/gst.test.cjs` covers it.

## Scope and accuracy

- **Not tax advice.** Rates, thresholds and dates are editable defaults. Confirm them with
  your adviser or the current CBIC rate notifications.
- Each night is rated by the rate in force on that night. The section 14 (CGST Act)
  time-of-supply rules for a change in rate, where invoice, payment and stay fall on
  different sides of the change, are not modelled.
- Tax is rounded to the paisa per invoice row. Inclusive tariffs are backed out to the
  paisa, so totals can differ from the quoted inclusive price by a paisa or two.
- Rooms and extra beds only: food, laundry and other separately billed services are not on
  the invoice. ITC reversal for no-ITC supplies is flagged, not calculated, and so is the credit
  allowed from 1 Nov 2026 on rooms bought from another hotel.
- Not covered: credit notes, refund vouchers, bookings through e-commerce operators,
  e-invoicing (IRN), GST returns, and stays before 18 Jul 2022.
- Judgement calls: the specified-premises threshold is taken from the room rate row in force
  on 1 April of the year being decided; the decision FY defaults to the next FY because the
  declaration is made before the year starts; the SAC defaults to `996311` (editable to the
  4-digit `9963`).

MIT licensed.
