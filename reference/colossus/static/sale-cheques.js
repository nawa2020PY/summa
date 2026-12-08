(() => {
    const settings = document.currentScript.dataset;
    const form = document.getElementById('document');
    if (!form) return;

    function refresh() {
        const cash = form.elements.condicion?.value === 'Contado';
        for (const row of form.querySelectorAll('.payment-line')) {
            const type = row.querySelector('[name="tipo_pago"]');
            const ref = row.querySelector('[name="referencia"]');
            if (!type || !ref) continue;
            const enabled = cash && type.selectedOptions[0]?.dataset.medium === settings.medium;
            let controls = row.querySelector('[data-sale-cheque]');
            if (!enabled) {
                if (controls && ref.value.startsWith('CHQ:')) ref.value = '';
                controls?.remove();
                row.querySelector('[data-cheque-new]')?.remove();
                row.querySelector('[data-cheque-reference]')?.remove();
                row.classList.remove('cheque-payment-line');
                ref.closest('label').hidden = false;
                continue;
            }
            if (controls) continue;
            ref.closest('label').hidden = true;
            row.classList.add('cheque-payment-line');
            controls = document.createElement('div');
            controls.dataset.saleCheque = '';
            const select = document.createElement('select');
            select.setAttribute('aria-label', 'Cheque de cliente');
            select.append(new Option('Seleccionar cheque', ''));
            const create = document.createElement('a');
            create.href = settings.newUrl;
            create.className = 'button secondary';
            create.dataset.chequeNew = '';
            create.textContent = '+ Cheque';
            const reference = document.createElement('input');
            reference.dataset.chequeReference = '';
            reference.setAttribute('aria-label', 'Referencia');
            reference.readOnly = true;
            const status = document.createElement('small');
            status.setAttribute('role', 'status');
            async function load() {
                const url = new URL(settings.chequesUrl, location.href);
                url.searchParams.set('cliente', form.elements.cliente.value);
                url.searchParams.set('moneda', form.elements.moneda.value);
                if (settings.invoice) url.searchParams.set('factura', settings.invoice);
                try {
                    const result = await fetch(url, {cache:'no-store'});
                    if (!result.ok) throw new Error();
                    const {cheques} = await result.json();
                    select.replaceChildren(new Option('Seleccionar cheque', ''));
                    for (const cheque of cheques) {
                        const option = new Option(cheque.numero_cheque + ' · ' + cheque.monto, 'CHQ:' + cheque.id);
                        option.dataset.amount = cheque.monto;
                        option.dataset.number = cheque.numero_cheque;
                        select.append(option);
                    }
                    select.value = ref.value;
                    if (select.value) reference.value = 'Cheque Nro. ' + select.selectedOptions[0].dataset.number;
                    status.textContent = cheques.length ? '' : 'Sin cheques disponibles para el cliente y la moneda.';
                } catch {
                    status.textContent = 'No se pudieron consultar los cheques.';
                }
            }
            select.addEventListener('change', () => {
                ref.value = select.value;
                reference.value = select.value ? 'Cheque Nro. ' + select.selectedOptions[0].dataset.number : '';
                if (!select.value) return;
                const amount = row.querySelector('[name="importe"]');
                amount.value = select.selectedOptions[0].dataset.amount;
                amount.dispatchEvent(new Event('input', {bubbles:true}));
            });
            controls.append(select, status);
            row.insertBefore(controls, row.children[1]);
            controls.after(create, reference);
            controls.addEventListener('pointerenter', load);
            create.addEventListener('click', () => {
                const refreshAfterCreate = () => void load();
                row.addEventListener('pointerenter', refreshAfterCreate, {once:true});
            });
            void load();
        }
        const panel = form.querySelector('#payment-panel');
        if (panel) {
            const show = Boolean(panel.querySelector('.cheque-payment-line'));
            panel.classList.toggle('has-cheque-payments', show);
            panel.querySelector('[data-payment-heading]').hidden = show;
            panel.querySelector('.cheque-payment-heading').hidden = !show;
        }
    }
    form.addEventListener('change', refresh);
    form.addEventListener('click', () => queueMicrotask(refresh));
    refresh();
})();
