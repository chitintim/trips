# Payment links ("how you'd like to be paid")

Pay buttons on Settle up and Record a payment only **open another app or copy details**. Trips never moves money, never stores bank logins or card numbers, and never marks a payment paid by itself: after someone comes back it asks "Did you pay Sam £52.00?", and the payee still confirms.

Code: `src/features/expenses/settle-up/pay/` (`providers.ts` builds every link, `handles.ts` validates, the database repeats the validation in `payment_handles_valid`).

## Rule for formats

An amount goes into a link only where the provider's own page documents it (`amountInLink` in `providers.ts`). Otherwise the button opens the person's profile link with no amount, and the amount and reference are offered to copy. Checked 22 December 2026.

| Method | What the button does | Currencies offered | Evidence |
|---|---|---|---|
| PayPal.Me | `https://paypal.me/<name>/<amount><CUR>` | PayPal's list, without BRL, CNY, MYR; HUF, JPY, TWD only as whole amounts | **Confirmed**: [What is PayPal.Me?](https://www.paypal.com/ie/cshelp/article/what-is-paypalme-help432) gives `PayPal.Me/DiaRusso/25AUD`; [supported currencies](https://developer.paypal.com/docs/reports/reference/paypal-supported-currencies/). PayPal community posts report the mobile app sometimes dropping the amount, so the copy button stays. Username rule (letters and digits, up to 20) is our own limit |
| Monzo.me | `https://monzo.me/<name>` (no amount) | GBP | **Amount format unverified**: Monzo's [help page](https://monzo.com/help/payments-getting-started/monzo-me-how-to/) and [blog](https://monzo.com/blog/2018/02/12/monzo-me) describe the link but no amount or description in it. `monzo.me/<name>/<amount>?d=<note>` appears only in Monzo community posts |
| Revolut | `https://revolut.me/<revtag>` (no amount) | a cautious list (unverified) | **Unverified**: Revolut's help pages refused the fetch (403). Only a search listing of [requesting money](https://help.revolut.com/help/adding-money/with-money-from-friends-or-relatives/requesting-money/) mentions a Revolut.me link |
| Wise | the person's own `https://wise.com/pay/…` link, or copy their email | a cautious list (unverified) | [Wisetag](https://wise.com/help/articles/6DtiR7Ugdp7hfoKJHfRfvJ) and [requesting money](https://wise.com/help/articles/2WvlZST6DiDMUBhyl1N4zM/how-do-i-request-money) confirm a shareable link exists, **not its address format** or any amount parameter |
| PayMe | the person's own `https://payme.hsbc.com.hk/…` or `https://qr.payme.hsbc.com.hk/…` link | HKD | **Unverified** link format: [PayMe help](https://payme.hsbc.com.hk/en/help) shows no detail to an automated fetch |
| Hong Kong FPS | copy the FPS ID / phone / email (and show the name to check) | HKD | No web link exists to open. Proxy types (phone, email, FPS ID of 7 or 9 digits) from HKICL's [FAQ](https://fps.hkicl.com.hk/eng/fps/consumers/frequently_asked_questions.php) as listed by search (the page itself refused the fetch) |
| UK bank | copy name, sort code, account number, amount, reference | GBP | Nothing to open |

Nothing is ever converted or rounded. The reference is the trip's name cut to 18 plain characters.

## To check with a small real payment (a person must do this)

1. Monzo: does `https://monzo.me/<you>` open your page? Then try `https://monzo.me/<you>/1.00?d=Test` by hand. If it pre-fills correctly on an iPhone, set `amountInLink` for Monzo and build that address in `payOptions`.
2. PayPal: does the amount and currency arrive in the app, not only in the browser?
3. Revolut, Wise, PayMe: paste your own link into Profile, tap the button from another account and check it reaches you.

## Safety

* Handles are allow-listed per field, checked in the app, in the database (`CHECK`) and again before a link is built. Wise and PayMe links must be https on their own hosts, with no query, port or user part.
* Links use `rel="noopener noreferrer"`. They are navigations, so the Content-Security-Policy is unchanged.
* Visible only to people who hold an active place on a trip with you (row-level security on `payment_handles`). The older free text (`users.payment_details`) keeps the wider rule of the `users` table (anyone sharing a trip).
* Payers see "Sam changed how they'd like to be paid on …", with a caution for 24 hours. Only the database writes those times.
