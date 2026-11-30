(() => {
    const form = document.getElementById('discount-editor');
    const filters = document.getElementById('discount-filters');
    const detail = document.getElementById('discount-detail');
    const lines = document.getElementById('discount-lines');
    function setType() {
        const list = form.elements.tipo.value === 'Lista';
        filters.hidden = list;
        detail.hidden = !list;
        for (const select of filters.querySelectorAll('select')) select.disabled = list;
        for (const input of lines.querySelectorAll('input')) input.disabled = !list;
    }
    form.elements.tipo.addEventListener('change', setType);
    document.getElementById('add-discount').addEventListener('click', () => {
        if (lines.rows.length >= 200) return;
        lines.append(document.getElementById('discount-line-template').content.cloneNode(true));
        lines.lastElementChild.querySelector('[data-article-code]').focus();
    });
    lines.addEventListener('input', event => {
        if (event.target.name !== 'articulo') return;
        const amount = event.target.closest('tr').querySelector('[name="descuento_linea"]');
        if (event.target.value && amount.value === '') amount.value = form.elements.porcentaje.value;
    });
    lines.addEventListener('click', event => {
        event.target.closest('[data-remove-discount]')?.closest('tr').remove();
    });
    setType();
})();
