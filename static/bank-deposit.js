(() => {
    const form = document.getElementById('deposit-form');
    if (!form) return;
    const account = form.querySelector('[data-deposit-account]');
    const currency = form.querySelector('[data-deposit-currency]');
    const rateField = form.querySelector('[data-deposit-rate]');
    const secondaryField = form.querySelector('[data-deposit-secondary]');
    const totalCell = form.querySelector('[data-deposit-total]');
    let rateRequest;

    const places = () => Number(account.selectedOptions[0]?.dataset.precision || 0);
    const format = (value, decimals) => new Intl.NumberFormat('es-PY', {
        minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always'
    }).format(value).replace(/(?<=\d)[\s\u00a0\u202f](?=\d)/g, '.');

    function showTotal() {
        let total = 0;
        for (const input of form.querySelectorAll('[name="importe_pago"]')) total += Number(input.value) || 0;
        totalCell.textContent = format(total, places());
    }

    function showRates(rate, secondary, message) {
        rateField.value = rate ? format(Number(rate), places()) : message;
        secondaryField.value = secondary ? format(Number(secondary), Number(secondaryField.dataset.precision || 0)) : message;
    }

    async function loadRates() {
        rateRequest?.abort();
        const date = form.elements.fecha.value;
        if (!account.value || !date) return showRates('', '', '');
        const controller = new AbortController();
        rateRequest = controller;
        showRates('', '', 'Consultando…');
        try {
            const url = new URL(form.dataset.ratesUrl, window.location.href);
            url.search = new URLSearchParams({cuenta: account.value, fecha: date});
            const response = await fetch(url, {signal: controller.signal, cache: 'no-store'});
            if (!response.ok) throw new Error();
            const {tasa, secundaria} = await response.json();
            if (rateRequest === controller) showRates(tasa, secundaria, 'Sin cotización activa');
        } catch {
            if (!controller.signal.aborted) showRates('', '', 'No se pudo consultar');
        }
    }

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
        amount.readOnly = isCheque;
        if (isCheque) {
            amount.value = cheque.selectedOptions[0]?.dataset.monto || '';
            amount.dispatchEvent(new Event('input', {bubbles: true}));
        }
    }

    function applyRows() {
        currency.value = account.selectedOptions[0]?.dataset.code || '';
        for (const row of form.querySelectorAll('[data-deposit-lines] tr')) applyRow(row);
        showTotal();
    }

    form.addEventListener('change', event => {
        if (event.target === account) {
            applyRows();
            return loadRates();
        }
        if (event.target === form.elements.fecha) return loadRates();
        const row = event.target.closest('[data-deposit-lines] tr');
        if (row) applyRow(row);
        showTotal();
    });
    form.addEventListener('input', event => {
        if (event.target.matches('[name="importe_pago"]')) showTotal();
    });

    const pasteStatus = form.querySelector('[data-deposit-paste-status]');
    let pasting = false;

    function pasteMessage(message) {
        pasteStatus.hidden = !message;
        pasteStatus.textContent = message || '';
    }

    function ensureCheque(select, cheque) {
        const value = String(cheque.id);
        if ([...select.options].some(option => option.value === value)) return;
        const option = new Option(`${cheque.numero} · ${cheque.banco}${cheque.cliente ? ` · ${cheque.cliente}` : ''}`, value);
        option.dataset.currency = String(cheque.moneda);
        option.dataset.monto = cheque.monto;
        select.append(option);
    }

    async function pasteCheques() {
        if (pasting) return;
        if (!account.value) return pasteMessage('Seleccioná la cuenta bancaria.');
        const fecha = form.elements.fecha.value;
        if (!fecha) return pasteMessage('Ingresá la fecha del depósito.');
        const url = new URL(form.dataset.chequesUrl, window.location.href);
        const query = {cuenta: account.value, fecha};
        if (form.dataset.item) query.deposito = form.dataset.item;
        url.search = new URLSearchParams(query);
        pasting = true;
        pasteMessage('Buscando cheques…');
        try {
            const response = await fetch(url, {cache: 'no-store'});
            const data = await response.json().catch(() => ({}));
            if (!response.ok) return pasteMessage(data.error || 'No se pudieron consultar los cheques.');
            const lines = form.querySelector('[data-deposit-lines]');
            const present = new Set([...lines.querySelectorAll('[data-deposit-cheque]')].map(field => field.value).filter(Boolean));
            const pending = data.cheques.filter(cheque => !present.has(String(cheque.id)));
            for (const row of [...lines.querySelectorAll('tr')]) {
                const blank = !row.querySelector('[data-deposit-payment]').value
                    && !row.querySelector('[data-deposit-cheque]').value
                    && !row.querySelector('[name="comentario_pago"]').value.trim()
                    && !row.querySelector('[name="importe_pago"]').value;
                if (blank) row.remove();
            }
            const room = 200 - lines.querySelectorAll('tr').length;
            const batch = pending.slice(0, Math.max(room, 0));
            const template = form.querySelector('[data-deposit-template]');
            for (const cheque of batch) {
                lines.append(template.content.cloneNode(true));
                const row = lines.lastElementChild;
                ensureCheque(row.querySelector('[data-deposit-cheque]'), cheque);
                row.querySelector('[data-deposit-payment]').value = String(data.tipo_pago);
                row.querySelector('[data-deposit-cheque]').value = String(cheque.id);
                applyRow(row);
            }
            showTotal();
            if (!data.cheques.length) return pasteMessage('No hay cheques en cartera con vencimiento hasta la fecha del depósito.');
            if (!batch.length && pending.length) return pasteMessage('El depósito admite hasta 200 líneas.');
            if (!pending.length) return pasteMessage('Esos cheques ya están en el depósito.');
            if (batch.length < pending.length) return pasteMessage(`Se agregaron ${batch.length} cheques. El depósito admite hasta 200 líneas.`);
            pasteMessage(batch.length === 1 ? 'Se agregó 1 cheque.' : `Se agregaron ${batch.length} cheques.`);
        } catch {
            pasteMessage('No se pudieron consultar los cheques.');
        } finally {
            pasting = false;
        }
    }

    form.addEventListener('click', event => {
        if (event.target.closest('[data-add-deposit]')) {
            const lines = form.querySelector('[data-deposit-lines]');
            lines.append(form.querySelector('[data-deposit-template]').content.cloneNode(true));
            const row = lines.lastElementChild;
            applyRow(row);
            row.querySelector('select').focus();
        }
        if (event.target.closest('[data-paste-cheques]')) void pasteCheques();
        if (event.target.closest('[data-remove-deposit]')) {
            event.target.closest('tr').remove();
            showTotal();
        }
    });

    const dialog = document.querySelector('[data-deposit-validation-dialog]');
    let saving = false;

    function showError(message) {
        dialog.querySelector('p').textContent = message;
        if (!dialog.open) dialog.showModal();
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        const data = new FormData(form);
        data.set('accion', 'guardar');
        saving = true;
        form.inert = true;
        try {
            const response = await fetch(form.action || window.location.href, {method: 'POST', headers: {Accept: 'application/json'}, body: data});
            if (response.headers.get('Content-Type')?.includes('application/json')) {
                const result = await response.json();
                if (response.ok && result.url) {
                    window.location.assign(result.url);
                    return;
                }
                if (result.error) {
                    showError(result.error);
                    return;
                }
            }
            showError('No se pudo confirmar el guardado. Verificá la sesión antes de volver a intentar.');
        } catch {
            showError('No se pudo confirmar el guardado. Verificá la conexión antes de volver a intentar.');
        } finally {
            saving = false;
            form.inert = false;
        }
    });

    applyRows();
})();
