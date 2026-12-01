/** Convert a rupee value to integer paise to avoid floating-point balance errors. */
export function toPaise(amount) {
  const value = typeof amount === 'string' ? Number(amount.trim()) : Number(amount);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error('Amount must be a valid non-negative number.');
  }
  const paise = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(paise)) throw new Error('Amount is too large to split safely.');
  return paise;
}

/** Split cents evenly. Any remainder paise go to the first IDs in the supplied order. */
export function splitEqual(amountCents, memberIds) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new Error('Amount must be a non-negative integer number of paise.');
  }
  const ids = [...new Set(memberIds)];
  if (ids.length === 0) throw new Error('Select at least one person for this expense.');
  const base = Math.floor(amountCents / ids.length);
  const remainder = amountCents % ids.length;
  return Object.fromEntries(ids.map((id, index) => [id, base + (index < remainder ? 1 : 0)]));
}

export function isExactShareTotal(totalCents, shares) {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0 || !Array.isArray(shares) || shares.length === 0) return false;
  if (shares.some((share) => !Number.isSafeInteger(share.amountCents) || share.amountCents < 0)) return false;
  return shares.reduce((sum, share) => sum + share.amountCents, 0) === totalCents;
}

/** Return each member's paid-minus-share balance in paise. */
export function calculateBalances(members, expenses) {
  const memberById = new Map(members.map((member) => [member.id, member]));
  const balances = new Map(members.map((member) => [member.id, 0]));

  for (const expense of expenses) {
    if (!memberById.has(expense.paidBy)) throw new Error('An expense payer is missing from the member list.');
    if (!Number.isSafeInteger(expense.amountCents) || expense.amountCents < 0) throw new Error('An expense has an invalid amount.');
    const shares = Object.entries(expense.shares ?? {});
    const normalizedShares = shares.map(([id, amountCents]) => ({ id, amountCents }));
    if (!isExactShareTotal(expense.amountCents, normalizedShares)) {
      throw new Error('An expense split does not add up to its total.');
    }
    for (const { id } of normalizedShares) {
      if (!memberById.has(id)) throw new Error('An expense includes a missing member.');
    }
    balances.set(expense.paidBy, balances.get(expense.paidBy) + expense.amountCents);
    for (const { id, amountCents } of normalizedShares) {
      balances.set(id, balances.get(id) - amountCents);
    }
  }

  return members.map((member) => ({
    id: member.id,
    name: member.name,
    balanceCents: balances.get(member.id),
  }));
}

/** Match the largest debtor to the largest creditor until every balance is settled. */
export function settleBalances(balances) {
  if (balances.reduce((sum, member) => sum + member.balanceCents, 0) !== 0) {
    throw new Error('Balances must net to zero before they can be settled.');
  }
  const compare = (left, right) => right.remainingCents - left.remainingCents || left.name.localeCompare(right.name);
  const debtors = balances
    .filter((member) => member.balanceCents < 0)
    .map((member) => ({ ...member, remainingCents: -member.balanceCents }))
    .sort(compare);
  const creditors = balances
    .filter((member) => member.balanceCents > 0)
    .map((member) => ({ ...member, remainingCents: member.balanceCents }))
    .sort(compare);
  const transfers = [];

  while (debtors.length && creditors.length) {
    debtors.sort(compare);
    creditors.sort(compare);
    const debtor = debtors[0];
    const creditor = creditors[0];
    const amountCents = Math.min(debtor.remainingCents, creditor.remainingCents);
    if (amountCents > 0) {
      transfers.push({
        fromId: debtor.id,
        fromName: debtor.name,
        toId: creditor.id,
        toName: creditor.name,
        amountCents,
      });
    }
    debtor.remainingCents -= amountCents;
    creditor.remainingCents -= amountCents;
    if (debtor.remainingCents === 0) debtors.shift();
    if (creditor.remainingCents === 0) creditors.shift();
  }
  return transfers;
}
