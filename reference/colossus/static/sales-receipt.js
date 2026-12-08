(() => {
    const settings = document.currentScript.dataset;
    const form = document.getElementById('receipt-form');
    const detail = JSON.parse(document.getElementById('receipt-detail').textContent);
    const find = (selector) => document.querySelector(selector);
    const supplierPayment = 'supplierPayment' in settings;
    const partyKey = supplierPayment ? 'proveedor' : 'cliente';
    const client = find('[name="' + partyKey + '"]');
    const currency = find('[name="moneda"]');
    const date = find('[name="fecha"]');
    const invoiceBody = find('[data-receipt-invoices]');
    const paymentBody = find('[data-receipt-payments]');
    const status = find('[data-receipt-status]');
    let quotes = {};
    let cheques = [];
    let query;
    const omitted = new Set();

    function notice(message) {
        status.textContent = message;
        status.hidden = !message;
    }

    const precision = () => Number(currency.selectedOptions[0]?.dataset.precision || 0);
    const format = (value, places) => new Intl.NumberFormat('es-PY', {
        minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: 'always'
    }).format(value).replace(/(?<=\d)[\s\u00a0\u202f](?=\d)/g, '.');
    function showRates(localRate, secondaryRate) {
        const localField = find('[data-receipt-rate]');
        const secondaryField = find('[data-receipt-secondary]');
        localField.value = supplierPayment && localRate ? format(Number(localRate), precision()) : localRate;
        secondaryField.value = supplierPayment && secondaryRate
            ? format(Number(secondaryRate), Number(settings.secondaryPrecision)) : secondaryRate;
    }

    const parse = (field) => field.dataset.formatted === field.value
        ? field.dataset.raw : field.value.includes(',') ? field.value.replaceAll('.', '').replace(',', '.') :
        /^\d{1,3}(\.\d{3})+$/.test(field.value) ? field.value.replaceAll('.', '') : field.value;
    function display(field, raw, places) {
        field.dataset.raw = raw;
        field.value = raw === '' ? '' : format(Number(raw), places);
        field.dataset.formatted = field.value;
    }
    function moneyField(field, raw, places) {
        display(field, raw, places());
        field.addEventListener('focus', () => { field.value = parse(field).replace('.', ','); });
        field.addEventListener('blur', () => {
            const value = parse(field);
            if (value === '' || Number.isFinite(Number(value))) display(field,value,places());
            totals();
        });
    }
    let difference = 0;

    function totals() {
        const places = precision();
        const scale = 10 ** places;
        let applied = 0;
        for (const row of invoiceBody.rows) {
            const amount = Number(parse(row.querySelector('[name="aplicado"]')) || 0);
            const rate = Number(row.dataset.rate);
            const units = Math.round((!form && row.dataset.collected ? Number(row.dataset.collected) : amount * rate) * scale);
            row.cells[7].textContent = format(units / scale, places);
            applied += units;
        }
        const received = Array.from(paymentBody.querySelectorAll('[name="importe"]'))
            .reduce((sum, field) => sum + Math.round(Number(parse(field) || 0) * scale), 0);
        difference = (received-applied)/scale;
        for (const [key,units] of Object.entries({aplicado:applied,recibido:received,diferencia:received-applied})) {
            find('[data-total="' + key + '"]').value = format(units / scale, places);
        }
    }

    function invoiceRows(items, previous = []) {
        const saved = new Map(previous.map(item => [item.factura + ':' + item.cuota,item]));
        invoiceBody.replaceChildren();
        for (const item of items) {
            const key = item.factura + ':' + item.cuota;
            if (omitted.has(key)) continue;
            const old = saved.get(key);
            const row = invoiceBody.insertRow();
            const rate = String(item.moneda_id) === currency.value ? '1' : (quotes[item.moneda_id] || item.tasa || '');
            row.dataset.rate = rate;
            row.dataset.collected = item.pagado || item.cobrado || "";
            const invoicePlaces = item.decimales ?? (String(item.moneda_id) === currency.value ? precision() : (item.moneda === 'PYG' ? 0 : 2));
            const invoiceLink = document.createElement('a');
            invoiceLink.href = settings.invoiceUrl.replace(/0$/, String(item.factura));
            invoiceLink.textContent = item.numero || item.factura;
            invoiceLink.title = supplierPayment ? 'Ver factura de compra' : 'Ver factura de venta';
            row.insertCell().append(invoiceLink);
            for (const value of [item.cuota ?? '—',item.vencimiento || '—',item.moneda || '—',item.saldo != null ? format(Number(item.saldo), invoicePlaces) : '—']) {
                row.insertCell().textContent = value;
            }
            const cell = row.insertCell();
            for (const [name,value] of Object.entries({factura:item.factura,cuota:item.cuota ?? '',aplicado:old?.aplicado ?? item.aplicado ?? item.saldo ?? ''})) {
                const field = document.createElement('input');
                field.name = name;
                field.value = value;
                if (name === 'aplicado') {
                    field.inputMode = 'decimal';
                    moneyField(field,String(value),() => invoicePlaces);
                    field.setAttribute('aria-label','Importe aplicado');
                    field.readOnly = !form;
                    field.addEventListener('input',totals);
                } else field.type = 'hidden';
                cell.append(field);
            }
            row.insertCell().textContent = rate || '—';
            row.insertCell();
            if (form) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'row-action edit-record';
                remove.setAttribute('aria-label', 'Quitar factura o cuota del recibo');
                remove.title = 'Quitar fila';
                remove.textContent = '⌫';
                remove.addEventListener('click', () => {
                    omitted.add(key);
                    row.remove();
                    totals();
                });
                row.insertCell().append(remove);
            }
        }
        totals();
    }

    function paymentControls(row) {
        const type = row.querySelector('[name="tipo_pago"]');
        const cheque = row.querySelector('[name="cheque"]');
        const reference = row.querySelector('[name="referencia_pago"]');
        for (const option of type.options) {
            if (option.value && form) option.disabled = option.hidden = option.dataset.moneda !== currency.value;
        }
        if (type.selectedOptions[0]?.disabled) type.value = '';
        const medium = type.selectedOptions[0]?.dataset.medio;
        const isCheque = medium === 'Cheque' || (!form && Boolean(cheque.value));
        cheque.hidden = !isCheque;
        row.querySelector('[data-new-cheque]')?.toggleAttribute('hidden',!isCheque);
        if (!isCheque) cheque.value = '';
        reference.readOnly = !form || isCheque;
        reference.required = Boolean(form) && ['Tarjeta de crédito','Tarjeta de débito','Transferencia'].includes(medium);
        reference.placeholder = medium === 'Transferencia' ? 'N.º de transacción' : reference.required ? 'N.º de cupón' : '';
    }

    function fillCheques(row, selected = '') {
        const select = row.querySelector('[name="cheque"]');
        const preserved = select.selectedOptions[0];
        select.replaceChildren(new Option('Seleccionar cheque',''));
        for (const cheque of cheques) {
            const option = new Option(cheque.numero_cheque + ' · ' + cheque.monto,cheque.id);
            option.dataset.amount = cheque.monto;
            option.dataset.number = cheque.numero_cheque;
            select.append(option);
        }
        if (selected && !Array.from(select.options).some(option => option.value === String(selected))) {
            select.append(new Option(preserved?.value ? preserved.text : row.querySelector('[name="referencia_pago"]').value || String(selected),selected));
        }
        select.value = selected || '';
        paymentControls(row);
    }

    function addPayment(payment = {}) {
        const row = find('[data-receipt-payment-template]').content.firstElementChild.cloneNode(true);
        const type = row.querySelector('[name="tipo_pago"]');
        type.value = payment.tipo_pago || '';
        const amount = row.querySelector('[name="importe"]');
        const reference = row.querySelector('[name="referencia_pago"]');
        moneyField(amount,String(payment.importe ?? (difference ? Math.abs(difference).toFixed(precision()) : '')),precision);
        reference.value = payment.referencia || '';
        fillCheques(row,payment.cheque);
        type.addEventListener('change',() => { paymentControls(row); totals(); });
        row.querySelector('[name="cheque"]').addEventListener('change',event => {
            const option = event.target.selectedOptions[0];
            reference.value = option?.dataset.number ? 'Cheque Nro. ' + option.dataset.number : '';
            if (option?.dataset.amount) display(amount,option.dataset.amount,precision());
            totals();
        });
        row.querySelector('[data-new-cheque]')?.addEventListener('click',() => {
            row.addEventListener('pointerenter',() => void refresh(true),{once:true});
        });
        row.querySelector('[data-remove-payment]')?.addEventListener('click',() => {row.remove(); totals();});
        amount.addEventListener('input',totals);
        paymentBody.append(row);
        totals();
    }

    async function refresh(keepAmounts = false, paste = false) {
        find('[data-receipt-document]').value = client.selectedOptions[0]?.dataset.documento || '';
        if (!form || !date.value || !currency.value) return;
        query?.abort();
        const controller = new AbortController();
        query = controller;
        const url = new URL(settings.url,location.href);
        url.search = new URLSearchParams({[partyKey]:client.value,moneda:currency.value,fecha:date.value,recibo:settings.item});
        try {
            const response = await fetch(url,{signal:controller.signal,cache:'no-store'});
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (query !== controller) return;
            const previous = keepAmounts ? Array.from(invoiceBody.rows, row => ({
                factura:row.querySelector('[name="factura"]').value,
                cuota:row.querySelector('[name="cuota"]').value || null,
                aplicado:parse(row.querySelector('[name="aplicado"]'))
            })) : [];
            quotes = data.conversiones;
            cheques = data.cheques;
            showRates(data.tasa, data.secundaria);
            const previousKeys = new Set(previous.map(item => item.factura + ':' + item.cuota));
            const invoices = supplierPayment && !paste
                ? data.facturas.filter(item => previousKeys.has(item.factura + ':' + item.cuota))
                : data.facturas;
            invoiceRows(invoices, previous);
            for (const row of paymentBody.children) {
                const selected = row.querySelector('[name="cheque"]').value;
                fillCheques(row, cheques.some(c => String(c.id) === selected) ? selected : '');
            }
            notice(!data.tasa || !data.secundaria ? 'Falta una cotización aplicable.' :
                client.value && !data.facturas.length ? (supplierPayment ? 'El proveedor no tiene facturas ni cuotas pendientes.' : 'El cliente no tiene facturas ni cuotas pendientes.') : '');
        } catch {
            if (!controller.signal.aborted) notice('No se pudieron consultar las facturas, los cheques y las tasas.');
        }
    }

    form?.addEventListener('formdata', event => {
        for (const name of ['aplicado','importe']) {
            event.formData.delete(name);
            for (const field of form.querySelectorAll('[name="' + name + '"]')) {
                event.formData.append(name,parse(field));
            }
        }
    });
    showRates(find('[data-receipt-rate]').value, find('[data-receipt-secondary]').value);
    invoiceRows(detail.aplicaciones);
    for (const payment of detail.pagos) addPayment(payment);
    find('[data-add-receipt-payment]')?.addEventListener('click',() => addPayment());
    find('[data-paste-invoices]')?.addEventListener('click', () => {
        if (!client.value) {
            notice('Seleccioná un proveedor.');
            return;
        }
        omitted.clear();
        void refresh(true, true);
    });
    client.addEventListener('change',() => {
        omitted.clear();
        if (supplierPayment) invoiceRows([]);
        void refresh(false, supplierPayment);
    });
    currency.addEventListener('change',() => void refresh(true));
    date.addEventListener('change',() => void refresh(true));
    void refresh(true);
})();
