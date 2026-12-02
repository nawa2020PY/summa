(() => {
    const pos = document.querySelector('.quick-pos');
    const byId = id => document.getElementById(id);
    const modal = byId('pos-payments');
    const typeModal = byId('pos-payment-types');
    const reviewModal = byId('pos-payment-review');
    const deleteDialog = byId('pos-payment-delete-confirm');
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
    const reviewRows = byId('pos-payment-review-rows');
    const reviewStatus = byId('pos-payment-review-status');
    const media = [...modal.querySelectorAll('[data-medium-id]')];
    const types = JSON.parse(byId('pos-payment-catalog').textContent);
    const shiftTypes = new Set([...byId('payments-row').content.querySelectorAll('[data-medium]')]
        .map(option => Number(option.value)));
    const chequesUrl = typeModal.dataset.chequesUrl || '';
    const chequeNewUrl = typeModal.dataset.chequeNewUrl || '';
    let chosen;
    let activeMedium;
    let reviewIndex = 0;
    let pendingDeleteRow = null;

    const balance = () => Number(pos.dataset.balance);
    const display = value => pos.dataset.currencyCode + ' ' + numericPrecision.format(value, Math.log10(Number(pos.dataset.scale)));
    function typesForMedium(medium) {
        return types.filter(type => type.medio === Number(medium.dataset.mediumId));
    }
    function paymentRows() {
        return [...rows.children].filter(row => row.querySelector('[name="tipo_pago"]')?.value);
    }
    function unavailableReason(type) {
        if (!shiftTypes.has(type.id)) return 'No habilitado en el turno';
        if (type.moneda !== Number(pos.elements.moneda.value)) return 'Requiere factura en ' + type.moneda_codigo;
        return '';
    }
    function needsCoupon(type) { return Boolean(type?.requiere_cupon); }
    function needsTransaction(type) { return Boolean(type?.requiere_transaccion); }
    function needsCheque(type) { return Boolean(type?.requiere_cheque); }

    function paymentLabel(row) {
        const payment = row.querySelector('[name="tipo_pago"]');
        const refValue = row.querySelector('[name="referencia"]').value;
        const shownRef = refValue.startsWith('CHQ:') ? '' : refValue;
        return payment.selectedOptions[0].textContent + (shownRef ? ' · ' + shownRef : '');
    }

    function sync() {
        rows.dispatchEvent(new Event('input', {bubbles: true}));
        repaint();
        if (reviewModal?.open) paintReview();
    }

    function setHidden(node, hide) {
        if (!node) return;
        node.hidden = hide;
        node.toggleAttribute('hidden', hide);
    }

    function syncReferenceRules(type) {
        entryStatus.textContent = '';
        const coupon = needsCoupon(type);
        const transfer = needsTransaction(type);
        const cheque = needsCheque(type);
        entry.classList.toggle('is-cheque-payment', cheque);
        setHidden(chequeField, !cheque);
        setHidden(chequeStatus, !cheque);
        setHidden(chequeNew, !cheque || !chequeNewUrl);
        if (chequeNewUrl) chequeNew.href = chequeNewUrl;
        setHidden(referenceField, cheque);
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

    function repaint() {
        const remaining = balance();
        byId('pos-payments-balance').textContent = remaining < 0 ? display(-remaining) + ' de excedente' : display(remaining);
        const list = byId('pos-payment-rows');
        list.replaceChildren();
        for (const row of paymentRows()) {
            const li = document.createElement('li');
            const title = document.createElement('span');
            title.textContent = paymentLabel(row);
            const value = document.createElement('strong');
            value.textContent = display(Number(row.querySelector('[name="importe"]').value));
            li.append(title, value);
            list.append(li);
        }
        for (const medium of media) medium.disabled = remaining <= 0 || typesForMedium(medium).length === 0;
        status.textContent = remaining < 0 ? 'Quitá un pago desde Ver pagos y volvé a cargar el importe correcto.'
            : remaining === 0 && list.children.length ? 'El total está cubierto.'
            : media.every(button => button.disabled) && remaining > 0 ? 'No hay tipos de pago activos.'
            : remaining > 0 ? 'Elegí un medio de pago.' : 'Agregá artículos para cobrar.';
    }

    function paintReview() {
        const remaining = balance();
        byId('pos-payment-review-balance').textContent = remaining < 0
            ? display(-remaining) + ' de excedente' : display(remaining);
        const applied = paymentRows();
        reviewRows.replaceChildren();
        applied.forEach((row, index) => {
            const li = document.createElement('li');
            li.className = 'pos-payment-review-row';
            li.tabIndex = -1;
            li.dataset.index = String(index);
            li.setAttribute('role', 'option');
            li.setAttribute('aria-selected', index === reviewIndex ? 'true' : 'false');
            const title = document.createElement('span');
            title.textContent = paymentLabel(row);
            const value = document.createElement('strong');
            value.textContent = display(Number(row.querySelector('[name="importe"]').value));
            li.append(title, value);
            li.addEventListener('click', () => selectReviewRow(index));
            reviewRows.append(li);
        });
        if (!applied.length) {
            reviewIndex = 0;
            reviewStatus.textContent = 'No hay pagos aplicados en esta venta.';
            return;
        }
        if (reviewIndex >= applied.length) reviewIndex = applied.length - 1;
        if (reviewIndex < 0) reviewIndex = 0;
        selectReviewRow(reviewIndex, false);
        reviewStatus.textContent = 'Supr elimina el pago seleccionado (pide confirmación).';
    }

    function selectReviewRow(index, focusList = true) {
        const items = [...reviewRows.querySelectorAll('.pos-payment-review-row')];
        if (!items.length) return;
        reviewIndex = Math.max(0, Math.min(index, items.length - 1));
        items.forEach((item, i) => {
            item.classList.toggle('is-selected', i === reviewIndex);
            item.setAttribute('aria-selected', i === reviewIndex ? 'true' : 'false');
        });
        items[reviewIndex].scrollIntoView({block: 'nearest'});
        if (focusList) reviewRows.focus();
    }

    function askDeleteSelected() {
        const applied = paymentRows();
        const row = applied[reviewIndex];
        if (!row) return;
        pendingDeleteRow = row;
        const message = deleteDialog.querySelector('#pos-payment-delete-message');
        if (message) {
            message.textContent = '¿Eliminar el pago “' + paymentLabel(row) + ' · '
                + display(Number(row.querySelector('[name="importe"]').value)) + '”?';
        }
        if (!deleteDialog.open) deleteDialog.showModal();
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
        if (Number(option.dataset.amount) > balance()) {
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
            !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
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
        if (!typeModal.open) movePaymentFocus(event, media);
    });
    typeList.addEventListener('keydown', event => {
        movePaymentFocus(event, [...typeList.querySelectorAll('button')]);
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
        const paid = balance() === 0;
        typeModal.close();
        if (paid) modal.close();
    });

    for (const dialog of [modal, typeModal]) {
        dialog.querySelector('[data-close-payment]').addEventListener('click', () => dialog.close());
    }
    typeModal.addEventListener('close', () => {
        if (!modal.open) return;
        (activeMedium && !activeMedium.disabled ? activeMedium : media.find(button => !button.disabled)
            || modal.querySelector('[data-close-payment]'))?.focus();
    });
    modal.addEventListener('close', () => {
        const paid = balance() === 0 && paymentRows().length > 0;
        const target = paid ? byId('confirm-pos-sale') : byId('pos-barcode');
        setTimeout(() => target?.focus(), 0);
    });

    byId('show-pos-payments').addEventListener('click', () => {
        if (panel.hidden || modal.open) return;
        repaint();
        modal.showModal();
        (media.find(button => !button.disabled) || modal.querySelector('[data-close-payment]')).focus();
    });

    function openReview() {
        if (reviewModal.open) {
            paintReview();
            reviewRows.focus();
            return;
        }
        reviewIndex = 0;
        paintReview();
        reviewModal.showModal();
        reviewRows.focus();
    }

    byId('show-pos-payment-review')?.addEventListener('click', openReview);
    reviewModal?.querySelector('[data-close-payment-review]')?.addEventListener('click', () => reviewModal.close());
    reviewModal?.addEventListener('close', () => {
        setTimeout(() => (balance() === 0 && paymentRows().length
            ? byId('confirm-pos-sale') : byId('pos-barcode'))?.focus(), 0);
    });
    reviewRows?.addEventListener('keydown', event => {
        if (deleteDialog?.open) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            selectReviewRow(reviewIndex + 1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            selectReviewRow(reviewIndex - 1);
        } else if (event.key === 'Delete' || event.key === 'Supr') {
            event.preventDefault();
            askDeleteSelected();
        }
    });
    deleteDialog?.addEventListener('close', () => {
        if (deleteDialog.returnValue === 'accept' && pendingDeleteRow?.isConnected) {
            pendingDeleteRow.remove();
            sync();
            paintReview();
        }
        pendingDeleteRow = null;
        if (reviewModal.open) reviewRows.focus();
    });
    window.addEventListener('pos:review-payments', openReview);
})();
