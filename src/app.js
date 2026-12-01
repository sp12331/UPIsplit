import { calculateBalances, isExactShareTotal, settleBalances, splitEqual, toPaise } from './splitter.js';
import { buildUpiLink, isValidUpiId } from './upi.js';

const STORAGE_KEY = 'splitupi.trip.v1';
const QR_LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
const memberForm = document.querySelector('#member-form');
const expenseForm = document.querySelector('#expense-form');
const participantList = document.querySelector('#expense-participants');
const appStatus = document.querySelector('#app-status');
const qrDialog = document.querySelector('#qr-dialog');
let qrLibraryPromise;
let activeTab = 'members';
let state = readState();

function emptyState() {
  return { members: [], expenses: [], paidTransfers: [] };
}

function readState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!stored || !Array.isArray(stored.members) || !Array.isArray(stored.expenses)) return emptyState();
    return {
      members: stored.members.filter((member) => member && typeof member.id === 'string' && typeof member.name === 'string'),
      expenses: stored.expenses.filter((expense) => expense && typeof expense.id === 'string' && Number.isInteger(expense.amountCents)),
      paidTransfers: Array.isArray(stored.paidTransfers) ? stored.paidTransfers.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    return emptyState();
  }
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatMoney(cents, { decimals = false } = {}) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

function announce(message, isError = false) {
  appStatus.textContent = message;
  appStatus.classList.toggle('error', isError);
}

function setFormError(id, message) {
  const error = document.querySelector(`#${id}`);
  error.textContent = message;
  error.hidden = !message;
}

function saveState(message = 'Saved in this browser') {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    document.querySelector('#save-status').textContent = message;
  } catch {
    document.querySelector('#save-status').textContent = 'Browser storage is full';
    announce('Your browser could not save this change. Export or clear some browser storage.', true);
  }
}

function setTab(tabName) {
  activeTab = tabName;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const selected = button.dataset.tab === tabName;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const panel of document.querySelectorAll('[data-panel]')) {
    panel.hidden = panel.dataset.panel !== tabName;
  }
}

function hasExpenseReference(memberId) {
  return state.expenses.some((expense) => expense.paidBy === memberId || Object.hasOwn(expense.shares ?? {}, memberId));
}

function renderMembers() {
  const list = document.querySelector('#member-list');
  const empty = document.querySelector('#members-empty');
  list.replaceChildren();
  empty.hidden = state.members.length > 0;
  document.querySelector('#members-list-count').textContent = `${state.members.length} ${state.members.length === 1 ? 'person' : 'people'}`;
  document.querySelector('#member-count').textContent = String(state.members.length);

  state.members.forEach((member, index) => {
    const item = node('li', 'member-row');
    const avatar = node('span', `avatar avatar-alt-${index % 4}`, initials(member.name));
    avatar.setAttribute('aria-hidden', 'true');
    const main = node('span', 'row-main');
    main.append(node('strong', '', member.name), node('small', '', member.upiId || 'UPI ID not added'));
    const remove = node('button', 'delete-button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${member.name}`);
    remove.disabled = hasExpenseReference(member.id);
    remove.title = remove.disabled ? 'Remove this person’s expenses first.' : 'Remove member';
    remove.addEventListener('click', () => removeMember(member.id));
    item.append(avatar, main, remove);
    list.append(item);
  });
}

function readParticipantSelection() {
  const prior = new Map();
  for (const checkbox of participantList.querySelectorAll('[data-participant-id]')) {
    const row = checkbox.closest('.participant-option');
    prior.set(checkbox.dataset.participantId, {
      selected: checkbox.checked,
      value: row.querySelector('[data-share-id]')?.value ?? '',
    });
  }
  return prior;
}

function updateParticipantHint() {
  const count = participantList.querySelectorAll('[data-participant-id]:checked').length;
  document.querySelector('#participant-hint').textContent = `${count} selected`;
}

function renderExpenseControls() {
  const payerSelect = document.querySelector('#expense-payer');
  const previousPayer = payerSelect.value;
  payerSelect.replaceChildren();
  if (!state.members.length) {
    payerSelect.append(new Option('Add a member first', ''));
  } else {
    for (const member of state.members) payerSelect.append(new Option(member.name, member.id));
    payerSelect.value = state.members.some((member) => member.id === previousPayer) ? previousPayer : state.members[0].id;
  }

  const prior = readParticipantSelection();
  participantList.replaceChildren();
  for (const [index, member] of state.members.entries()) {
    const row = node('label', 'participant-option');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = prior.has(member.id) ? prior.get(member.id).selected : true;
    checkbox.dataset.participantId = member.id;
    checkbox.addEventListener('change', () => {
      const amountInput = row.querySelector('[data-share-id]');
      if (amountInput) amountInput.disabled = !checkbox.checked;
      updateParticipantHint();
    });
    const name = node('span', `participant-name avatar-alt-${index % 4}`, member.name);
    const shareAmount = document.createElement('input');
    shareAmount.type = 'number';
    shareAmount.min = '0';
    shareAmount.step = '0.01';
    shareAmount.inputMode = 'decimal';
    shareAmount.placeholder = '₹ 0.00';
    shareAmount.className = 'share-amount';
    shareAmount.dataset.shareId = member.id;
    shareAmount.value = prior.get(member.id)?.value ?? '';
    shareAmount.disabled = !checkbox.checked;
    shareAmount.hidden = document.querySelector('#expense-mode').value !== 'exact';
    shareAmount.setAttribute('aria-label', `${member.name} exact share in rupees`);
    row.append(checkbox, name, shareAmount);
    participantList.append(row);
  }
  document.querySelector('#add-expense-button').disabled = state.members.length === 0;
  document.querySelector('#participant-hint').textContent = state.members.length ? 'Select people' : 'Add members first';
  updateParticipantHint();
}

function renderExpenses() {
  const list = document.querySelector('#expense-list');
  list.replaceChildren();
  document.querySelector('#expense-count').textContent = String(state.expenses.length);
  document.querySelector('#expenses-list-count').textContent = `${state.expenses.length} ${state.expenses.length === 1 ? 'item' : 'items'}`;
  document.querySelector('#expenses-empty').hidden = state.expenses.length > 0;

  const memberNames = new Map(state.members.map((member) => [member.id, member.name]));
  [...state.expenses].reverse().forEach((expense) => {
    const item = node('li', 'expense-row');
    const avatar = node('span', 'avatar avatar-alt-1', '₹');
    avatar.setAttribute('aria-hidden', 'true');
    const main = node('span', 'row-main');
    const shareCount = Object.keys(expense.shares ?? {}).length;
    const by = memberNames.get(expense.paidBy) ?? 'Unknown member';
    main.append(node('strong', '', expense.title), node('small', '', `Paid by ${by} · shared by ${shareCount}`));
    const amount = node('strong', 'row-amount', formatMoney(expense.amountCents));
    const remove = node('button', 'delete-button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Delete expense ${expense.title}`);
    remove.addEventListener('click', () => deleteExpense(expense.id));
    item.append(avatar, main, amount, remove);
    list.append(item);
  });

  document.querySelector('#add-expense-button').disabled = state.members.length === 0;
}

function transferId(transfer) {
  return `${transfer.fromId}->${transfer.toId}:${transfer.amountCents}`;
}

function renderBalancesAndTransfers() {
  const total = state.expenses.reduce((sum, expense) => sum + expense.amountCents, 0);
  document.querySelector('#header-total').textContent = formatMoney(total);
  document.querySelector('#settle-total').textContent = formatMoney(total);
  document.querySelector('#settle-members').textContent = String(state.members.length);

  const balanceList = document.querySelector('#balance-list');
  const transferList = document.querySelector('#transfer-list');
  balanceList.replaceChildren();
  transferList.replaceChildren();

  const noData = state.members.length === 0 || state.expenses.length === 0;
  document.querySelector('#settle-empty').hidden = !noData;
  if (noData) {
    document.querySelector('#transfers-empty').hidden = false;
    document.querySelector('#transfer-count').textContent = '0 payments';
    document.querySelector('#settle-footnote').hidden = true;
    return;
  }

  const balances = calculateBalances(state.members, state.expenses);
  const paidByMember = new Map(state.members.map((member) => [member.id, 0]));
  const shareByMember = new Map(state.members.map((member) => [member.id, 0]));
  for (const expense of state.expenses) {
    paidByMember.set(expense.paidBy, paidByMember.get(expense.paidBy) + expense.amountCents);
    for (const [memberId, amountCents] of Object.entries(expense.shares ?? {})) {
      shareByMember.set(memberId, shareByMember.get(memberId) + amountCents);
    }
  }

  balances.forEach((balance, index) => {
    const item = node('li', 'balance-row');
    const person = node('span', 'balance-person');
    const avatar = node('span', `avatar avatar-alt-${index % 4}`, initials(balance.name));
    avatar.setAttribute('aria-hidden', 'true');
    person.append(avatar, node('strong', '', balance.name));
    const paid = node('span', 'balance-detail');
    paid.append(node('small', '', `Paid ${formatMoney(paidByMember.get(balance.id))}`), node('strong', '', `Share ${formatMoney(shareByMember.get(balance.id))}`));
    const net = node('strong', `balance-value ${balance.balanceCents > 0 ? 'balance-positive' : balance.balanceCents < 0 ? 'balance-negative' : 'balance-zero'}`,
      balance.balanceCents > 0 ? `+${formatMoney(balance.balanceCents)}` : balance.balanceCents < 0 ? `−${formatMoney(-balance.balanceCents)}` : 'Even');
    net.title = balance.balanceCents > 0 ? 'Gets back' : balance.balanceCents < 0 ? 'Owes' : 'Settled';
    item.append(person, paid, net);
    balanceList.append(item);
  });

  const transfers = settleBalances(balances);
  const currentIds = new Set(transfers.map(transferId));
  state.paidTransfers = state.paidTransfers.filter((id) => currentIds.has(id));
  const paidSet = new Set(state.paidTransfers);
  document.querySelector('#transfer-count').textContent = `${transfers.length} ${transfers.length === 1 ? 'payment' : 'payments'}`;
  document.querySelector('#transfers-empty').hidden = transfers.length > 0;
  document.querySelector('#settle-footnote').hidden = transfers.length === 0;

  for (const transfer of transfers) {
    const id = transferId(transfer);
    const paid = paidSet.has(id);
    const card = node('li', `settlement-card${paid ? ' is-paid' : ''}`);
    const line = node('div', 'transfer-line');
    const people = node('span', 'transfer-people');
    people.append(node('strong', '', transfer.fromName), document.createTextNode(' pays '), node('strong', '', transfer.toName));
    line.append(people, node('strong', 'transfer-amount', formatMoney(transfer.amountCents, { decimals: true })));

    const actions = node('div', 'transfer-actions');
    const receiver = state.members.find((member) => member.id === transfer.toId);
    const validReceiver = receiver?.upiId && isValidUpiId(receiver.upiId);
    const qrButton = node('button', 'small-button', validReceiver ? 'UPI QR' : receiver?.upiId ? 'Check UPI ID' : 'Add UPI ID');
    qrButton.type = 'button';
    qrButton.disabled = !validReceiver;
    qrButton.title = validReceiver ? `Create a UPI QR for ${receiver.name}` : 'Add a valid UPI ID in the Members section.';
    qrButton.addEventListener('click', () => openPaymentQr(transfer, receiver));
    const paidButton = node('button', `small-button${paid ? ' paid-button' : ''}`, paid ? 'Paid ✓' : 'Mark as paid');
    paidButton.type = 'button';
    paidButton.setAttribute('aria-pressed', String(paid));
    paidButton.addEventListener('click', () => togglePaid(id));
    actions.append(qrButton, paidButton);
    card.append(line, actions);
    transferList.append(card);
  }
}

function renderAll() {
  renderMembers();
  renderExpenseControls();
  renderExpenses();
  renderBalancesAndTransfers();
  setTab(activeTab);
  saveState();
}

function removeMember(memberId) {
  if (hasExpenseReference(memberId)) {
    announce('Delete this member’s expenses before removing them.', true);
    return;
  }
  const member = state.members.find((item) => item.id === memberId);
  if (!member || !window.confirm(`Remove ${member.name} from this trip?`)) return;
  state.members = state.members.filter((item) => item.id !== memberId);
  renderAll();
  announce(`${member.name} removed.`);
}

function deleteExpense(expenseId) {
  const expense = state.expenses.find((item) => item.id === expenseId);
  if (!expense || !window.confirm(`Delete “${expense.title}” from this trip?`)) return;
  state.expenses = state.expenses.filter((item) => item.id !== expenseId);
  renderAll();
  announce('Expense deleted. Balances updated.');
}

function addMember(event) {
  event.preventDefault();
  setFormError('member-error', '');
  const name = document.querySelector('#member-name').value.trim();
  const upiId = document.querySelector('#member-upi').value.trim();
  if (!name) return setFormError('member-error', 'Add a name to continue.');
  if (state.members.some((member) => member.name.toLowerCase() === name.toLowerCase())) {
    return setFormError('member-error', 'That name is already in the group.');
  }
  if (upiId && !isValidUpiId(upiId)) return setFormError('member-error', 'That UPI ID does not look right. Example: name@okaxis');

  state.members.push({ id: makeId(), name, upiId });
  memberForm.reset();
  renderAll();
  announce(`${name} added to the group.`);
}

function addExpense(event) {
  event.preventDefault();
  setFormError('expense-error', '');
  const title = document.querySelector('#expense-title').value.trim();
  const amountValue = document.querySelector('#expense-amount').value;
  const paidBy = document.querySelector('#expense-payer').value;
  const selectedIds = [...participantList.querySelectorAll('[data-participant-id]:checked')].map((input) => input.dataset.participantId);
  if (!title) return setFormError('expense-error', 'Add a short title for this expense.');
  if (!amountValue) return setFormError('expense-error', 'Enter the amount in rupees.');

  let amountCents;
  try {
    amountCents = toPaise(amountValue);
  } catch {
    return setFormError('expense-error', 'Enter a valid positive amount.');
  }
  if (amountCents <= 0) return setFormError('expense-error', 'The amount must be more than ₹0.');
  if (!state.members.some((member) => member.id === paidBy)) return setFormError('expense-error', 'Choose who paid for this expense.');
  if (!selectedIds.length) return setFormError('expense-error', 'Select at least one person to share this expense.');

  let shares;
  if (document.querySelector('#expense-mode').value === 'equal') {
    shares = splitEqual(amountCents, selectedIds);
  } else {
    let exact;
    try {
      exact = selectedIds.map((id) => {
        const input = participantList.querySelector(`[data-share-id="${CSS.escape(id)}"]`);
        const cents = input?.value ? toPaise(input.value) : 0;
        return [id, cents];
      });
    } catch {
      return setFormError('expense-error', 'Enter valid, non-negative amounts for the selected people.');
    }
    const exactShares = exact.map(([, shareCents]) => ({ amountCents: shareCents }));
    if (!isExactShareTotal(amountCents, exactShares)) {
      const entered = exact.reduce((sum, [, shareCents]) => sum + shareCents, 0);
      const difference = amountCents - entered;
      return setFormError('expense-error', `Exact shares must add up to ${formatMoney(amountCents, { decimals: true })}. ${difference >= 0 ? `${formatMoney(difference, { decimals: true })} left to assign.` : `${formatMoney(-difference, { decimals: true })} over the total.`}`);
    }
    shares = Object.fromEntries(exact);
  }

  state.expenses.push({ id: makeId(), title, amountCents, paidBy, shares, createdAt: new Date().toISOString() });
  expenseForm.reset();
  for (const checkbox of participantList.querySelectorAll('[data-participant-id]')) checkbox.checked = true;
  renderAll();
  announce(`${title} added. Balances updated.`);
}

function togglePaid(id) {
  const paid = new Set(state.paidTransfers);
  const wasPaid = paid.has(id);
  if (wasPaid) paid.delete(id);
  else paid.add(id);
  state.paidTransfers = [...paid];
  renderAll();
  announce(wasPaid ? 'Payment marked as pending.' : 'Marked paid for your group’s reference. This does not verify a bank transfer.');
}

function tripSummary() {
  const total = state.expenses.reduce((sum, expense) => sum + expense.amountCents, 0);
  const balances = state.expenses.length ? calculateBalances(state.members, state.expenses) : [];
  const transfers = settleBalances(balances);
  const lines = [
    'SplitUPI · Trip summary',
    `Total spend: ${formatMoney(total, { decimals: true })}`,
    '',
    'Balances:',
    ...balances.map((balance) => {
      if (balance.balanceCents > 0) return `• ${balance.name} gets back ${formatMoney(balance.balanceCents, { decimals: true })}`;
      if (balance.balanceCents < 0) return `• ${balance.name} owes ${formatMoney(-balance.balanceCents, { decimals: true })}`;
      return `• ${balance.name} is even`;
    }),
    '',
    'Suggested payments:',
    ...(transfers.length
      ? transfers.map((transfer) => `• ${transfer.fromName} → ${transfer.toName}: ${formatMoney(transfer.amountCents, { decimals: true })}`)
      : ['• All settled.']),
    '',
    'Check the payee and amount in your UPI app before paying.',
  ];
  return lines.join('\n');
}

async function copySummary() {
  if (!state.members.length) {
    announce('Add people before copying a trip summary.', true);
    return;
  }
  try {
    await navigator.clipboard.writeText(tripSummary());
  } catch {
    const helper = document.createElement('textarea');
    helper.value = tripSummary();
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.append(helper);
    helper.select();
    const copied = document.execCommand('copy');
    helper.remove();
    if (!copied) {
      announce('Clipboard access is unavailable in this browser.', true);
      return;
    }
  }
  document.querySelector('#copy-hint').textContent = 'Copied — paste it into WhatsApp';
  announce('Trip summary copied to your clipboard.');
  window.setTimeout(() => {
    document.querySelector('#copy-hint').textContent = 'Names, balances, and suggested payments';
  }, 2800);
}

async function loadQrLibrary() {
  if (window.QRCode) return;
  if (!qrLibraryPromise) {
    qrLibraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = QR_LIBRARY_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.referrerPolicy = 'no-referrer';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load the QR code library. Check your internet connection and try again.'));
      document.head.append(script);
    });
  }
  return qrLibraryPromise;
}

async function openPaymentQr(transfer, receiver) {
  if (!receiver?.upiId || !isValidUpiId(receiver.upiId)) {
    announce('Add a valid UPI ID for the person receiving this payment.', true);
    return;
  }
  const uri = buildUpiLink({
    upiId: receiver.upiId,
    payeeName: receiver.name,
    amountCents: transfer.amountCents,
    note: 'SplitUPI settlement',
  });
  document.querySelector('#qr-payee-name').textContent = receiver.name;
  document.querySelector('#qr-amount').textContent = formatMoney(transfer.amountCents, { decimals: true });
  document.querySelector('#upi-open-link').href = uri;
  document.querySelector('#qr-code').replaceChildren(node('span', '', 'Preparing QR…'));
  document.querySelector('#qr-caption').textContent = `${transfer.fromName} pays ${receiver.name}. Review the details before paying.`;
  qrDialog.showModal();

  try {
    await loadQrLibrary();
    const qrHost = document.querySelector('#qr-code');
    qrHost.replaceChildren();
    new window.QRCode(qrHost, {
      text: uri,
      width: 180,
      height: 180,
      colorDark: '#19372f',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel.M,
    });
  } catch (error) {
    document.querySelector('#qr-code').replaceChildren(node('span', 'qr-error', error.message));
    document.querySelector('#qr-caption').textContent = 'The payment link is still available below.';
  }
}

memberForm.addEventListener('submit', addMember);
expenseForm.addEventListener('submit', addExpense);
document.querySelector('#expense-mode').addEventListener('change', () => renderExpenseControls());
document.querySelector('#copy-summary').addEventListener('click', copySummary);
document.querySelector('#add-first-expense').addEventListener('click', () => setTab('expenses'));
document.querySelector('#go-add-people').addEventListener('click', () => setTab('members'));
document.querySelector('#reset-trip').addEventListener('click', () => {
  if (!window.confirm('Clear all members, expenses, and saved payments from this browser? This cannot be undone.')) return;
  state = emptyState();
  memberForm.reset();
  expenseForm.reset();
  activeTab = 'members';
  renderAll();
  announce('This trip has been cleared from this browser.');
});
document.querySelector('#qr-close').addEventListener('click', () => qrDialog.close());
qrDialog.addEventListener('click', (event) => {
  if (event.target === qrDialog) qrDialog.close();
});
for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => setTab(button.dataset.tab));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll('[data-tab]')];
    const index = tabs.indexOf(button);
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    setTab(next.dataset.tab);
    next.focus();
  });
}

renderAll();
