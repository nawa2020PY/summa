(() => {
    const form = document.getElementById('profile-form');
    const mode = form.elements.namedItem('modo');
    const rows = form.querySelectorAll('[data-policy-module]');
    function refresh() {
        for (const row of rows) {
            const module = form.elements.namedItem('modulo.' + row.dataset.policyModule);
            row.hidden = mode.value !== 'total' && !module.checked;
        }
    }
    form.addEventListener('change', refresh);
    refresh();
})();
