(() => {
    const form = document.getElementById('order-form');
    const lines = document.getElementById('order-lines');
    const template = document.getElementById('order-line-template');

    function refresh() {
        const condition = form.elements.condicion.value;
        const term = form.elements.termino_pago;
        term.disabled = condition === 'Contado';
        term.required = !term.disabled;
        document.getElementById('order-term').hidden = term.disabled;
        for (const option of term.options) {
            option.disabled = option.hidden = Boolean(option.value && option.dataset.condition !== condition);
        }
        if (term.selectedOptions[0]?.disabled) term.value = '';
        const currency = form.elements.moneda.selectedOptions[0];
        const places = Number(currency.dataset.precision);
        const scale = 10 ** places;
        let total = 0;
        for (const row of lines.rows) {
            const cost = row.querySelector('[name="costo"]');
            const quantity = row.querySelector('[name="cantidad"]');
            const value = Math.round((Number(cost.value) * Number(quantity.value) + Number.EPSILON) * scale);
            row.querySelector('[data-line-total]').textContent = numericPrecision.format(value / scale, places);
            total += value;
        }
        document.getElementById('order-total').value = currency.dataset.code + ' ' + numericPrecision.format(total / scale, places);
        numericPrecision.refresh(form);
    }

    form.addEventListener('invalid', event => {
        if (lines.contains(event.target) && lines.closest('[data-panel]').hidden) {
            form.querySelector('[data-tab="datos"]').click();
        }
    }, true);
    form.addEventListener('input', event => {
        if (event.target.matches('[name="articulo"]') && event.detail) {
            const currency = form.elements.moneda.selectedOptions[0];
            const cost = event.target.closest('tr').querySelector('[name="costo"]');
            const lastPrice = event.detail.precio_ultima_compra;
            cost.value = currency.dataset.code === 'PYG' && lastPrice != null
                ? Number(lastPrice).toFixed(Number(currency.dataset.precision))
                : '';
        }
        refresh();
    });
    form.addEventListener('click', event => {
        if (event.target.id === 'add-order-line' && lines.rows.length < 200) {
            lines.append(template.content.cloneNode(true));
            lines.lastElementChild.querySelector('[data-article-code]').focus();
            refresh();
        }
        if (event.target.matches('[data-remove-order-line]')) {
            event.target.closest('tr').remove();
            refresh();
        }
    });
    refresh();
})();
