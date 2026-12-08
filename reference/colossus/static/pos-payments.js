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
    const chequePanel = byId('pos-payment-cheque-panel');
    const chequeStatus = byId('pos-payment-cheque-status');
    const chequeForm = byId('pos-payment-cheque-form');
    const valePanel = byId('pos-payment-vale-panel');
    const valeStatus = byId('pos-payment-vale-status');
    const valeNumber = byId('pos-vale-number');
    const valeLookup = byId('pos-vale-lookup');
    const valeBeneficiary = byId('pos-vale-beneficiary');
    const valeAmount = byId('pos-vale-amount');
    const valeValidity = byId('pos-vale-validity');
    const valeId = byId('pos-vale-id');
    const valeLookupUrl = typeModal.dataset.valeLookupUrl || '';
    const chequeNumber = byId('pos-cheque-number');
    const chequeBank = byId('pos-cheque-bank');
    const chequeAccount = byId('pos-cheque-account');
    const chequeType = byId('pos-cheque-type');
    const chequeIssued = byId('pos-cheque-issued');
    const chequeCurrency = byId('pos-cheque-currency');
    const chequeAmount = byId('pos-cheque-amount');
    const chequeClient = byId('pos-cheque-client');
    const chequeState = byId('pos-cheque-state');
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
    const chequeCreateUrl = typeModal.dataset.chequeCreateUrl || '';
    const occasionalClientId = String(typeModal.dataset.occasionalClient || '');
    let closingPaymentsToSale = false;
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
    function needsVale(type) { return Boolean(type?.requiere_vale) || (type?.medio_nombre || '') === 'Vale'; }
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
            showPaymentAlert(method === 'Bancard'
                ? 'Esta computadora no tiene habilitado POS Bancard.'
                : 'Esta computadora no tiene habilitado POS Dinelco.');
            return false;
        }
        cardMethod = method;
        clearPaymentAlert();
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
        const shownRef = (refValue.startsWith('CHQ:') || refValue.startsWith('VALE:')) ? '' : refValue;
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

    function clearPaymentAlert() {
        if (entryStatus) {
            entryStatus.textContent = '';
            entryStatus.classList.remove('pos-payment-alert');
        }
        if (typeHint) typeHint.classList.remove('pos-payment-alert');
        if (chequeStatus) {
            chequeStatus.textContent = '';
            chequeStatus.classList.remove('pos-payment-alert');
            chequeStatus.hidden = true;
        }
        if (valeStatus) {
            valeStatus.textContent = '';
            valeStatus.classList.remove('pos-payment-alert');
            valeStatus.hidden = true;
        }
    }

    function clearValeSelection() {
        if (valeId) valeId.value = '';
        if (valeBeneficiary) valeBeneficiary.value = '';
        if (valeAmount) valeAmount.value = '';
        if (valeValidity) valeValidity.value = '';
    }

    function formatValeDate(value) {
        if (!value) return '—';
        const [y, m, d] = String(value).split('-');
        return (d && m && y) ? `${d}/${m}/${y}` : value;
    }

    async function lookupVale() {
        clearPaymentAlert();
        if (!valeLookupUrl) {
            showPaymentAlert('No se puede consultar vales en este puesto.');
            return null;
        }
        const number = (valeNumber?.value || '').trim();
        if (!number) {
            showPaymentAlert('Ingresá o escaneá el número del vale.', valeStatus);
            valeNumber?.focus();
            return null;
        }
        if (!/^\d+$/.test(number)) {
            clearValeSelection();
            showPaymentAlert('Ingresá un número de vale válido.', valeStatus);
            valeNumber?.focus();
            valeNumber?.select?.();
            return null;
        }
        const currency = pos.elements.moneda?.value;
        showPaymentStatus('Buscando vale…');
        try {
            const response = await fetch(
                valeLookupUrl + '?numero=' + encodeURIComponent(number)
                    + '&moneda=' + encodeURIComponent(currency || ''),
                {headers: {Accept: 'application/json'}},
            );
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                clearValeSelection();
                showPaymentAlert(payload.error || 'No se encontró el vale.', valeStatus);
                valeNumber?.focus();
                valeNumber?.select?.();
                return null;
            }
            const vale = payload.vale;
            const due = balance();
            const valeAmountValue = Number(vale.monto);
            if (!(valeAmountValue > 0)) {
                clearValeSelection();
                showPaymentAlert('El vale no tiene un monto válido.', valeStatus);
                return null;
            }
            // El vale se aplica siempre completo: no puede superar el saldo a pagar.
            if (valeAmountValue > due) {
                clearValeSelection();
                showPaymentAlert(
                    'El vale supera el saldo pendiente de la factura. No se permite canje parcial.',
                    valeStatus,
                );
                valeNumber?.focus();
                valeNumber?.select?.();
                return null;
            }
            valeId.value = String(vale.id);
            valeBeneficiary.value = vale.beneficiario || '';
            valeAmount.value = display(valeAmountValue);
            valeValidity.value = formatValeDate(vale.validez_desde) + ' a ' + formatValeDate(vale.validez_hasta);
            // Monto de pago = importe del vale (campo bloqueado).
            amount.value = String(valeAmountValue);
            amount.readOnly = true;
            reference.value = 'VALE:' + vale.id;
            showPaymentStatus('Vale ' + vale.numero + ' listo para canjear · ' + display(valeAmountValue));
            return vale;
        } catch {
            clearValeSelection();
            showPaymentAlert('No se pudo consultar el vale.', valeStatus);
            return null;
        }
    }

    function showPaymentAlert(message, target = entryStatus) {
        if (!target) return;
        target.hidden = false;
        target.textContent = message || '';
        target.classList.toggle('pos-payment-alert', Boolean(message));
    }

    function showPaymentStatus(message) {
        if (!entryStatus) return;
        entryStatus.classList.remove('pos-payment-alert');
        entryStatus.textContent = message || '';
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
        if (typeHint) {
            typeHint.textContent = '↑ / ↓ para moverte · Enter para elegir';
            typeHint.classList.remove('pos-payment-alert');
        }
        clearPaymentAlert();
        const submit = byId('pos-payment-submit');
        if (submit) submit.disabled = false;
    }

    function showEntry() {
        enteringPayment = true;
        typeModal.classList.add('is-entering-payment');
        setHidden(typeList, true);
        setHidden(typeHint, true);
        setHidden(entry, false);
    }

    function isFinalConsumerCustomer() {
        const customer = pos.elements.cliente;
        const value = String(customer?.value || '');
        if (!value) return true;
        if (occasionalClientId && value === occasionalClientId) return true;
        const label = (customer?.selectedOptions?.[0]?.textContent || '').trim();
        return /^consumidor\s*final\b/i.test(label);
    }

    function fillChequeDefaults() {
        const customer = pos.elements.cliente?.selectedOptions?.[0];
        const currency = pos.elements.moneda?.selectedOptions?.[0];
        if (chequeType) chequeType.value = 'Al día';
        if (chequeIssued) chequeIssued.value = new Date().toISOString().slice(0, 10);
        if (chequeCurrency) {
            chequeCurrency.value = currency?.textContent?.trim() || pos.dataset.currencyCode || '';
            chequeCurrency.dataset.currencyId = pos.elements.moneda?.value || '';
        }
        if (chequeClient) {
            chequeClient.value = customer?.textContent?.trim() || '';
            chequeClient.dataset.clientId = pos.elements.cliente?.value || '';
        }
        if (chequeState) chequeState.value = 'Registrado';
        if (chequeAmount) chequeAmount.value = formatGroupedAmount(balance());
        if (chequeNumber) chequeNumber.value = '';
        if (chequeBank) {
            chequeBank.value = '';
            chequeBank.dispatchEvent(new Event('change', {bubbles: true}));
        }
        if (chequeAccount) chequeAccount.value = '';
        if (chequeStatus) chequeStatus.textContent = '';
    }

    function chequeBankTrigger() {
        return chequeBank?.parentElement?.querySelector('.combo-trigger');
    }

    function focusChequeBank() {
        const trigger = chequeBankTrigger();
        if (trigger && !trigger.disabled) {
            trigger.focus();
            return;
        }
        chequeBank?.focus();
    }

    function focusChequePayButton() {
        byId('pos-payment-submit')?.focus();
    }

    function focusNextChequeField(from) {
        // Orden: Fecha → Nro → Banco → Cuenta → Monto → Pagar
        if (from === 'issued') {
            chequeNumber?.focus();
            chequeNumber?.select?.();
            return;
        }
        if (from === 'number') {
            focusChequeBank();
            return;
        }
        if (from === 'bank') {
            chequeAccount?.focus();
            chequeAccount?.select?.();
            return;
        }
        if (from === 'account') {
            chequeAmount?.focus();
            chequeAmount?.select?.();
            return;
        }
        if (from === 'amount') {
            focusChequePayButton();
            return;
        }
        focusChequePayButton();
    }

    function isChequeAdvanceKey(event) {
        return event.key === 'Enter' || event.key === 'Tab' || event.key === 'ArrowDown';
    }

    function syncReferenceRules(type) {
        clearPaymentAlert();
        const coupon = needsCoupon(type);
        const transfer = needsTransaction(type);
        const cheque = needsCheque(type);
        const vale = needsVale(type);
        const cash = isCash(type);
        const card = isCardPayment(type);
        const credit = isCreditCard(type);
        entry.classList.toggle('is-cheque-payment', cheque);
        entry.classList.toggle('is-vale-payment', vale);
        entry.classList.toggle('is-cash-payment', cash);
        entry.classList.toggle('is-card-payment', card);
        entry.classList.toggle('is-debit-card-payment', isDebitCard(type));
        setHidden(chequePanel, !cheque);
        setHidden(chequeForm, !cheque);
        setHidden(chequeStatus, true);
        setHidden(valePanel, !vale);
        setHidden(valeStatus, true);
        setHidden(cashPanel, !cash);
        setHidden(cardPanel, !card);
        setHidden(byId('pos-payment-card-installments-field'), !credit);
        setHidden(amountField, cash || card || cheque || vale);
        setHidden(referenceField, cheque || cash || card || vale);
        reference.required = coupon || transfer;
        reference.readOnly = false;
        reference.placeholder = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : '';
        const label = byId('pos-payment-reference-label');
        if (label) label.textContent = transfer ? 'N.º de transacción' : coupon ? 'N.º de cupón' : 'Referencia';
        amount.readOnly = cheque || cash || card || vale;
        amount.required = !(cash || card || cheque || vale);
        if (cheque) fillChequeDefaults();
        if (vale) {
            clearValeSelection();
            if (valeNumber) valeNumber.value = '';
            reference.value = '';
            amount.value = '';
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

    async function createClientCheque() {
        if (!chequeCreateUrl) throw new Error('Este puesto no puede registrar cheques de cliente.');
        if (isFinalConsumerCustomer()) {
            throw new Error('No se permiten pagos con cheque para Consumidor final.');
        }
        const body = new URLSearchParams({
            csrf: pos.elements.csrf.value,
            numero_cheque: chequeNumber?.value.trim() || '',
            banco: chequeBank?.value || '',
            cuenta_bancaria: chequeAccount?.value.trim() || '',
            tipo_cheque: 'Al día',
            fecha_emision: chequeIssued?.value || '',
            moneda: pos.elements.moneda.value || '',
            monto: String(parseGroupedAmount(chequeAmount?.value) || ''),
            cliente: pos.elements.cliente.value || '',
            // Emisor = cliente de la venta (sin campo editable en POS).
            nombre_emisor: (chequeClient?.value || pos.elements.cliente?.selectedOptions?.[0]?.textContent || '').trim(),
        });
        const response = await fetch(chequeCreateUrl, {
            method: 'POST',
            headers: {'Accept': 'application/json'},
            body,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'No se pudo guardar el cheque.');
        return payload;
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

    function isValeMediumButton(medium) {
        if (!medium) return false;
        if (typesForMedium(medium).some(needsVale)) return true;
        return /vale/i.test((medium.textContent || '').trim());
    }

    function choose(type) {
        if (needsCheque(type) && isFinalConsumerCustomer()) {
            if (typeHint) {
                typeHint.hidden = false;
                showPaymentAlert(
                    'No se permiten pagos con cheque para Consumidor final. Cambiá el cliente.',
                    typeHint,
                );
            }
            return;
        }
        if (needsVale(type) && isFinalConsumerCustomer()) {
            if (typeHint) {
                typeHint.hidden = false;
                showPaymentAlert(
                    'No se permiten pagos con vale para Consumidor final. Cambiá el cliente.',
                    typeHint,
                );
            }
            return;
        }
        clearPaymentAlert();
        chosen = type;
        byId('pos-payment-selected').textContent = type.descripcion;
        byId('pos-payment-types-title').textContent = type.descripcion;
        amount.step = pos.dataset.amountStep;
        amount.min = amount.step;
        cashTotal = balance();
        amount.max = String(cashTotal);
        amount.value = formatGroupedAmount(cashTotal);
        reference.value = '';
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
            if (!chequeCreateUrl) {
                showPaymentAlert('Este puesto no puede registrar cheques de cliente.');
                amount.focus();
                return;
            }
            chequeNumber?.focus();
            return;
        }
        if (needsVale(type)) {
            if (!valeLookupUrl) {
                showPaymentAlert('Este puesto no puede canjear vales.');
                return;
            }
            valeNumber?.focus();
            valeNumber?.select?.();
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
        clearPaymentAlert();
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
        clearPaymentAlert();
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
        clearPaymentAlert();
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

    valeLookup?.addEventListener('click', async () => {
        const vale = await lookupVale();
        if (vale) byId('pos-payment-submit')?.focus();
    });
    valeNumber?.addEventListener('keydown', async event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        const vale = await lookupVale();
        if (vale) byId('pos-payment-submit')?.focus();
    });

    chequeAmount?.addEventListener('input', () => {
        clearPaymentAlert();
        formatAmountInput(chequeAmount);
    });
    chequeAmount?.addEventListener('keydown', event => {
        if (event.isComposing || !isChequeAdvanceKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextChequeField('amount');
    });
    chequeIssued?.addEventListener('keydown', event => {
        if (event.isComposing || !isChequeAdvanceKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextChequeField('issued');
    });
    chequeNumber?.addEventListener('keydown', event => {
        if (event.isComposing || !isChequeAdvanceKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextChequeField('number');
    });
    chequeAccount?.addEventListener('keydown', event => {
        if (event.isComposing || !isChequeAdvanceKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        focusNextChequeField('account');
    });
    chequeBank?.addEventListener('change', () => {
        clearPaymentAlert();
        if (chequeBank.value) focusNextChequeField('bank');
    });
    chequeForm?.addEventListener('keydown', event => {
        if (event.isComposing) return;
        const trigger = event.target.closest?.('.combo-trigger');
        if (!trigger || !chequeBank || !trigger.parentElement?.contains(chequeBank)) return;
        const open = trigger.getAttribute('aria-expanded') === 'true';
        // Abrir lista con ↓/Espacio; Enter/Tab con banco elegido pasan a Cuenta.
        if (event.key === 'ArrowDown' || event.key === ' ' || event.key === 'Spacebar') {
            event.preventDefault();
            event.stopPropagation();
            if (!open) trigger.click();
            return;
        }
        if (event.key !== 'Enter' && event.key !== 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
        if (chequeBank.value) focusNextChequeField('bank');
        else if (!open) trigger.click();
    }, true);

    for (const medium of media) {
        medium.addEventListener('click', () => {
            // Vale + Consumidor final: aviso y no abrir la ventana de tipos/canje.
            if (isValeMediumButton(medium) && isFinalConsumerCustomer()) {
                clearPaymentAlert();
                if (status) {
                    status.hidden = false;
                    showPaymentAlert(
                        'No se permiten pagos con vale para Consumidor final. Cambiá el cliente.',
                        status,
                    );
                }
                medium.focus();
                return;
            }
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
        clearPaymentAlert();
        if (!chosen) {
            showPaymentAlert('Seleccioná un tipo de pago.');
            return;
        }

        let payAmount = parseGroupedAmount(amount.value);
        let change = 0;
        let cardMeta = {metodo: '', cuotas: '0', last4: '', cupon: ''};
        if (isCash(chosen)) {
            const due = balance();
            const given = tenderedAmount();
            if (!(due > 0)) {
                showPaymentAlert('Revisá el total a pagar.');
                return;
            }
            if (!(given > 0)) {
                showPaymentAlert('Ingresá el monto entregado.');
                tendered.focus();
                return;
            }
            // Pagos parciales: si entrega menos que el total, registra ese monto.
            payAmount = Math.min(given, due);
            change = given > due ? given - due : 0;
            amount.value = String(payAmount);
            reference.value = '';
        } else if (isCardPayment(chosen)) {
            payAmount = parseGroupedAmount(cardAmount.value);
            const due = balance();
            if (!(payAmount > 0)) {
                showPaymentAlert('Ingresá el monto del pago.');
                cardAmount.focus();
                return;
            }
            if (payAmount > due) {
                showPaymentAlert('El monto pago no puede ser mayor que el saldo a pagar.');
                cardAmount.focus();
                cardAmount.select();
                return;
            }
            const installments = isCreditCard(chosen) ? Number(cardInstallments.value || 0) : 0;
            if (isCreditCard(chosen) && (installments === 1 || installments < 0 || !Number.isInteger(installments))) {
                showPaymentAlert('Las cuotas deben ser 0 o al menos 2.');
                cardInstallments.focus();
                return;
            }
            if (!cardLast4.value.trim()) {
                showPaymentAlert('Campo obligatorio.');
                cardLast4.focus();
                return;
            }
            if (!/^\d{4}$/.test(cardLast4.value.trim())) {
                showPaymentAlert('Ingresá los 4 últimos números de la tarjeta.');
                cardLast4.focus();
                cardLast4.select();
                return;
            }
            if (!cardCoupon.value.trim()) {
                showPaymentAlert('Campo obligatorio.');
                cardCoupon.focus();
                return;
            }
            if (cardCoupon.value.trim().length > 10) {
                showPaymentAlert('El cupón admite hasta 10 dígitos.');
                cardCoupon.focus();
                cardCoupon.select();
                return;
            }
            if (cardMethod !== 'Manual') {
                showPaymentStatus('Confirmando cobro en POS ' + cardMethod + '…');
                const result = await confirmExternalPos(cardMethod);
                if (!result?.ok) {
                    showPaymentAlert('No se pudo confirmar el cobro en el POS.');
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
        } else if (needsVale(chosen)) {
            if (isFinalConsumerCustomer()) {
                showPaymentAlert(
                    'No se permiten pagos con vale para Consumidor final. Cambiá el cliente.',
                    valeStatus || entryStatus,
                );
                return;
            }
            const due = balance();
            if (!(valeId?.value || '').trim()) {
                const found = await lookupVale();
                if (!found) return;
            }
            if (!(valeId?.value || '').trim() || !(reference.value || '').startsWith('VALE:')) {
                showPaymentAlert('Buscá el vale antes de pagar.', valeStatus);
                valeNumber?.focus();
                return;
            }
            // Monto fijo = importe del vale; no se edita.
            payAmount = Number(amount.value);
            if (!(payAmount > 0)) {
                showPaymentAlert('El vale no tiene un monto válido.', valeStatus);
                return;
            }
            if (payAmount > due) {
                showPaymentAlert(
                    'El vale supera el saldo pendiente de la factura. No se permite canje parcial.',
                    valeStatus,
                );
                return;
            }
            amount.value = String(payAmount);
            amount.readOnly = true;
            reference.value = 'VALE:' + valeId.value.trim();
        } else if (needsCheque(chosen)) {
            const due = balance();
            if (isFinalConsumerCustomer()) {
                showPaymentAlert('No se permiten pagos con cheque para Consumidor final. Cambiá el cliente.');
                return;
            }
            payAmount = parseGroupedAmount(chequeAmount?.value);
            if (!(chequeNumber?.value || '').trim()) {
                showPaymentAlert('Campo obligatorio.');
                chequeNumber?.focus();
                return;
            }
            if (!chequeBank?.value) {
                showPaymentAlert('Campo obligatorio.');
                focusChequeBank();
                return;
            }
            if (!(chequeAccount?.value || '').trim()) {
                showPaymentAlert('Campo obligatorio.');
                chequeAccount?.focus();
                return;
            }
            if (!chequeIssued?.value) {
                showPaymentAlert('Campo obligatorio.');
                chequeIssued?.focus();
                return;
            }
            if (!(payAmount > 0)) {
                showPaymentAlert('Ingresá el monto del cheque.');
                chequeAmount?.focus();
                return;
            }
            if (!(chequeClient?.value || '').trim()) {
                showPaymentAlert('Seleccioná un cliente para el cheque.');
                return;
            }
            if (payAmount > due) {
                showPaymentAlert('El cheque supera el saldo pendiente.');
                chequeAmount?.focus();
                return;
            }
            showPaymentStatus('Guardando cheque de cliente…');
            try {
                const created = await createClientCheque();
                reference.value = 'CHQ:' + created.id;
                payAmount = Number(created.monto);
            } catch (error) {
                showPaymentAlert(error.message || 'No se pudo guardar el cheque.');
                return;
            }
            amount.value = String(payAmount);
        } else if (!(payAmount > 0)) {
            showPaymentAlert('Ingresá el importe del pago.');
            amount.focus();
            return;
        } else if (payAmount > balance()) {
            showPaymentAlert('El importe no puede ser mayor que el saldo pendiente.');
            amount.focus();
            amount.select?.();
            return;
        } else {
            amount.value = String(payAmount);
        }

        if ((needsCoupon(chosen) || needsTransaction(chosen)) && !reference.value.trim()) {
            showPaymentAlert(needsTransaction(chosen)
                ? 'Ingresá el número de transacción bancaria.'
                : 'Ingresá el número de cupón del voucher.');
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
        const confirmCheque = needsCheque(chosen) && paid;
        if (confirmCard || confirmCheque) storeSuccessMessage('Factura guardada correctamente');
        else storeSuccessMessage('');
        enteringPayment = false;
        if (paid && (isCash(chosen) || confirmCard || confirmCheque)) autoConfirmSale = true;
        typeModal.close();
        if (paid && (isCash(chosen) || confirmCard || confirmCheque)) modal.close();
        else if (paid) modal.close();
    });

    function focusSaleArticle() {
        const paid = balance() === 0 && paymentRows().length > 0;
        const target = paid && !closingPaymentsToSale ? byId('confirm-pos-sale') : byId('pos-barcode');
        target?.focus();
        target?.select?.();
    }

    function restorePosFullscreen() {
        if (typeof window.posMaintainFullscreen === 'function') {
            window.posMaintainFullscreen();
            return;
        }
        const bounce = () => {
            if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
            document.documentElement.requestFullscreen().catch(() => { /* sin permiso */ });
        };
        bounce();
        queueMicrotask(bounce);
        requestAnimationFrame(bounce);
        [0, 16, 50, 100, 200, 400].forEach(ms => setTimeout(bounce, ms));
    }

    function closePaymentsToSale() {
        closingPaymentsToSale = true;
        enteringPayment = false;
        autoConfirmSale = false;
        if (typeHint) typeHint.classList.remove('pos-payment-alert');
        if (deleteDialog?.open) {
            deleteDialog.returnValue = 'cancel';
            deleteDialog.close();
        }
        if (reviewModal?.open) reviewModal.close();
        if (typeModal.open) typeModal.close();
        if (modal.open) modal.close();
        const article = byId('pos-barcode');
        article?.focus();
        article?.select?.();
        restorePosFullscreen();
        queueMicrotask(() => {
            article?.focus();
            article?.select?.();
            restorePosFullscreen();
            closingPaymentsToSale = false;
        });
    }

    function paymentDialogOpen() {
        return Boolean(modal.open || typeModal.open || reviewModal?.open || deleteDialog?.open);
    }

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !(paymentDialogOpen() || closingPaymentsToSale)) return;
        // preventDefault evita que el navegador abandone F11; luego cerramos pagos.
        event.preventDefault();
        event.stopPropagation();
        if (paymentDialogOpen()) closePaymentsToSale();
        else restorePosFullscreen();
        restorePosFullscreen();
    }, true);
    document.addEventListener('keyup', event => {
        if (event.key !== 'Escape' || !(paymentDialogOpen() || closingPaymentsToSale)) return;
        event.preventDefault();
        event.stopPropagation();
        restorePosFullscreen();
        const article = byId('pos-barcode');
        article?.focus();
        article?.select?.();
    }, true);

    for (const dialog of [modal, typeModal, reviewModal, deleteDialog]) {
        dialog?.addEventListener('cancel', event => {
            event.preventDefault();
            // Igual que Efectivo/Cheque: Escape cierra todo y vuelve al artículo.
            closePaymentsToSale();
        });
    }

    modal.querySelector('[data-close-payment]').addEventListener('click', () => closePaymentsToSale());
    typeModal.querySelector('[data-payment-types-back]').addEventListener('click', () => {
        // En canje de Vale, Volver/Escape deben salir al artículo (como las demás formas).
        if (enteringPayment && chosen && needsVale(chosen)) {
            closePaymentsToSale();
            return;
        }
        if (enteringPayment) {
            showTypeList();
            byId('pos-payment-types-title').textContent = activeMedium?.textContent.trim() || 'Tipos de Pago';
            (typeList.querySelector('button:not(:disabled)') || typeModal.querySelector('[data-payment-types-back]')).focus();
            return;
        }
        closePaymentsToSale();
    });
    typeModal.addEventListener('close', () => {
        showTypeList();
        if (closingPaymentsToSale || autoConfirmSale || !modal.open) return;
        (activeMedium && !activeMedium.disabled ? activeMedium : media.find(button => !button.disabled)
            || modal.querySelector('[data-close-payment]'))?.focus();
    });
    modal.addEventListener('close', () => {
        if (closingPaymentsToSale) return;
        if (autoConfirmSale) {
            autoConfirmSale = false;
            setTimeout(() => {
                const confirm = byId('confirm-pos-sale');
                if (confirm && !confirm.disabled) pos.requestSubmit(confirm);
            }, 0);
            return;
        }
        setTimeout(focusSaleArticle, 0);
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
    reviewModal?.querySelector('[data-close-payment-review]')?.addEventListener('click', () => closePaymentsToSale());
    reviewModal?.addEventListener('close', () => {
        if (closingPaymentsToSale || autoConfirmSale) return;
        setTimeout(focusSaleArticle, 0);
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
        if (closingPaymentsToSale) return;
        if (reviewModal.open) reviewRows.focus();
    });
    window.addEventListener('pos:review-payments', openReview);
})();
