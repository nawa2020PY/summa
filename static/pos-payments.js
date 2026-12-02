(() => {
    const pos = document.querySelector('.quick-pos');
    const byId = id => document.getElementById(id);
    const modal = byId('pos-payments');
    const typeModal = byId('pos-payment-types');
    const entry = byId('pos-payment-entry');
    const typeList = byId('pos-payment-type-list');
    const panel = byId('payment-panel');
    const rows = byId('payments');
    const amount = byId('pos-payment-amount');
    const reference = byId('pos-payment-reference');
    const referenceField = byId('pos-payment-reference-field');
    const chequeField = byId('pos-payment-cheque-field');
    const chequeSelect = byId('pos-payment-cheque');
    const chequeStatus = byId('pos-payment-cheque-status');
    const chequeNew = byId('pos-payment-cheque-new');
    const entryStatus = byId('pos-payment-entry-status');
    const status = byId('pos-payment-status');
    const media = [...modal.querySelectorAll('[data-medium-id]')];
    const types = JSON.parse(byId('pos-payment-catalog').textContent);
    const shiftTypes = new Set([...byId('payments-row').content.querySelectorAll('[data-medium]')]
        .map(option => Number(option.value)));
    const chequesUrl = typeModal.dataset.chequesUrl || '';
    const chequeNewUrl = typeModal.dataset.chequeNewUrl || '';
    let chosen;
    let activeMedium;

    const balance = () => Number(pos.dataset.balance);
    const display = value => pos.dataset.currencyCode + ' ' + numericPrecision.format(value, Math.log10(Number(pos.dataset.scale)));
    function typesForMedium(medium) {
        return types.filter(type => type.medio === Number(medium.dataset.mediumId));
    }

    function unavailableReason(type) {
        if (!shiftTypes.has(type.id)) return 'No habilitado en el turno';
        if (type.moneda !== Number(pos.elements.moneda.value)) return 'Requiere factura en ' + type.moneda_codigo;
        return '';
    }

    function needsCoupon(type) {
        return Boolean(type?.requiere_cupon);
    }
    function needsTransaction(type) {
        return Boolean(type?.requiere_transaccion);
    }
    function needsCheque(type) {
        return Boolean(type?.requiere_cheque);
    }

    function syncReferenceRules(type) {
        entryStatus.textContent = '';
        const coupon = needsCoupon(type);
        const transfer = needsTransaction(type);
        const cheque = needsCheque(type);
        chequeField.hidden = !cheque;
        chequeStatus.hidden = !cheque;
        chequeNew.hidden = !cheque || !chequeNewUrl;
        if (chequeNewUrl) chequeNew.href = chequeNewUrl;
        referenceField.hidden = cheque;
        reference.required = coupon || transfer;
        reference.readOnly = false;
        reference.placeholder = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : '';
        const label = byId('pos-payment-reference-label');
        if (label) label.textContent = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : 'Referencia';
        amount.readOnly = cheque;
        if (!cheque) {
            chequeSelect.replaceChildren(new Option('Seleccionar cheque', ''));
            chequeStatus.textContent = '';
        }
    }

    async function loadCheques() {
        if (!chequesUrl || !chosen || !needsCheque(chosen)) return;
        chequeStatus.textContent = 'Buscando cheques…';
        chequeSelect.replaceChildren(new Option('Seleccionar cheque', ''));
        const url = new URL(chequesUrl, location.href);
        url.searchParams.set('cliente', pos.elements.cliente.value || '');
        url.searchParams.set('moneda', pos.elements.moneda.value || '');
        try {
            const response = await fetch(url, {cache: 'no-store'});
            if (!response.ok) throw new Error();
            const payload = await response.json();
            const cheques = payload.cheques || [];
            for (const cheque of cheques) {
                const option = new Option(cheque.numero_cheque + ' · ' + cheque.monto, 'CHQ:' + cheque.id);
                option.dataset.amount = cheque.monto;
                option.dataset.number = cheque.numero_cheque;
                chequeSelect.append(option);
            }
            chequeStatus.textContent = cheques.length
                ? 'Seleccioná un cheque del cliente con la misma moneda e importe.'
                : 'Sin cheques disponibles para el cliente y la moneda.';
        } catch {
            chequeStatus.textContent = 'No se pudieron consultar los cheques.';
        }
    }

    function paymentRows() {
        return [...rows.children].filter(row => row.querySelector('[name="tipo_pago"]')?.value);
    }

    function sync() {
        rows.dispatchEvent(new Event('input',{bubbles:true}));
        repaint();
    }

    function removePayment(row) {
        row.remove();
        sync();
        const firstRemove = byId('pos-payment-rows').querySelector('.pos-payment-remove');
        (firstRemove || media.find(button => !button.disabled) || byId('show-pos-payments'))?.focus();
    }

    function repaint() {
        const remaining = balance();
        byId('pos-payments-balance').textContent = remaining < 0 ? display(-remaining) + ' de excedente' : display(remaining);
        const list = byId('pos-payment-rows');
        const clearAll = byId('pos-clear-payments');
        list.replaceChildren();
        for (const row of paymentRows()) {
            const payment = row.querySelector('[name="tipo_pago"]');
            const li = document.createElement('li');
            const title = document.createElement('span');
            const refValue = row.querySelector('[name="referencia"]').value;
            const shownRef = refValue.startsWith('CHQ:') ? '' : refValue;
            title.textContent = payment.selectedOptions[0].textContent + (shownRef ? ' · ' + shownRef : '');
            const value = document.createElement('strong');
            value.textContent = display(Number(row.querySelector('[name="importe"]').value));
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'pos-payment-remove';
            remove.textContent = 'Quitar';
            remove.setAttribute('aria-label', 'Quitar pago ' + payment.selectedOptions[0].textContent);
            remove.addEventListener('click', () => removePayment(row));
            li.append(title, value, remove);
            list.append(li);
        }
        if (clearAll) clearAll.hidden = !list.children.length;
        for (const medium of media) medium.disabled = remaining <= 0 || typesForMedium(medium).length === 0;
        status.textContent = remaining < 0 ? 'Quitá un pago y volvé a cargar el importe correcto.'
            : remaining === 0 && list.children.length ? 'El total está cubierto. Podés quitar un pago para corregirlo.'
            : media.every(button => button.disabled) && remaining > 0 ? 'No hay tipos de pago activos.'
            : remaining > 0 ? 'Elegí un medio de pago o quitá uno aplicado.' : 'Agregá artículos para cobrar.';
    }

    function openPayments(focusRemove = false) {
        if (modal.open) {
            repaint();
            return;
        }
        repaint();
        modal.showModal();
        const firstRemove = byId('pos-payment-rows').querySelector('.pos-payment-remove');
        if (focusRemove && firstRemove) {
            firstRemove.focus();
            return;
        }
        (media.find(button => !button.disabled)
            || firstRemove
            || modal.querySelector('[data-close-payment]'))?.focus();
    }

    function choose(type) {
        chosen = type;
        byId('pos-payment-selected').textContent = type.descripcion;
        amount.step = pos.dataset.amountStep;
        amount.min = amount.step;
        amount.max = String(balance());
        amount.value = amount.max;
        reference.value = '';
        chequeSelect.value = '';
        syncReferenceRules(type);
        entry.hidden = false;
        if (needsCheque(type)) {
            if (!chequesUrl) {
                entryStatus.textContent = 'Este puesto no puede seleccionar cheques de cliente.';
                amount.focus();
                return;
            }
            void loadCheques().then(() => chequeSelect.focus());
            return;
        }
        if (reference.required) {
            amount.focus();
            amount.select();
            return;
        }
        amount.focus();
        amount.select();
    }

    chequeSelect?.addEventListener('change', () => {
        entryStatus.textContent = '';
        const option = chequeSelect.selectedOptions[0];
        if (!option?.value) {
            reference.value = '';
            amount.value = amount.max;
            return;
        }
        reference.value = option.value;
        amount.value = option.dataset.amount || amount.max;
        const chequeAmount = Number(option.dataset.amount);
        if (chequeAmount > balance()) {
            entryStatus.textContent = 'El cheque supera el saldo pendiente.';
        }
    });

    for (const medium of media) {
        medium.addEventListener('click', () => {
            activeMedium = medium;
            chosen = undefined;
            entry.hidden = true;
            typeList.replaceChildren();
            byId('pos-payment-types-title').textContent = medium.textContent.trim();
            for (const type of typesForMedium(medium)) {
                const li = document.createElement('li');
                const button = document.createElement('button');
                button.className = 'secondary';
                button.type = 'button';
                const reason = unavailableReason(type);
                button.textContent = type.descripcion + ' · ' + type.moneda_codigo + (reason ? ' — ' + reason : '');
                button.disabled = Boolean(reason);
                button.addEventListener('click', () => choose(type));
                li.append(button);
                typeList.append(li);
            }
            typeModal.showModal();
            (typeList.querySelector('button:not(:disabled)') || typeModal.querySelector('[data-close-payment]')).focus();
        });
    }

    function movePaymentFocus(event, buttons) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const choices = buttons.filter(button => !button.disabled);
        if (!choices.length) return;
        const current = choices.indexOf(document.activeElement);
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const next = current === -1 ? (direction > 0 ? 0 : choices.length - 1)
            : (current + direction + choices.length) % choices.length;
        choices[next].focus();
    }

    modal.addEventListener('keydown', event => {
        if (!typeModal.open) movePaymentFocus(event,media);
    });
    typeList.addEventListener('keydown', event => {
        movePaymentFocus(event,[...typeList.querySelectorAll('button')]);
    });

    entry.addEventListener('submit', event => {
        event.preventDefault();
        entryStatus.textContent = '';
        if (!chosen || !amount.checkValidity() || !(Number(amount.value) > 0 && Number(amount.value) <= balance())) {
            entryStatus.textContent = 'Revisá el importe del pago.';
            amount.focus();
            return;
        }
        if (needsCheque(chosen)) {
            if (!chequeSelect.value) {
                entryStatus.textContent = 'Seleccioná un cheque de cliente para el pago.';
                chequeSelect.focus();
                return;
            }
            if (Number(amount.value) > balance()) {
                entryStatus.textContent = 'El cheque supera el saldo pendiente.';
                return;
            }
            reference.value = chequeSelect.value;
        } else if ((needsCoupon(chosen) || needsTransaction(chosen)) && !reference.value.trim()) {
            entryStatus.textContent = needsTransaction(chosen)
                ? 'Ingresá el número de transacción bancaria.'
                : 'Ingresá el número de cupón del voucher.';
            reference.focus();
            return;
        }
        const row = [...rows.children].find(line => !line.querySelector('[name="tipo_pago"]').value
            && !line.querySelector('[name="importe"]').value && !line.querySelector('[name="referencia"]').value) || add('payments');
        row.querySelector('[name="tipo_pago"]').value = String(chosen.id);
        row.querySelector('[name="importe"]').value = amount.value;
        row.querySelector('[name="referencia"]').value = reference.value.trim();
        sync();
        typeModal.close();
        // Dejá abierta la ventana de pagos para revisar o quitar filas si hace falta corregir.
        if (balance() === 0) {
            status.textContent = 'El total está cubierto. Revisá los pagos o volvé a la venta para confirmar.';
            byId('pos-payment-rows').querySelector('.pos-payment-remove')?.focus();
        }
    });

    for (const dialog of [modal,typeModal]) {
        dialog.querySelector('[data-close-payment]').addEventListener('click', () => dialog.close());
    }
    typeModal.addEventListener('close', () => {
        if (!modal.open) return;
        (byId('pos-payment-rows').querySelector('.pos-payment-remove')
            || (activeMedium && !activeMedium.disabled ? activeMedium : null)
            || media.find(button => !button.disabled)
            || modal.querySelector('[data-close-payment]'))?.focus();
    });
    modal.addEventListener('close', () => {
        const paid = balance() === 0 && paymentRows().length > 0;
        const target = paid ? byId('confirm-pos-sale') : byId('pos-barcode');
        // Tras cerrar el dialog el navegador restaura el foco; aplazar para ganar a esa restauración.
        setTimeout(() => target?.focus(), 0);
    });
    byId('pos-clear-payments')?.addEventListener('click', () => {
        for (const row of paymentRows()) row.remove();
        sync();
        media.find(button => !button.disabled)?.focus();
    });
    byId('show-pos-payments').addEventListener('click', () => {
        if (panel.hidden) return;
        openPayments(paymentRows().length > 0 && balance() === 0);
    });
    byId('pos-payment-summary')?.addEventListener('click', () => {
        if (panel.hidden) return;
        openPayments(paymentRows().length > 0);
    });
    window.addEventListener('pos:review-payments', () => openPayments(true));
})();
