(() => {
    const form = document.getElementById('finance-form');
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
    form.addEventListener('change', updateChoices);
    form.addEventListener('click', event => {
        const add = event.target.closest('[data-add-finance]');
        if (add) {
            const key = add.dataset.addFinance;
            const lines = form.querySelector(`[data-finance-lines="${key}"]`);
            lines.append(form.querySelector(`[data-finance-template="${key}"]`).content.cloneNode(true));
            updateChoices();
            lines.lastElementChild.querySelector('select').focus();
        }
        event.target.closest('[data-remove-finance]')?.closest('tr').remove();
    });
    updateChoices();
})();
