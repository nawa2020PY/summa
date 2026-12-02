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
    const status = byId('pos-payment-status');
    const media = [...modal.querySelectorAll('[data-medium-id]')];
    const types = JSON.parse(byId('pos-payment-catalog').textContent);
    const shiftTypes = new Set([...byId('payments-row').content.querySelectorAll('[data-medium]')]
        .map(option => Number(option.value)));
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

    function sync() {
        rows.dispatchEvent(new Event('input',{bubbles:true}));
        repaint();
    }

    function repaint() {
        const remaining = balance();
        byId('pos-payments-balance').textContent = remaining < 0 ? display(-remaining) + ' de excedente' : display(remaining);
        const list = byId('pos-payment-rows');
        list.replaceChildren();
        for (const row of rows.children) {
            const payment = row.querySelector('[name="tipo_pago"]');
            if (!payment.value) continue;
            const li = document.createElement('li');
            const title = document.createElement('span');
            title.textContent = payment.selectedOptions[0].textContent;
            const value = document.createElement('strong');
            value.textContent = display(Number(row.querySelector('[name="importe"]').value));
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'secondary';
            remove.textContent = 'Quitar';
            remove.addEventListener('click', () => {
                row.remove();
                sync();
                media.find(button => !button.disabled)?.focus();
            });
            li.append(title,value,remove);
            list.append(li);
        }
        for (const medium of media) medium.disabled = remaining <= 0 || typesForMedium(medium).length === 0;
        status.textContent = remaining < 0 ? 'Quitá un pago y volvé a cargar el importe correcto.'
            : remaining === 0 && list.children.length ? 'El total está cubierto.'
            : media.every(button => button.disabled) && remaining > 0 ? 'No hay tipos de pago activos.'
            : remaining > 0 ? 'Elegí un medio de pago.' : 'Agregá artículos para cobrar.';
    }

    function choose(type) {
        chosen = type;
        byId('pos-payment-selected').textContent = type.descripcion;
        amount.step = pos.dataset.amountStep;
        amount.min = amount.step;
        amount.max = String(balance());
        amount.value = amount.max;
        reference.value = '';
        entry.hidden = false;
        amount.focus();
        amount.select();
    }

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
        if (!chosen || !amount.checkValidity() || !(Number(amount.value) > 0 && Number(amount.value) <= balance())) return;
        const row = [...rows.children].find(line => !line.querySelector('[name="tipo_pago"]').value
            && !line.querySelector('[name="importe"]').value && !line.querySelector('[name="referencia"]').value) || add('payments');
        row.querySelector('[name="tipo_pago"]').value = String(chosen.id);
        row.querySelector('[name="importe"]').value = amount.value;
        row.querySelector('[name="referencia"]').value = reference.value;
        sync();
        const paid = balance() === 0;
        typeModal.close();
        if (paid) modal.close();
    });

    for (const dialog of [modal,typeModal]) {
        dialog.querySelector('[data-close-payment]').addEventListener('click', () => dialog.close());
    }
    typeModal.addEventListener('close', () => {
        if (!modal.open) return;
        (activeMedium?.disabled ? byId('pos-payment-rows').querySelector('button') : activeMedium)?.focus();
    });
    modal.addEventListener('close', () => {
        const paid = balance() === 0 &&
            [...rows.querySelectorAll('select[name="tipo_pago"]')].some(select => select.value);
        const target = paid
            ? (byId('confirm-pos-sale') || document.querySelector('.record-toolbar .action-save'))
            : byId('pos-barcode');
        // Tras cerrar el dialog el navegador restaura el foco; aplazar para ganar a esa restauración.
        setTimeout(() => target?.focus(), 0);
    });
    byId('show-pos-payments').addEventListener('click', () => {
        if (panel.hidden || modal.open) return;
        repaint();
        modal.showModal();
        (media.find(button => !button.disabled) || modal.querySelector('[data-close-payment]')).focus();
    });
})();
