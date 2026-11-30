(() => {
    const body = document.querySelector('[data-assigned-profiles]');
    const picker = document.querySelector('[data-profile-picker]');
    const template = document.getElementById('profile-assignment-row');

    function refresh() {
        const assigned = new Set([...body.rows].map((row, index) => {
            row.querySelector('[data-priority]').textContent = index + 1;
            return row.querySelector('[name="perfiles"]').value;
        }));
        if (picker) {
            for (const option of picker.options) option.disabled = assigned.has(option.value);
            if (assigned.has(picker.value)) picker.value = '';
        }
    }

    document.querySelector('[data-add-profile]')?.addEventListener('click', () => {
        const option = picker.selectedOptions[0];
        if (!option?.value || option.disabled) return;
        const row = template.content.firstElementChild.cloneNode(true);
        row.querySelector('span').textContent = option.textContent;
        row.querySelector('input').value = option.value;
        body.append(row);
        refresh();
    });
    body.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        const row = button.closest('tr');
        if (button.hasAttribute('data-remove')) row.remove();
        if (button.dataset.move === 'up' && row.previousElementSibling) body.insertBefore(row, row.previousElementSibling);
        if (button.dataset.move === 'down' && row.nextElementSibling) body.insertBefore(row.nextElementSibling, row);
        refresh();
    });
    refresh();
})();
