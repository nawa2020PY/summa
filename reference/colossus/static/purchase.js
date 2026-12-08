(() => {
    const form = document.getElementById('document');
    const invoiceNumber = form.elements.numero;
    function normalizeInvoiceNumber() {
        const value = invoiceNumber.value.trim();
        if (!/^[0-9]{1,3}-[0-9]{1,3}-[0-9]{1,7}$/.test(value)) return;
        invoiceNumber.value = value.split('-').map((part, index) => part.padStart(index === 2 ? 7 : 3, '0')).join('-');
    }
    if (invoiceNumber && !form.hasAttribute('data-viewing')) {
        invoiceNumber.addEventListener('blur', normalizeInvoiceNumber);
        form.addEventListener('submit', normalizeInvoiceNumber);
    }
    const detail = document.querySelector('.purchase-detail-tabs');
    const tabs = [...detail.querySelectorAll('[data-purchase-tab]')];
    const body = document.getElementById('purchase-installments');
    const status = document.getElementById('installment-status');
    const terms = JSON.parse(document.getElementById('purchase-terms').textContent);
    const saved = JSON.parse(document.getElementById('purchase-schedule').textContent);
    const viewing = form.hasAttribute('data-viewing');
    const condition = form.elements.condicion;
    const term = form.elements.termino_pago;
    const issue = form.elements.emision;
    const due = form.elements.vencimiento_calculado;
    let previousIssue = issue.value;
    let edited = false;
    let previousTerm = term.value;
    let previousCondition = condition.value;

    function open(name) {
        for (const tab of tabs) tab.setAttribute('aria-pressed', tab.dataset.purchaseTab === name);
        for (const panel of detail.querySelectorAll('[data-purchase-panel]')) {
            panel.hidden = panel.dataset.purchasePanel !== name;
        }
    }
    for (const tab of tabs) tab.addEventListener('click', () => open(tab.dataset.purchaseTab));

    function draw(items) {
        body.replaceChildren();
        for (const [index, row] of items.entries()) {
            const line = body.insertRow();
            line.insertCell().textContent = index + 1;
            for (const [name, type, value] of [
                ['cuota_fecha', 'date', row.vencimiento], ['cuota_importe', 'number', row.importe]
            ]) {
                const input = document.createElement('input');
                input.name = name;
                input.type = type;
                input.value = value;
                input.required = true;
                input.disabled = viewing;
                input.setAttribute('aria-label', (type === 'date' ? 'Vencimiento' : 'Importe') + ' de cuota ' + (index + 1));
                if (type === 'number') {
                    input.min = '0';
                    input.step = String(1 / Number(form.dataset.scale));
                }
                line.insertCell().append(input);
            }
            if (body.closest('table').querySelector('[data-installment-balance]')) {
                const amount = line.querySelector('[name="cuota_importe"]');
                const balance = line.insertCell();
                const updateBalance = () => {
                    const places = Math.round(Math.log10(Number(form.dataset.scale)));
                    balance.textContent = numericPrecision.format(Number(viewing ? row.saldo ?? row.importe : amount.value), places);
                };
                updateBalance();
                amount.addEventListener('input', updateBalance);
            }
        }
    }
    function suggested() {
        const offsets = terms[term.value];
        if (!offsets?.length || !issue.value) return [];
        const scale = Number(form.dataset.scale);
        const total = Math.round(Number(form.dataset.total) * scale);
        const base = Math.floor(total / offsets.length);
        return offsets.map((days, index) => {
            const date = new Date(issue.value + 'T00:00:00Z');
            date.setUTCDate(date.getUTCDate() + days);
            return {vencimiento: date.toISOString().slice(0, 10),
                importe: (base + (index === offsets.length - 1 ? total % offsets.length : 0)) / scale};
        });
    }
    function updateDue() {
        if (condition.value === 'Contado') {
            due.value = issue.value;
        } else if (condition.value === 'Cuotas') {
            due.value = body.querySelector('[name="cuota_fecha"]')?.value || '';
        } else {
            due.value = suggested()[0]?.vencimiento || '';
        }
    }
    function verify() {
        if (condition.value !== 'Cuotas') {
            status.textContent = '';
            return true;
        }
        const scale = Number(form.dataset.scale);
        const amounts = [...body.querySelectorAll('[name="cuota_importe"]')];
        const target = Math.round(Number(form.dataset.total) * scale);
        const sum = amounts.reduce((total, input) => total + Math.round(Number(input.value) * scale), 0);
        status.textContent = !amounts.length ? 'Seleccioná un término de pago e ingresá la fecha de emisión.'
            : sum === target ? '' : 'La suma de las cuotas debe coincidir con el total de la compra.';
        return amounts.length > 0 && sum === target;
    }
    const saleValidation = document.querySelector('[data-sale-validation-dialog]');
    form.addEventListener('invalid', event => {
        if (saleValidation) {
            event.preventDefault();
            if (saleValidation.open) return;
        }
        const panel = event.target.closest('[data-purchase-panel]');
        if (panel) open(panel.dataset.purchasePanel);
        if (saleValidation) {
            const input = event.target;
            saleValidation.querySelector('p').textContent = input.validationMessage;
            saleValidation.addEventListener('close', () => input.focus(), {once: true});
            saleValidation.showModal();
        }
    }, true);

    if (!invoiceNumber) {
        const ruc = document.getElementById('sale-client-ruc');
        const serialFields = [...document.querySelectorAll('[data-sale-serial]')];
        const serialPreview = serialFields.map(input => input.value);
        const previewDate = issue.value;
        issue.addEventListener('change', () => {
            for (const [index, input] of serialFields.entries()) {
                input.value = issue.value === previewDate ? serialPreview[index] : 'Se asigna al emitir';
            }
        });

        function renderSaleDetails() {
            const client = form.elements.cliente.selectedOptions[0];
            ruc.value = client?.dataset.documentType === 'RUC' ? client.dataset.document : '—';
            const schedule = condition.value === 'Contado' ? [] : suggested();
            due.value = condition.value === 'Contado' ? issue.value : schedule[0]?.vencimiento || '';
            body.replaceChildren();
            const scale = Number(form.dataset.scale);
            const places = Math.round(Math.log10(scale));
            const total = Math.round(Number(form.dataset.total) * scale);
            for (const [index, row] of schedule.entries()) {
                const line = body.insertRow();
                line.insertCell().textContent = index + 1;
                line.insertCell().textContent = row.vencimiento.split('-').reverse().join('/');
                const upper = Math.round(total * (index + 1) / schedule.length);
                const lower = Math.round(total * index / schedule.length);
                const amount = numericPrecision.format((upper - lower) / scale, places);
                line.insertCell().textContent = amount;
                if (body.closest('table').querySelector('[data-installment-balance]')) {
                    line.insertCell().textContent = amount;
                }
            }
            status.textContent = !schedule.length && condition.value !== 'Contado'
                ? 'Seleccioná un término de pago.' : '';
        }
        renderSaleDetails();
        form.addEventListener('input', renderSaleDetails);
        form.addEventListener('change', renderSaleDetails);
        form.addEventListener('click', renderSaleDetails);
        return;
    }

    if (condition.value === 'Cuotas') {
        if (saved.length) {
            draw(saved);
            edited = true;
        } else draw(suggested());
    }
    verify();
    if (viewing) {
        const fields = form.querySelector('fieldset[disabled]');
        for (const control of fields.querySelectorAll('input,select,textarea,button:not([data-purchase-tab])')) {
            control.disabled = true;
        }
        fields.disabled = false;
        return;
    }

    updateDue();
    form.addEventListener('input', event => {
        const changed = previousTerm !== term.value || previousCondition !== condition.value || previousIssue !== issue.value;
        previousIssue = issue.value;
        previousTerm = term.value;
        previousCondition = condition.value;
        if (changed) edited = false;
        if (body.contains(event.target)) edited = true;
        if (condition.value !== 'Cuotas') body.replaceChildren();
        else if (!edited) draw(suggested());
        updateDue();
        verify();
    });
    form.addEventListener('submit', event => {
        if (verify()) return;
        event.preventDefault();
        open('installments');
        body.querySelector('[name="cuota_importe"]')?.focus();
    });
})();
