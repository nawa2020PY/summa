(() => {
    const root = document.querySelector('.exchange-fields');
    if (!root) return;
    const quoteUrl = document.currentScript.dataset.quoteUrl;
    const local = Number(document.currentScript.dataset.localPlaces);
    const rateFormat = new Intl.NumberFormat('es-PY', {
        minimumFractionDigits: local, maximumFractionDigits: local, useGrouping: true
    });
    const fields = {
        importe_entregado: 'entrega', importe_recibido: 'recibe',
        comision: 'entrega', valor_local: null
    };
    const normalized = field => field.value === field.dataset.display ? field.dataset.raw :
        field.value.trim().replaceAll('.', '').replace(',', '.');
    function render(field, raw, places) {
        if (!raw || !/^\d+(\.\d+)?$/.test(raw)) return;
        field.dataset.raw = raw;
        const [integer, fraction = ''] = raw.split('.');
        const decimals = Math.max(places, fraction.replace(/0+$/, '').length);
        field.value = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.') +
            (decimals ? ',' + fraction.padEnd(decimals, '0').slice(0, decimals) : '');
        field.dataset.display = field.value;
    }
    for (const [name, source] of Object.entries(fields)) {
        const field = root.querySelector(`[name="${name}"]`);
        const select = source && root.querySelector(`[name="${source}"]`);
        const places = () => Number(select?.selectedOptions[0]?.dataset.decimals ?? local);
        render(field, field.value, places());
        field.addEventListener('blur', () => render(field, normalized(field), places()));
        select?.addEventListener('change', () => render(field, normalized(field), places()));
    }
    if (root.matches('form')) {
        const get = name => root.elements.namedItem(name);
        for (const side of ['entrega','recibe']) {
            const currency = get('moneda_' + side);
            const payment = get(side);
            const filter = () => {
                for (const option of payment.options) {
                    option.hidden = option.disabled = !!option.value && option.dataset.currency !== currency.value;
                }
                if (payment.selectedOptions[0]?.disabled) payment.value = '';
            };
            currency.addEventListener('change', filter);
            filter();
        }
        let request;
        async function quote() {
            request?.abort();
            request = new AbortController();
            const {signal} = request;
            const status = document.querySelector('[data-exchange-status]');
            const values = {entrega:get('moneda_entrega').value,recibe:get('moneda_recibe').value,
                fecha:get('fecha').value,entregado:normalized(get('importe_entregado')),
                recibido:normalized(get('importe_recibido'))};
            if (Object.values(values).some(value => !value)) return;
            const url = new URL(quoteUrl,location.href);
            url.search = new URLSearchParams(values);
            try {
                const response = await fetch(url,{signal});
                const result = await response.json();
                if (signal.aborted) return;
                if (!response.ok) throw new Error(result.error);
                for (const key of ['local','secundaria','pactada']) {
                    root.querySelector('[data-quote="' + key + '"]').value = rateFormat.format(result[key]);
                }
                render(get('valor_local'),result.valor,local);
                status.textContent = '';
            } catch (error) {
                if (!signal.aborted) status.textContent = error.message;
            }
        }
        root.addEventListener('change', () => void quote());
        void quote();
    }
    root.addEventListener('formdata', event => {
        for (const name of Object.keys(fields)) {
            event.formData.set(name, normalized(root.querySelector(`[name="${name}"]`)));
        }
    });
})();
