const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]+@[a-zA-Z]+$/;

export function isValidUpiId(value) {
  return UPI_ID_PATTERN.test(String(value ?? '').trim());
}

export function buildUpiLink({ upiId, payeeName, amountCents, note = 'SplitUPI settlement' }) {
  const receiver = String(upiId ?? '').trim();
  const name = String(payeeName ?? '').trim();
  if (!isValidUpiId(receiver)) throw new Error('Enter a valid UPI ID before creating a payment link.');
  if (!name) throw new Error('Payee name is required.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Payment amount must be positive paise.');

  const params = new URLSearchParams({
    pa: receiver,
    pn: name,
    am: (amountCents / 100).toFixed(2),
    cu: 'INR',
    tn: String(note).trim().slice(0, 80),
  });
  return `upi://pay?${params.toString()}`;
}
