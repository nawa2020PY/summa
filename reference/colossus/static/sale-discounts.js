function bindSaleDiscounts(form, dateField, update) {
    let requestVersion = 0;
    let loading = false;
    let failed = false;
    const message = document.createElement('p');
    message.setAttribute('role', 'status');
    message.hidden = true;
    form.querySelector('.purchase-header')?.append(message);
    async function load() {
        const version = ++requestVersion;
        const ids = new Set([...form.querySelectorAll('[name="articulo"]')].map(field => field.value).filter(Boolean));
        failed = false;
        if (!ids.size || !dateField.value) {
            loading = false;
            message.hidden = true;
            update({});
            return;
        }
        const url = new URL(form.dataset.discountUrl, location.href);
        url.searchParams.set('fecha', dateField.value);
        if (form.dataset.sellingOrder) url.searchParams.set('orden', form.dataset.sellingOrder);
        for (const id of ids) url.searchParams.append('articulo', id);
        loading = true;
        message.hidden = false;
        message.textContent = 'Consultando descuentos…';
        try {
            const response = await fetch(url, {cache: 'no-store'});
            if (!response.ok || response.redirected) throw new Error();
            const data = await response.json();
            if (version !== requestVersion) return;
            update(data.porcentajes);
            message.hidden = true;
        } catch {
            if (version !== requestVersion) return;
            failed = true;
            message.textContent = 'No se pudieron consultar los descuentos. Volvé a seleccionar el artículo o la fecha.';
        } finally {
            if (version === requestVersion) loading = false;
        }
    }
    dateField.addEventListener('change', load);
    form.addEventListener('input', event => {
        if (event.target.name === 'articulo') void load();
    });
    form.addEventListener('submit', event => {
        if (loading || failed) {
            event.preventDefault();
            if (failed) void load();
        }
    }, true);
    return load;
}
