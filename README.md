# Vatu Convert

A simple currency converter for your phone (Vanuatu vatu and more), with a
bill splitter for trips. Works with no internet once it's on your phone.

**Rate history:** tap *📈 Rate history & best day* under the converter for a
1M / 3M / 6M / 1Y chart of your pair (drag along it to see each day), how
today compares with the average, the best and worst days, and whether any day
of the week has tended to be better. Each day downloads once and is kept on
the phone (about 1 MB for a year), so it works offline after that.

**Split bills:** start a trip, add everyone's names, then add each bill in any
currency: tap who paid and who shared it (or **All**), or type custom amounts.
It shows who owes who in AUD (or any currency), using the exchange rate from
the day each bill was added. Share the result by message, or send the whole
trip to someone else's phone (trip menu ⋯ → Send whole trip / Import a trip).

## Put it on your phone - 3 steps

**1. Scan this with your phone's camera** (or type `whois607.github.io/vatu-convert`)

<img src="qr.png" alt="QR code for the app" width="200">

**2. Tap the green button at the bottom of the app: 📲 Put this app on my phone**

It shows the exact taps for your phone and browser (Android or iPhone,
Chrome, Firefox or Safari).

**3. Open Vatu from your home screen once while you have internet.**

Done. It now works offline, even without signal in Vanuatu.

---

### Quick help if the button isn't showing

| Phone & browser   | Tap this                                                      |
|-------------------|---------------------------------------------------------------|
| Android + Firefox | ⋮ menu → **Add app to Home screen** (or **Install**) → **Add** |
| Android + Chrome  | ⋮ menu → **Install app** → **Install**                         |
| iPhone + Safari   | Share ↑ → **Add to Home Screen** → **Add**                     |
| iPhone + Firefox  | ☰ menu → **Share** → **Add to Home Screen** → **Add**          |

If the button isn't there, the app is already installed.

---

<details>
<summary>How it works (for the curious)</summary>

* Rates for ~155 currencies from free, no-key public APIs: open.er-api.com
  (daily), with the fawazahmed0 currency-api on jsDelivr as a backup.
* The whole app and a built-in copy of the rates are stored on the phone, so
  it works even if first opened offline. The last synced rates are kept.
* The pill at the top says how long since it last synced (green = fresh,
  amber = old or built-in rates, red = last try failed). Tap it to refresh.
* Remembers your last currencies and amount.
* For changes: bump `CACHE` in `sw.js`. `python update_seed.py` refreshes the
  built-in rates; `python serve.py` serves it on http://localhost:8768.
</details>
