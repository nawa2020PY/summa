(() => {
    const form = document.getElementById('document');
    const dialog = document.getElementById('credit-invoice-dialog');
    const picker = document.getElementById('sale-credit-origin');
    const openButton = document.getElementById('find-credit-invoice');
    const searchForm = document.getElementById('credit-invoice-search');
    const query = document.getElementById('credit-invoice-query');
    const status = document.getElementById('credit-invoice-status');
    const results = document.getElementById('credit-invoice-results');
    const type = form.elements.tipo_venta;
    let requestSequence = 0;

    async function search() {
        const sequence = ++requestSequence;
        const client = dialog.dataset.client || form.elements.cliente?.value;
        results.replaceChildren();
        status.textContent = 'Buscando facturas…';
        try {
            const url = new URL(dialog.dataset.source, location.origin);
            if (client) url.searchParams.set('cliente', client);
            url.searchParams.set('q', query.value.trim());
            const response = await fetch(url, {cache: 'no-store'});
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (sequence !== requestSequence) return;
            for (const invoice of data.facturas) {
                const row = results.insertRow();
                row.insertCell().textContent = invoice.id;
                row.insertCell().textContent = invoice.numero;
                const choose = document.createElement('button');
                choose.type = 'button';
                choose.className = 'secondary';
                choose.textContent = 'Seleccionar';
                choose.addEventListener('click', () => location.assign(invoice.url));
                row.insertCell().append(choose);
            }
            status.textContent = data.facturas.length ? '' : 'No se encontraron facturas disponibles para acreditar.';
        } catch {
            if (sequence === requestSequence) status.textContent = 'No se pudieron cargar las facturas.';
        }
    }

    openButton.addEventListener('click', () => {
        dialog.showModal();
        void search();
    });
    dialog.querySelector('[data-credit-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { ++requestSequence; });
    searchForm.addEventListener('submit', event => {
        event.preventDefault();
        void search();
    });
    if (type) {
        const showPicker = () => { picker.hidden = type.value !== 'Nota de crédito'; };
        type.addEventListener('change', () => {
            showPicker();
            if (!picker.hidden) form.querySelector('[data-purchase-tab="legal"]').click();
        });
        form.addEventListener('submit', event => {
            if (type.value !== 'Nota de crédito') return;
            event.preventDefault();
            form.querySelector('[data-purchase-tab="legal"]').click();
            const validation = document.querySelector('[data-sale-validation-dialog]');
            validation.querySelector('p').textContent = 'Seleccioná la factura de venta relacionada.';
            validation.addEventListener('close', () => openButton.focus(), {once: true});
            validation.showModal();
        });
        showPicker();
    }
})();
