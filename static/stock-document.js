(() => {
    const form = document.getElementById('stock-editor');
    const lines = document.getElementById('stock-lines');
    const template = document.getElementById('stock-line-template');
    const articlesTab = form.querySelector('[data-tab="datos"]');
    form.addEventListener('invalid', event => {
        if (articlesTab && lines.contains(event.target) && event.target.closest('[hidden]')) {
            articlesTab.click();
        }
    }, true);

    for (const depot of form.querySelectorAll('select[data-branch]')) {
        const branch = form.elements[depot.dataset.branch];
        const filter = () => {
            for (const option of depot.options) {
                option.hidden = option.disabled = Boolean(option.value && option.dataset.branchId !== branch.value);
            }
            if (depot.selectedOptions[0]?.disabled) depot.value = '';
        };
        branch.addEventListener('change', filter);
        filter();
    }

    document.getElementById('add-stock-line')?.addEventListener('click', () => {
        if (lines.rows.length >= 200) return;
        lines.append(template.content.cloneNode(true));
        lines.lastElementChild.querySelector('[data-article-code]').focus();
    });
    lines.addEventListener('input', event => {
        if (!event.target.matches('[name="articulo"]') || !event.detail) return;
        const cost = event.target.closest('tr').querySelector('[name="costo_sin_iva_pyg"]');
        if (cost) {
            const places = Number(cost.dataset.costPlaces);
            const factor = 10 ** places;
            const suggested = event.detail.costo_actual;
            cost.value = suggested == null ? '' : (Math.round((Number(suggested) + Number.EPSILON) * factor) / factor).toFixed(places);
            numericPrecision.refresh(cost.closest('td'));
        }
    });
    lines.addEventListener('click', event => {
        const button = event.target.closest('[data-remove-line]');
        if (button) button.closest('tr').remove();
    });
})();
