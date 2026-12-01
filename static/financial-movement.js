(() => {
    const form = document.getElementById('finance-form');
    const chequesUrl = document.currentScript.dataset.chequesUrl;
    const movement = document.currentScript.dataset.movement;
    const choices = new Map();

    async function loadCheques() {
        const key = [form.elements.tipo.value, form.elements.moneda.value, form.elements.fecha.value].join('|');
        if (!choices.has(key)) {
            const url = new URL(chequesUrl, location.href);
            url.searchParams.set('tipo', form.elements.tipo.value);
            url.searchParams.set('moneda', form.elements.moneda.value);
            url.searchParams.set('fecha', form.elements.fecha.value);
            if (movement) url.searchParams.set('movimiento', movement);
            choices.set(key, fetch(url, {cache: 'no-store'}).then(result => {
                if (!result.ok) throw new Error();
                return result.json();
            }).then(data => data.cheques));
        }
        return choices.get(key);
    }

    function fillCheques(select, cheques) {
        const current = select.value;
        select.replaceChildren(new Option('Seleccionar cheque', ''));
        const taken = new Set([...form.querySelectorAll('[data-finance-cheque]')]
            .filter(other => other !== select && !other.hidden).map(other => other.value));
        for (const cheque of cheques) {
            const label = [cheque.numero_cheque, cheque.monto, cheque.detalle].filter(Boolean).join(' · ');
            const option = new Option(label, cheque.id);
            option.dataset.amount = cheque.monto;
            option.disabled = taken.has(String(cheque.id));
            select.append(option);
        }
        select.value = current;
        if (select.value !== current) select.value = '';
    }

    async function updateCheques() {
        if (!chequesUrl) return;
        let cheques = null;
        for (const row of form.querySelectorAll('[data-finance-lines="pagos"] tr')) {
            const type = row.querySelector('[data-finance-select]');
            const select = row.querySelector('[data-finance-cheque]');
            const reference = row.querySelector('[name="numero_cheque"]');
            const amount = row.querySelector('[name="importe_pago"]');
            if (!type || !select) continue;
            const isCheque = type.selectedOptions[0]?.dataset.cheque === '1';
            select.hidden = !isCheque;
            reference.hidden = isCheque;
            if (!isCheque) {
                select.value = '';
                amount.readOnly = false;
                continue;
            }
            reference.value = '';
            try {
                cheques ??= await loadCheques();
                fillCheques(select, cheques);
            } catch {
                select.replaceChildren(new Option('No se pudieron consultar los cheques', ''));
            }
            const chosen = select.selectedOptions[0];
            amount.readOnly = Boolean(select.value);
            if (select.value && chosen.dataset.amount) amount.value = chosen.dataset.amount;
        }
    }
    function updateChoices() {
        const direction = form.elements.tipo.value === 'Entrada' ? 'in' : 'out';
        const currency = form.elements.moneda.value;
        for (const select of form.querySelectorAll('[name="causa"], [data-finance-select]')) {
            for (const option of select.options) {
                if (!option.value) continue;
                const allowed = option.dataset.active === '1' &&
                    (option.dataset.currency ? option.dataset.currency === currency : option.dataset[direction] === '1');
                option.hidden = option.disabled = !allowed;
            }
            if (select.selectedOptions[0]?.disabled) select.value = '';
            const code = select.closest('tr')?.querySelector('[data-finance-code]');
            if (code) code.textContent = select.selectedOptions[0]?.dataset.code || '';
        }
    }
    form.addEventListener('change', event => {
        updateChoices();
        const reset = ['tipo', 'moneda', 'fecha'].includes(event.target.name);
        if (reset) for (const select of form.querySelectorAll('[data-finance-cheque]')) select.value = '';
        void updateCheques();
    });
    form.addEventListener('click', event => {
        const add = event.target.closest('[data-add-finance]');
        if (add) {
            const key = add.dataset.addFinance;
            const lines = form.querySelector(`[data-finance-lines="${key}"]`);
            lines.append(form.querySelector(`[data-finance-template="${key}"]`).content.cloneNode(true));
            updateChoices();
            void updateCheques();
            lines.lastElementChild.querySelector('select').focus();
        }
        const remove = event.target.closest('[data-remove-finance]');
        if (remove) {
            remove.closest('tr').remove();
            void updateCheques();
        }
    });
    updateChoices();
    void updateCheques();
})();
