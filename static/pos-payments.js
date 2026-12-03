(() => {
    const pos = document.querySelector('.quick-pos');
    const byId = id => document.getElementById(id);
    const modal = byId('pos-payments');
    const typeModal = byId('pos-payment-types');
    const reviewModal = byId('pos-payment-review');
    const deleteDialog = byId('pos-payment-delete-confirm');
    const entry = byId('pos-payment-entry');
    const typeList = byId('pos-payment-type-list');
    const typeHint = byId('pos-payment-types-hint');
    const panel = byId('payment-panel');
    const rows = byId('payments');
    const amount = byId('pos-payment-amount');
    const amountField = byId('pos-payment-amount-field');
    const reference = byId('pos-payment-reference');
    const referenceField = byId('pos-payment-reference-field');
    const chequeField = byId('pos-payment-cheque-field');
    const chequeSelect = byId('pos-payment-cheque');
    const chequeStatus = byId('pos-payment-cheque-status');
    const chequeNew = byId('pos-payment-cheque-new');
    const cashPanel = byId('pos-payment-cash-panel');
    const totalField = byId('pos-payment-total');
    const tendered = byId('pos-payment-tendered');
    const changeField = byId('pos-payment-change');
    const cardPanel = byId('pos-payment-card-panel');
    const cardBalance = byId('pos-payment-card-balance');
    const cardAmount = byId('pos-payment-card-amount');
    const cardDescription = byId('pos-payment-card-description');
    const cardInstallments = byId('pos-payment-card-installments');
    const cardLast4 = byId('pos-payment-card-last4');
    const cardCoupon = byId('pos-payment-card-coupon');
    const cardMethods = [...(cardPanel?.querySelectorAll('[data-card-method]') || [])];
    const entryStatus = byId('pos-payment-entry-status');
    const status = byId('pos-payment-status');
    const reviewRows = byId('pos-payment-review-rows');
    const reviewStatus = byId('pos-payment-review-status');
    const media = [...modal.querySelectorAll('[data-medium-id]')];
    const types = JSON.parse(byId('pos-payment-catalog').textContent);
    const terminal = JSON.parse(byId('pos-terminal-config')?.textContent || '{}');
    const shiftTypes = new Set([...byId('payments-row').content.querySelectorAll('[data-medium]')]
        .map(option => Number(option.value)));
    const chequesUrl = typeModal.dataset.chequesUrl || '';
    const chequeNewUrl = typeModal.dataset.chequeNewUrl || '';
    const CHANGE_KEY = 'posUltimoVuelto';
    const SUCCESS_KEY = 'posMensajeExito';
    const CARD_TEXT = {
        Bancard: 'Realizar el cobro por el POS de BANCARD',
        Dinelco: 'Realizar el cobro por el POS de DINELCO',
        Manual: 'Carga manual del voucher de tarjeta',
    };
    let chosen;
    let activeMedium;
    let reviewIndex = 0;
    let pendingDeleteRow = null;
    let enteringPayment = false;
    let autoConfirmSale = false;
    let cashTotal = 0;
    let cardMethod = 'Manual';

    const balance = () => Number(pos.dataset.balance);
    const scalePlaces = () => Math.log10(Number(pos.dataset.scale));
    const display = value => pos.dataset.currencyCode + ' ' + numericPrecision.format(value, scalePlaces());
    const displayChange = value => numericPrecision.format(value, scalePlaces()) + ' ' + pos.dataset.currencyCode;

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
    function needsCoupon(type) { return Boolean(type?.requiere_cupon) && !isCardPayment(type); }
    function needsTransaction(type) { return Boolean(type?.requiere_transaccion); }
    function needsCheque(type) { return Boolean(type?.requiere_cheque); }
    function isCash(type) { return (type?.medio_nombre || '') === 'Efectivo'; }
    function isCreditCard(type) { return Boolean(type?.requiere_tarjeta) || (type?.medio_nombre || '') === 'Tarjeta de crédito'; }
    function isDebitCard(type) { return (type?.medio_nombre || '') === 'Tarjeta de débito'; }
    function isCardPayment(type) { return isCreditCard(type) || isDebitCard(type); }

    function cardMethodAllowed(method) {
        if (method === 'Manual') return true;
        if (!terminal.utiliza_pos) return false;
        if (method === 'Bancard') return Boolean(terminal.utilizar_pos_bancard);
        if (method === 'Dinelco') return Boolean(terminal.utilizar_pos_dinelco);
        return false;
    }

    function setCardMethod(method) {
        if (!cardMethodAllowed(method)) {
            entryStatus.textContent = method === 'Bancard'
                ? 'Esta computadora no tiene habilitado POS Bancard.'
                : 'Esta computadora no tiene habilitado POS Dinelco.';
            return false;
        }
        cardMethod = method;
        entryStatus.textContent = '';
        for (const button of cardMethods) {
            button.classList.toggle('is-selected', button.dataset.cardMethod === method);
        }
        if (cardDescription) cardDescription.value = CARD_TEXT[method] || '';
        return true;
    }

    function syncCardMethodButtons() {
        for (const button of cardMethods) {
            const method = button.dataset.cardMethod;
            const allowed = cardMethodAllowed(method);
            button.disabled = !allowed;
            button.hidden = method !== 'Manual' && !allowed;
            button.toggleAttribute('hidden', button.hidden);
        }
        if (!cardMethodAllowed(cardMethod)) setCardMethod('Manual');
        else setCardMethod(cardMethod);
    }

    /** Stub de integración POS: confirma localmente hasta cablear Bancard/Dinelco. */
    async function confirmExternalPos(method) {
        const url = method === 'Bancard' ? terminal.url_pos_bancard : terminal.url_pos_dinelco;
        if (!url) {
            return {ok: true, stub: true};
        }
        return {ok: true, stub: true, url};
    }

    function storeSuccessMessage(text) {
        try {
            if (text) sessionStorage.setItem(SUCCESS_KEY, text);
            else sessionStorage.removeItem(SUCCESS_KEY);
        } catch { /* ignore */ }
    }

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

    function parseGroupedAmount(text) {
        const raw = String(text ?? '').trim();
        if (!raw) return NaN;
        let normalized = raw;
        if (normalized.includes(',')) {
            normalized = normalized.replaceAll('.', '').replace(',', '.');
        } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
            normalized = normalized.replaceAll('.', '').replace(',', '.');
        } else {
            normalized = normalized.replace(/[^\d.,]/g, '');
            if (normalized.includes(',')) normalized = normalized.replaceAll('.', '').replace(',', '.');
            else if ((normalized.match(/\./g) || []).length > 1) normalized = normalized.replaceAll('.', '');
        }
        const value = Number(normalized);
        return Number.isFinite(value) ? value : NaN;
    }

    function formatGroupedAmount(value) {
        if (!(value >= 0) || !Number.isFinite(value)) return '';
        return numericPrecision.format(value, scalePlaces());
    }

    function tenderedAmount() {
        return parseGroupedAmount(tendered?.value);
    }

    function formatAmountInput(input) {
        if (!input) return;
        const places = scalePlaces();
        const caretFromEnd = input.value.length - (input.selectionEnd ?? input.value.length);
        if (places === 0) {
            const digits = input.value.replace(/\D/g, '');
            input.value = digits === '' ? '' : formatGroupedAmount(Number(digits));
        } else {
            const given = parseGroupedAmount(input.value);
            if (Number.isFinite(given) && given >= 0) input.value = formatGroupedAmount(given);
        }
        const pos = Math.max(0, input.value.length - caretFromEnd);
        try { input.setSelectionRange(pos, pos); } catch { /* ignore */ }
    }

    function formatTenderedInput() {
        formatAmountInput(tendered);
    }

    function cashChange() {
        const given = tenderedAmount();
        if (!(given > 0) || !(cashTotal > 0) || given <= cashTotal) return 0;
        return given - cashTotal;
    }

    function refreshCashChange() {
        if (!chosen || !isCash(chosen)) return;
        const change = cashChange();
        changeField.value = change > 0 ? displayChange(change) : '';
    }

    function storeLastChange(change) {
        try {
            if (change > 0) {
                sessionStorage.setItem(CHANGE_KEY, JSON.stringify({texto: displayChange(change)}));
            } else {
                sessionStorage.removeItem(CHANGE_KEY);
            }
        } catch {
            /* ignore quota / private mode */
        }
    }

    function showTypeList() {
        enteringPayment = false;
        chosen = undefined;
        typeModal.classList.remove('is-entering-payment');
        setHidden(typeList, false);
        setHidden(typeHint, false);
        setHidden(entry, true);
        entry.classList.remove('is-cash-payment', 'is-cheque-payment', 'is-card-payment', 'is-debit-card-payment');
    }

    function showEntry() {
        enteringPayment = true;
        typeModal.classList.add('is-entering-payment');
        setHidden(typeList, true);
        setHidden(typeHint, true);
        setHidden(entry, false);
    }

    function syncReferenceRules(type) {
        entryStatus.textContent = '';
        const coupon = needsCoupon(type);
        const transfer = needsTransaction(type);
        const cheque = needsCheque(type);
        const cash = isCash(type);
        const card = isCardPayment(type);
        const credit = isCreditCard(type);
        entry.classList.toggle('is-cheque-payment', cheque);
        entry.classList.toggle('is-cash-payment', cash);
        entry.classList.toggle('is-card-payment', card);
        entry.classList.toggle('is-debit-card-payment', isDebitCard(type));
        setHidden(chequeField, !cheque);
        setHidden(chequeStatus, !cheque);
        setHidden(chequeNew, !cheque || !chequeNewUrl);
        if (chequeNewUrl) chequeNew.href = chequeNewUrl;
        setHidden(cashPanel, !cash);
        setHidden(cardPanel, !card);
        setHidden(byId('pos-payment-card-installments-field'), !credit);
        setHidden(amountField, cash || card);
        setHidden(referenceField, cheque || cash || card);
        reference.required = coupon || transfer;
        reference.readOnly = false;
        reference.placeholder = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : '';
        const label = byId('pos-payment-reference-label');
        if (label) label.textContent = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : 'Referencia';
        amount.readOnly = cheque || cash || card;
        amount.required = !(cash || card);
        if (!cheque) {
            chequeSelect.replaceChildren(new Option('Seleccionar cheque', ''));
            chequeStatus.textContent = '';
        }
        if (!cash) {
            tendered.value = '';
            changeField.value = '';
            totalField.value = '';
        }
        if (card) {
            syncCardMethodButtons();
            if (cardInstallments) cardInstallments.value = '0';
            if (cardLast4) cardLast4.value = '';
            if (cardCoupon) cardCoupon.value = '';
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
        byId('pos-payment-types-title').textContent = type.descripcion;
        amount.step = pos.dataset.amountStep;
        amount.min = amount.step;
        cashTotal = balance();
        amount.max = String(cashTotal);
        amount.value = formatGroupedAmount(cashTotal);
        reference.value = '';
        chequeSelect.value = '';
        syncReferenceRules(type);
        showEntry();
        if (isCash(type)) {
            totalField.value = displayChange(cashTotal);
            tendered.value = formatGroupedAmount(cashTotal);
            amount.value = String(cashTotal);
            refreshCashChange();
            tendered.focus();
            tendered.select();
            return;
        }
        if (isCardPayment(type)) {
            cardBalance.value = displayChange(cashTotal);
            cardAmount.value = formatGroupedAmount(cashTotal);
            amount.value = String(cashTotal);
            setCardMethod(cardMethodAllowed(cardMethod) ? cardMethod : 'Manual');
            cardAmount.focus();
            cardAmount.select();
            return;
        }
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

    function focusCardManualButton() {
        const manual = byId('pos-card-manual');
        if (manual && !manual.disabled) {
            manual.focus();
            return;
        }
        cardMethods.find(button => !button.disabled && !button.hidden)?.focus();
    }

    function focusNextCardField(from) {
        if (from === 'amount') {
            focusCardManualButton();
            return;
        }
        if (from === 'method') {
            const installmentsField = byId('pos-payment-card-installments-field');
            if (isDebitCard(chosen) || installmentsField?.hidden) {
                cardLast4?.focus();
                cardLast4?.select?.();
                return;
            }
            cardInstallments?.focus();
            cardInstallments?.select?.();
            return;
        }
        if (from === 'installments') {
            cardLast4?.focus();
            cardLast4?.select?.();
            return;
        }
        if (from === 'last4') {
            cardCoupon?.focus();
            cardCoupon?.select?.();
            return;
        }
        byId('pos-payment-submit')?.focus();
    }

    for (const button of cardMethods) {
        button.addEventListener('click', () => setCardMethod(button.dataset.cardMethod));
        button.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            if (setCardMethod(button.dataset.cardMethod)) focusNextCardField('method');
        });
    }

    tendered?.addEventListener('input', () => {
        entryStatus.textContent = '';
        formatTenderedInput();
        refreshCashChange();
    });
    tendered?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        // Enter en monto entregado solo salta a Pagar; no confirma la venta.
        event.preventDefault();
        event.stopPropagation();
        byId('pos-payment-submit')?.focus();
    });
    cardAmount?.addEventListener('input', () => {
        entryStatus.textContent = '';
        formatAmountInput(cardAmount);
    });
    cardAmount?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextCardField('amount');
    });
    amount?.addEventListener('input', () => {
        if (amount.readOnly || amountField?.hidden) return;
        entryStatus.textContent = '';
        formatAmountInput(amount);
    });
    cardInstallments?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextCardField('installments');
    });
    cardLast4?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextCardField('last4');
    });
    cardCoupon?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextCardField('coupon');
    });

    chequeSelect?.addEventListener('change', () => {
        entryStatus.textContent = '';
        const option = chequeSelect.selectedOptions[0];
        if (!option?.value) {
            reference.value = '';
            amount.value = formatGroupedAmount(Number(amount.max));
            return;
        }
        reference.value = option.value;
        const chequeAmount = Number(option.dataset.amount || amount.max);
        amount.value = formatGroupedAmount(chequeAmount);
        if (chequeAmount > balance()) {
            entryStatus.textContent = 'El cheque supera el saldo pendiente.';
        }
    });

    for (const medium of media) {
        medium.addEventListener('click', () => {
            activeMedium = medium;
            showTypeList();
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
            (typeList.querySelector('button:not(:disabled)') || typeModal.querySelector('[data-payment-types-back]')).focus();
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

    entry.addEventListener('submit', async event => {
        event.preventDefault();
        entryStatus.textContent = '';
        if (!chosen) {
            entryStatus.textContent = 'Seleccioná un tipo de pago.';
            return;
        }

        let payAmount = parseGroupedAmount(amount.value);
        let change = 0;
        let cardMeta = {metodo: '', cuotas: '0', last4: '', cupon: ''};
        if (isCash(chosen)) {
            payAmount = cashTotal;
            const given = tenderedAmount();
            if (!(payAmount > 0) || payAmount > balance()) {
                entryStatus.textContent = 'Revisá el total a pagar.';
                return;
            }
            if (!(given > 0)) {
                entryStatus.textContent = 'Ingresá el monto entregado.';
                tendered.focus();
                return;
            }
            if (given < payAmount) {
                entryStatus.textContent = 'El monto entregado no cubre el total a pagar.';
                tendered.focus();
                tendered.select();
                return;
            }
            change = given - payAmount;
            amount.value = String(payAmount);
            reference.value = '';
        } else if (isCardPayment(chosen)) {
            payAmount = parseGroupedAmount(cardAmount.value);
            const due = balance();
            if (!(payAmount > 0)) {
                entryStatus.textContent = 'Ingresá el monto del pago.';
                cardAmount.focus();
                return;
            }
            if (payAmount > due) {
                entryStatus.textContent = 'El monto pago no puede ser mayor que el saldo a pagar.';
                cardAmount.focus();
                cardAmount.select();
                return;
            }
            const installments = isCreditCard(chosen) ? Number(cardInstallments.value || 0) : 0;
            if (isCreditCard(chosen) && (installments === 1 || installments < 0 || !Number.isInteger(installments))) {
                entryStatus.textContent = 'Las cuotas deben ser 0 o al menos 2.';
                cardInstallments.focus();
                return;
            }
            if (!cardLast4.value.trim()) {
                entryStatus.textContent = 'Campo obligatorio.';
                cardLast4.focus();
                return;
            }
            if (!/^\d{4}$/.test(cardLast4.value.trim())) {
                entryStatus.textContent = 'Ingresá los 4 últimos números de la tarjeta.';
                cardLast4.focus();
                cardLast4.select();
                return;
            }
            if (!cardCoupon.value.trim()) {
                entryStatus.textContent = 'Campo obligatorio.';
                cardCoupon.focus();
                return;
            }
            if (cardCoupon.value.trim().length > 10) {
                entryStatus.textContent = 'El cupón admite hasta 10 dígitos.';
                cardCoupon.focus();
                cardCoupon.select();
                return;
            }
            if (cardMethod !== 'Manual') {
                entryStatus.textContent = 'Confirmando cobro en POS ' + cardMethod + '…';
                const result = await confirmExternalPos(cardMethod);
                if (!result?.ok) {
                    entryStatus.textContent = 'No se pudo confirmar el cobro en el POS.';
                    return;
                }
            }
            amount.value = String(payAmount);
            reference.value = cardCoupon.value.trim();
            cardMeta = {
                metodo: cardMethod,
                cuotas: String(installments || 0),
                last4: cardLast4.value.trim(),
                cupon: cardCoupon.value.trim(),
            };
        } else if (!(payAmount > 0 && payAmount <= balance())) {
            entryStatus.textContent = 'Revisá el importe del pago.';
            amount.focus();
            return;
        } else {
            amount.value = String(payAmount);
        }

        if (needsCheque(chosen)) {
            if (!chequeSelect.value) {
                entryStatus.textContent = 'Seleccioná un cheque de cliente para el pago.';
                chequeSelect.focus();
                return;
            }
            if (payAmount > balance()) {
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
        row.querySelector('[name="importe"]').value = String(payAmount);
        row.querySelector('[name="referencia"]').value = reference.value.trim();
        const metodoInput = row.querySelector('[name="metodo_tarjeta"]');
        const cuotasInput = row.querySelector('[name="cuotas_tarjeta"]');
        const last4Input = row.querySelector('[name="tarjeta_ultimos"]');
        const cuponInput = row.querySelector('[name="cupon_tarjeta"]');
        if (metodoInput) metodoInput.value = cardMeta.metodo;
        if (cuotasInput) cuotasInput.value = cardMeta.cuotas;
        if (last4Input) last4Input.value = cardMeta.last4;
        if (cuponInput) cuponInput.value = cardMeta.cupon;
        sync();
        const paid = balance() === 0;
        if (isCash(chosen)) storeLastChange(change);
        else storeLastChange(0);
        const confirmCard = isCardPayment(chosen) && paid && (cardMethod === 'Manual' || cardMethod === 'Bancard' || cardMethod === 'Dinelco');
        if (confirmCard) storeSuccessMessage('Factura guardada correctamente');
        else storeSuccessMessage('');
        enteringPayment = false;
        if (paid && (isCash(chosen) || confirmCard)) autoConfirmSale = true;
        typeModal.close();
        if (paid && (isCash(chosen) || confirmCard)) modal.close();
        else if (paid) modal.close();
    });

    modal.querySelector('[data-close-payment]').addEventListener('click', () => modal.close());
    typeModal.querySelector('[data-payment-types-back]').addEventListener('click', () => {
        if (enteringPayment) {
            showTypeList();
            byId('pos-payment-types-title').textContent = activeMedium?.textContent.trim() || 'Tipos de Pago';
            (typeList.querySelector('button:not(:disabled)') || typeModal.querySelector('[data-payment-types-back]')).focus();
            return;
        }
        typeModal.close();
    });
    typeModal.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        enteringPayment = false;
        typeModal.close();
        if (modal.open) modal.close();
    });
    typeModal.addEventListener('close', () => {
        showTypeList();
        if (!modal.open) return;
        if (autoConfirmSale) return;
        (activeMedium && !activeMedium.disabled ? activeMedium : media.find(button => !button.disabled)
            || modal.querySelector('[data-close-payment]'))?.focus();
    });
    modal.addEventListener('close', () => {
        if (autoConfirmSale) {
            autoConfirmSale = false;
            setTimeout(() => {
                const confirm = byId('confirm-pos-sale');
                if (confirm && !confirm.disabled) pos.requestSubmit(confirm);
            }, 0);
            return;
        }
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
