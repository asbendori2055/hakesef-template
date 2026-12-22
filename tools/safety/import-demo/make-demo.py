# -*- coding: utf-8 -*-
"""Generates the demo files for the history import (see "מפרט ייבוא CSV.md").

    python make-demo.py

Writes, next to this script:
  cashflow-demo.csv        about 400 invented rows over 18 months (2025-06 .. 2026-11), same format as the real export
  cashflow-malformed.csv   a few rows, each broken in one way, for the validation tests

Everything here is made up: merchants, amounts, card digits, account numbers.
Fixed seed, no clock, no environment: the same script always writes the same bytes.
"""
import calendar
import csv
import io
import random
from datetime import date, timedelta
from pathlib import Path

SEED = 20261218
HERE = Path(__file__).resolve().parent

HEADER = ["שייך לתזרים חודש", "שם העסק", "אמצעי התשלום", "אמצעי זיהוי התשלום", "תאריך התשלום",
          "חודש תאריך התשלום", "שנת תאריך התשלום", "תאריך החיוב בחשבון", "סכום", "מטבע חיוב",
          "מספר התשלום", "מספר תשלומים כולל", "קטגוריה בתזרים", "האם מוחרג מהתזרים?", "הערות",
          "סוג מקור", "סכום מקורי"]

FIRST = (2025, 6)          # first month of the file
MONTHS = 18
LAST_DAY = date(2026, 11, 30)

# raw sources: (אמצעי התשלום, אמצעי זיהוי התשלום, סוג מקור)
CARD, BANK = "creditCard", "checkingAccount"
A = ("ישראכרט", "4821", CARD)      # billed on the 2nd, from BANK1
B = ("ישראכרט", "7350", CARD)      # billed on the 15th, from BANK2
C = ("מקס", "1596", CARD)          # billed on the 10th, from BANK1
D = ("כאל", "3307", CARD)          # old card, closed after 2025-10; billed on the 2nd, from BANK2
BANK1 = ("וואן זירו", "281944", BANK)
BANK2 = ("בנק נוסף", "0437712", BANK)   # leading zero on purpose: the identifier is text
BILL_DAY = {A: 2, B: 15, C: 10, D: 2}
BILLED_TO = {A: BANK1, B: BANK2, C: BANK1, D: BANK2}
CHARGE_NAME = {A: "חיוב ישראכרט 4821", B: "חיוב ישראכרט 7350", C: "חיוב מקס 1596", D: "חיוב כאל 3307"}

rnd = random.Random(SEED)
rows = []   # dicts; "seq" keeps a stable order for rows of the same day


def ym(i):
    """month index (0 = first month of the file; may be negative) -> (year, month)"""
    t = FIRST[0] * 12 + FIRST[1] - 1 + i
    return t // 12, t % 12 + 1


def day(i, d):
    y, m = ym(i)
    return date(y, m, min(d, calendar.monthrange(y, m)[1]))


def billing(src, d):
    """bank: the same day. card: the first billing day strictly after the purchase date."""
    if src[2] == BANK:
        return d
    bd = BILL_DAY[src]
    if d.day < bd:
        return date(d.year, d.month, bd)
    y, m = (d.year, d.month + 1) if d.month < 12 else (d.year + 1, 1)
    return date(y, m, bd)


def num(x):
    """signed number, up to 2 decimals, no trailing zeros: -250, -99.9, -333.34, 0"""
    s = f"{x:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def add(d, src, merchant, amount, cat, *, excluded=False, note="", n="", m="", original=None, flow=None):
    if d > LAST_DAY:
        return
    rows.append({
        "seq": len(rows), "d": d, "src": src, "bill": billing(src, d), "amount": round(amount, 2),
        "merchant": merchant, "cat": cat, "excluded": excluded, "note": note, "n": n, "m": m,
        "original": round(amount if original is None else original, 2),
        "flow": flow or f"{d.year}-{d.month:02d}",
    })


def cents(lo, hi):
    return -round(rnd.uniform(lo, hi), 2)


# ---------- recurring household rows ----------
for i in range(MONTHS):
    y, mo = ym(i)
    # salary on the 28th; the app assigns it to the NEXT cash-flow month. It moved from BANK2 to BANK1 after 8 months.
    ny, nm = ym(i + 1)
    add(day(i, 28), BANK2 if i < 8 else BANK1, 'משכורת - אורן טכנולוגיות בע"מ', 14200 + rnd.randrange(0, 900) + (600 if i >= 12 else 0),
        "משכורת", flow=f"{ny}-{nm:02d}")
    # rent by cheque: no merchant name, only a cheque number. Raised after a year.
    add(day(i, 10), BANK1, f"שיק {5001230 + i}", -4300 if i < 12 else -4450, "דיור")
    # internet and cellular, monthly on card A (the cellular price changed once)
    add(day(i, 5), A, "נט-גל תקשורת", -99.9, "תקשורת")
    add(day(i, 12), A, "סלולר פלוס", -45 if i < 10 else -49.9, "סלולר")
    # bi-monthly bills: municipal tax (moved from card D to card B), electricity, water (bank standing order)
    if i % 2 == 0:
        add(day(i, 18), D if i < 5 else B, "עיריית גבעת אלונים - ארנונה", -612.4, "ארנונה")
        add(day(i, 22), BANK2, "תאגיד מי אלונים", cents(140, 260), "מים")
    else:
        add(day(i, 16), B, 'אורות חשמל בע"מ', cents(280, 620), "חשמל")
    # quarterly bank fee
    if i % 3 == 0:
        add(day(i, 1), BANK2, "עמלת ניהול חשבון", -12.9, "עמלות")

# ---------- yearly bills ----------
add(day(3, 9), A, "ביטוח ישיר-לי חובה", -1480, "ביטוח")
add(day(15, 9), A, "ביטוח ישיר-לי חובה", -1530, "ביטוח")
add(day(2, 21), C, "אגרת רישוי רכב", -1184, "רכב")
add(day(14, 21), C, "אגרת רישוי רכב", -1212, "רכב")
add(day(1, 3), B, "מגן לבית - ביטוח תכולה", -640, "ביטוח")
add(day(13, 3), B, "מגן לבית - ביטוח תכולה", -675, "ביטוח")
add(day(6, 14), B, "עיריית גבעת אלונים - רישוי כלבים", -58, "חיות מחמד")

# ---------- installment purchases (one row per payment, the date moves one month per payment) ----------
def installments(start_i, d, src, merchant, cat, total, m, first_n=1, last_n=None, first_extra=0.0):
    per = round(total / m, 2)
    for n in range(first_n, (last_n or m) + 1):
        amt = per + (first_extra if n == 1 else 0)
        add(day(start_i + n - 1, d), src, merchant, -amt, cat, n=str(n), m=str(m), original=-total)

installments(-5, 14, A, "רהיטי הגליל", "ריהוט", 3000, 12, first_n=6)            # started before the file: payments 6..12
installments(5, 7, C, "אופטיקה רואים רחוק", "פארם", 1000, 3, first_extra=0.01)  # 333.34 + 333.33 + 333.33
installments(4, 20, A, "ביטוח ישיר-לי מקיף", "ביטוח", 3200, 10)                 # a yearly bill paid in 10
installments(15, 25, B, "מחסני חשמל הצפון", "ריהוט", 2499, 6, last_n=3)         # still open when the file ends
installments(9, 3, C, "ספורט-לי", "קניות", 299.9, 2)                           # two identical purchases,
installments(9, 3, C, "ספורט-לי", "קניות", 299.9, 2)                           # same day, same amounts
installments(6, 31, A, "טיולי הנגב", "פנאי", 1200, 3)                          # 31/12, 31/01, 28/02

# ---------- excluded rows ----------
for k, i in enumerate((1, 4, 7, 10, 13, 16)):       # transfers between her own accounts: two rows, one day apart
    amt = 1000 + 500 * (k % 3)
    add(day(i, 6), BANK1, "העברה לחשבון בנק נוסף", -amt, "העברות", excluded=True)
    add(day(i, 7), BANK2, "העברה מחשבון וואן זירו", amt, "העברות", excluded=True)
for i in (2, 8, 14, 17):
    add(day(i, 11), BANK1, "הפקדה לפיקדון חודשי", -1000, "חיסכון", excluded=True)
# a work expense that was paid back: both sides excluded, in ordinary categories
add(day(7, 19), A, "מלון ים התיכון", -890, "פנאי", excluded=True, note="הוצאה מהעבודה, הוחזרה במשכורת")
add(day(8, 2), BANK1, "החזר הוצאות - אורן טכנולוגיות", 890, "הכנסות אחרות", excluded=True)

# ---------- income other than salary ----------
for i in (3, 9, 16):
    add(day(i, 24), BANK1, "העברה בביט", 250, "הכנסות אחרות")
add(day(12, 17), BANK2, "החזר מס הכנסה", 1860, "הכנסות אחרות")
add(day(10, 26), C, "זיכוי - אופנת רחוב", 120, "קניות")       # a refund on a card: a positive amount

# ---------- foreign currency: סכום מקורי is the amount in the foreign currency ----------
for i in range(12, 18):
    add(day(i, 8), C, "STREAMBOX.COM", cents(32.4, 34.6), "דיגיטל", original=-8.99)
add(day(11, 13), A, "HOTEL LISBOA CENTRO", -1243.18, "פנאי", original=-310)
add(day(11, 14), A, "CAFE A BRASILEIRA, LISBOA", -38.7, "אוכל בחוץ", original=-9.6)

# ---------- a category with no mapping, cash, vet, notes, edge cases ----------
for i in (2, 9, 15):
    add(day(i, 27), A, "עמותת לב פתוח", -50, "תרומות")
for i in (0, 4, 8, 11, 15):
    add(day(i, 15), BANK1, "משיכת מזומן מכספומט", -400, "מזומן")
for i, amt, note in ((1, -320, ""), (6, -2400, 'ניתוח שיניים לבובה, כולל "הרדמה"\nלבקש החזר מהביטוח'), (10, -280, ""), (16, -350, "")):
    add(day(i, 23), B, "המרפאה הווטרינרית אלונים", amt, "חיות מחמד", note=note)
add(day(5, 4), C, "ספרים ועוד", -180, "פנאי", note="מתנה ליום הולדת של אמא")
add(day(8, 13), A, "בדיקת כרטיס - אפליקציית חניה", 0, "תחבורה")          # an amount of 0
add(day(10, 9), C, "קפה השכונה", -14, "אוכל בחוץ")                        # the same row twice:
add(day(10, 9), C, "קפה השכונה", -14, "אוכל בחוץ")                        # two real purchases
# charges of a card whose purchases are not in the file at all (not excluded): must not become "already counted"
add(day(1, 20), BANK2, "חיוב כרטיס זהב 9021", -734.5, "חיובי אשראי")
add(day(2, 20), BANK2, "חיוב כרטיס זהב 9021", -412.8, "חיובי אשראי")

# ---------- everyday purchases ----------
POOL = [  # merchant, category, low, high, weight
    ("סופר השדרה", "סופר", 60, 480, 5), ("מרכול הכרמים", "סופר", 35, 260, 3), ('שוק טרי בע"מ', "סופר", 40, 190, 2),
    ("קפה, מאפה ושות'", "אוכל בחוץ", 18, 75, 3), ('פיצה "נונה"', "אוכל בחוץ", 55, 140, 2), ("המסעדה של דודו", "אוכל בחוץ", 120, 380, 2),
    ("קפה השכונה", "אוכל בחוץ", 12, 40, 2), ("תחנת דלק צומת אלונים", "דלק", 150, 340, 3), ("דלק-אור", "דלק", 120, 300, 2),
    ("פארם-לי", "פארם", 25, 210, 2), ("חיות וחברים", "חיות מחמד", 80, 330, 2), ("מוניות הכרך", "תחבורה", 28, 95, 1),
    ("חניון העיר", "תחבורה", 16, 60, 1), ("אופנת רחוב", "קניות", 90, 520, 1), ("הכל לבית", "קניות", 30, 260, 1),
    ("קולנוע לב העיר", "פנאי", 45, 110, 1),
]
for i in range(MONTHS):
    for _ in range(9):
        merchant, cat, lo, hi, _w = rnd.choices(POOL, weights=[p[4] for p in POOL])[0]
        src = rnd.choices([A, B, C], weights=[45, 25, 30])[0]
        if i < 5 and rnd.random() < 0.35:
            src = D
        add(day(i, rnd.randrange(1, 29)), src, merchant, cents(lo, hi), cat)

# ---------- the monthly card charge in the bank account: the sum of the card's rows with that billing date ----------
cycles = {}
for r in rows:
    if r["src"][2] == CARD and r["bill"] <= LAST_DAY:
        cycles[(r["src"], r["bill"])] = round(cycles.get((r["src"], r["bill"]), 0) + r["amount"], 2)
NOT_EXCLUDED = {(B, day(3, 15)), (B, day(9, 15))}   # two charges the app did not exclude
for (src, bill), total in sorted(cycles.items(), key=lambda kv: (kv[0][1], kv[0][0])):
    if total < 0:
        add(bill, BILLED_TO[src], CHARGE_NAME[src], total, "חיובי אשראי", excluded=(src, bill) not in NOT_EXCLUDED)

# ---------- write ----------
def dmy(d):
    return f"{d.day:02d}/{d.month:02d}/{d.year}"


def line(r):
    return [r["flow"], r["merchant"], r["src"][0], r["src"][1], dmy(r["d"]), "", "", dmy(r["bill"]), num(r["amount"]), "",
            r["n"], r["m"], r["cat"], "true" if r["excluded"] else "false", r["note"], r["src"][2], num(r["original"])]


def write(name, lines):
    buf = io.StringIO(newline="")
    w = csv.writer(buf, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    w.writerow(HEADER)
    w.writerows(lines)
    (HERE / name).write_bytes(b"\xef\xbb\xbf" + buf.getvalue().encode("utf-8"))


rows.sort(key=lambda r: (-r["d"].toordinal(), r["seq"]))      # newest first
write("cashflow-demo.csv", [line(r) for r in rows])

# one defect per row; the comment is the reason the import must report (see the spec, section 2)
ok = ["2026-03", "סופר השדרה", "ישראכרט", "4821", "04/03/2026", "", "", "02/04/2026", "-120.5", "", "", "", "סופר", "false", "", CARD, "-120.5"]
def bad(**ch):
    r = list(ok)
    for k, v in ch.items():
        r[HEADER.index({"flow": "שייך לתזרים חודש", "date": "תאריך התשלום", "bill": "תאריך החיוב בחשבון", "amount": "סכום",
                        "n": "מספר התשלום", "m": "מספר תשלומים כולל", "flag": "האם מוחרג מהתזרים?", "kind": "סוג מקור",
                        "merchant": "שם העסק", "cat": "קטגוריה בתזרים", "ident": "אמצעי זיהוי התשלום"}[k])] = v
    return r
write("cashflow-malformed.csv", [
    ok,                                  # 1 valid
    bad(date="31/02/2026"),              # 2 bad_date (no such day)
    bad(date="2026-03-04"),              # 3 bad_date (wrong format)
    bad(bill=""),                        # 4 bad_billing_date
    bad(amount="1,250.00"),              # 5 bad_amount (thousands separator)
    bad(amount=""),                      # 6 bad_amount (empty)
    bad(n="3", m=""),                    # 7 bad_installment (one of the two is missing)
    bad(n="7", m="6"),                   # 8 bad_installment (N > M)
    bad(flag="yes"),                     # 9 bad_flag (a value that is not in the mapping file)
    bad(kind="wallet"),                  # 10 bad_source_kind (a value that is not in the mapping file)
    bad(flow="03/2026"),                 # 11 bad_flow_month
    ok[:16],                             # 12 bad_column_count (16 fields)
    bad(merchant=""),                    # 13 valid, with a warning: empty merchant
    bad(bill="01/03/2026"),              # 14 valid, with a warning: billing date before the payment date
])
print(f"cashflow-demo.csv: {len(rows)} rows")
