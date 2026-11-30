(() => {
    const form = document.getElementById('deposit-form');
    if (!form) return;
    const account = form.querySelector('[data-deposit-account]');
    const currency = form.querySelector('[data-deposit-currency]');

    function applyRow(row) {
        const selected = account.selectedOptions[0];
        const moneda = selected?.dataset.currency || '';
        const payment = row.querySelector('[data-deposit-payment]');
        const cheque = row.querySelector('[data-deposit-cheque]');
        const amount = row.querySelector('[name="importe_pago"]');
        for (const option of payment.options) {
            if (!option.value) continue;
            option.hidden = option.disabled = option.dataset.currency !== moneda;
        }
        if (payment.selectedOptions[0]?.disabled) payment.value = '';
        const isCheque = payment.selectedOptions[0]?.dataset.cheque === '1';
        for (const option of cheque.options) {
            if (!option.value) continue;
            option.hidden = option.disabled = !isCheque || option.dataset.currency !== moneda;
        }
        if (cheque.selectedOptions[0]?.disabled) cheque.value = '';
        cheque.disabled = !isCheque;
        amount.readOnly = isCheque;
        if (isCheque) amount.value = cheque.selectedOptions[0]?.dataset.monto || '';
    }

    function applyRows() {
        currency.value = account.selectedOptions[0]?.dataset.code || '';
        for (const row of form.querySelectorAll('[data-deposit-lines] tr')) applyRow(row);
    }

    form.addEventListener('change', event => {
        if (event.target === account) return applyRows();
        const row = event.target.closest('[data-deposit-lines] tr');
        if (row) applyRow(row);
    });

    form.addEventListener('click', event => {
        if (event.target.closest('[data-add-deposit]')) {
            const lines = form.querySelector('[data-deposit-lines]');
            lines.append(form.querySelector('[data-deposit-template]').content.cloneNode(true));
            const row = lines.lastElementChild;
            applyRow(row);
            row.querySelector('select').focus();
        }
        event.target.closest('[data-remove-deposit]')?.closest('tr').remove();
    });

    applyRows();
})();
