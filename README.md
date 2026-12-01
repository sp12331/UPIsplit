<div align="center">

# SplitUPI

**Good times. Clear tabs.**

Split group expenses, see who owes whom, and prepare a UPI payment link or QR code. No backend, sign-up, or paid API.

[![Tests](https://github.com/sp12331/split-upi/actions/workflows/ci.yml/badge.svg)](https://github.com/sp12331/split-upi/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/License-MIT-3c705c.svg)
![Backend](https://img.shields.io/badge/Backend-none-4d7f63.svg)
[![Live demo](https://img.shields.io/badge/Live%20demo-GitHub%20Pages-222?logo=github)](https://sp12331.github.io/split-upi/)

</div>

## Features

- Add group members and optional UPI IDs.
- Record expenses with equal or exact custom shares.
- Calculate each person's paid-minus-share balance in integer paise.
- Suggest a compact set of debtor-to-creditor payments with a greedy settlement algorithm.
- Generate a UPI deep link and QR code for a recipient with a valid-looking UPI ID.
- Mark suggested payments as paid for the group's reference.
- Copy a formatted trip summary to paste into WhatsApp.
- Save trip data in this browser's `localStorage`.
- Run the app as a static site. No server-side code or account is required.

## Use it

1. Add the people in **Members**. Add a UPI ID for anyone who may receive a payment.
2. In **Expenses**, enter a title, amount, payer, split style, and people sharing the cost.
3. Open **Settle up** to review balances and suggested payments.
4. Use **UPI QR** to open the recipient's payment details, or copy the trip summary.

The payment QR only prepares a UPI request. It does not send money or confirm that a payment happened. Check the receiver and amount inside your UPI app before you pay. **Mark as paid** is a manual group note and does not verify a bank transfer.

The greedy settlement is a practical way to reduce the number of transfers for common groups. It is not guaranteed to find the mathematical minimum for every possible set of balances.

## Privacy

Member details, UPI IDs, and expenses stay in the current browser's local storage. They are not sent to a SplitUPI server and do not sync between devices. Clearing this browser's site data will remove the saved trip.

The QR library is fetched from jsDelivr only when a QR is requested. The payment URI is assembled in the browser; it is not sent to the QR library CDN. UPI ID validation checks only the shape of an ID, not whether the account exists or belongs to the named person.

## Run locally

Open a terminal in this folder and run:

```bash
python3 -m http.server 8000
```

Then visit <http://localhost:8000>. A local web server is needed because browser modules are not available from a `file://` URL.

Run the zero-dependency unit tests and syntax checks with Node.js 24 or newer:

```bash
node --test
node --check src/app.js && node --check src/splitter.js && node --check src/upi.js
```

## GitHub Pages

The static site files are at the repository root. To publish from the `main` branch, open **Settings → Pages**, choose **Deploy from a branch**, then select **main** and **/(root)**. GitHub Pages may take a few minutes to publish after the files are committed.

For GitHub Free accounts, GitHub Pages is available from public repositories. The expected project URL for the `sp12331` account is <https://sp12331.github.io/split-upi/>.

## Project structure

```text
index.html                    Mobile-first app interface
style.css                     Responsive styling
src/splitter.js               Paise math, balances, and settlement plan
src/upi.js                    UPI ID validation and payment URI builder
src/app.js                    UI, localStorage, QR modal, and clipboard summary
tests/splitter.test.js        Unit tests using node:test
.github/workflows/ci.yml      Tests on pushes to main and pull requests
```

## License

MIT. See [LICENSE](./LICENSE).
