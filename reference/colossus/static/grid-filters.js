function bindGridFilters() {
    document.querySelectorAll('.grid-filter-toggle').forEach(button => {
        const panel = document.getElementById(button.getAttribute('popovertarget'));
        panel.addEventListener('toggle', event => {
            if (event.newState !== 'open') return;
            const anchor = button.getBoundingClientRect();
            const x = Math.max(6, Math.min(anchor.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 6));
            const y = anchor.bottom + panel.offsetHeight + 6 < window.innerHeight
                ? anchor.bottom + 3 : Math.max(6, anchor.top - panel.offsetHeight - 3);
            panel.style.left = x + 'px';
            panel.style.top = y + 'px';
            panel.querySelector('.grid-filter-rule input, .grid-filter-rule select')?.focus();
        });
        panel.querySelector('[data-add-grid-rule]')?.addEventListener('click', event => {
            const rule = panel.querySelector('.grid-filter-rule[hidden]');
            rule.hidden = false;
            event.currentTarget.hidden = true;
            rule.querySelector('select').focus();
        });
    });
}
bindGridFilters();
document.addEventListener("records-list-refreshed", bindGridFilters);
