const numericPrecision = (() => {
    const selector = 'input[type="number"]:is([name="cantidad"], [name="precio"], [name="costo"], [name="importe"], [name="importe_pago"], [name="cuota_importe"], [name="fondo"], [name^="declarado_"], [name^="fisico_"], [name^="cantidad_"], #pos-payment-amount)';
    const mirrors = new WeakMap();
    const formatters = new Map();

    function format(value, decimals) {
        if (!formatters.has(decimals)) {
            formatters.set(decimals, new Intl.NumberFormat('es-PY', {
                minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always',
            }));
        }
        return formatters.get(decimals).format(value);
    }

    function places(input) {
        return Math.max(0, Math.min(3, Math.round(-Math.log10(Number(input.step || 1))) || 0));
    }

    function update(input) {
        const source = input.dataset.precisionSource;
        const precision = source && input.form?.elements[source]?.selectedOptions[0]?.dataset.precision;
        if (precision) {
            input.step = String(10 ** -Number(precision));
            if (input.min && Number(input.min) > 0) input.min = input.step;
        }
        if (!mirrors.has(input)) {
            const wrap = document.createElement('span');
            wrap.className = 'numeric-display';
            const mirror = document.createElement('span');
            mirror.setAttribute('aria-hidden', 'true');
            input.before(wrap);
            wrap.append(input, mirror);
            mirrors.set(input, mirror);
        }
        const mirror = mirrors.get(input);
        mirror.textContent = input.value !== '' && input.validity.valid ? format(Number(input.value), places(input)) : '';
    }

    function refresh(root = document) {
        for (const input of root.querySelectorAll(selector)) update(input);
    }

    document.addEventListener('input', event => {
        if (event.target.matches(selector)) update(event.target);
        else if (event.target.matches('select')) refresh(event.target.form || document);
    });
    document.addEventListener('focusout', event => {
        if (event.target.matches(selector)) update(event.target);
    });
    new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (!(node instanceof HTMLElement) || !node.isConnected) continue;
                if (node.matches(selector) && !mirrors.has(node)) update(node);
                else if (!node.matches('.numeric-display')) refresh(node);
            }
        }
    }).observe(document.body, {childList:true, subtree:true});
    refresh();
    return {format, places, refresh};
})();
