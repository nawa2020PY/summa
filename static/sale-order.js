(() => {
    const form = document.getElementById('order-form');
    const lines = document.getElementById('order-lines');
    const template = document.getElementById('order-line-template');

    const catalog = new Map();
    let discounts = {};
    function remember(prices) {
        for (const price of prices) catalog.set(price.lista + ':' + price.articulo, price.precio);
    }
    remember(JSON.parse(document.getElementById('order-prices').textContent));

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
        const list = form.elements.lista.selectedOptions[0];
        if (!list) return;
        const currency = list;
        document.getElementById('order-currency').value = currency.dataset.code;
        const places = Number(currency.dataset.precision);
        const scale = 10 ** places;
        let total = 0;
        for (const row of lines.rows) {
            const cost = row.querySelector('[name="costo"]');
            const article = row.querySelector('[name="articulo"]').value;
            const price = catalog.get(list.value + ':' + article);
            cost.step = String(10 ** -places);
            cost.value = price ?? '';
            row.querySelector('[data-article-code]').setCustomValidity(article && price == null
                ? 'El artículo no tiene precio activo en la lista de la orden.' : '');
            const quantity = row.querySelector('[name="cantidad"]');
            const value = Math.round((Number(cost.value) * Number(quantity.value) + Number.EPSILON) * scale);
            const percent = Number(discounts[article] || 0);
            const reduction = Math.round(value * percent / 100 + Number.EPSILON);
            row.querySelector('[data-line-discount]').textContent = percent ? numericPrecision.format(percent, 2) + ' %' : '—';
            row.querySelector('[data-line-total]').textContent = numericPrecision.format((value - reduction) / scale, places);
            total += value - reduction;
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
            remember(event.detail.precios || []);
            const quantity = event.target.closest('tr').querySelector('[name="cantidad"]');
            if (event.target.value && !quantity.value) quantity.value = '1';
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
    void bindSaleDiscounts(form, form.elements.fecha, values => { discounts = values; refresh(); })();
})();
