(() => {
    const focusable = 'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable="true"]';

    function tabStops() {
        const controls = [...document.querySelectorAll(focusable)].filter(control =>
            control.tabIndex >= 0 && !control.matches(':disabled, input[type="hidden"]') &&
            !control.closest('[inert]') && control.getClientRects().length &&
            getComputedStyle(control).visibility === 'visible'
        );
        return controls.filter(control => {
            if (!control.matches('input[type="radio"][name]')) return true;
            const group = controls.filter(radio =>
                radio.matches('input[type="radio"]') && radio.name === control.name &&
                radio.form === control.form && radio.getRootNode() === control.getRootNode()
            );
            return (group.find(radio => radio.checked) || group[0]) === control;
        }).sort((left, right) =>
            (left.tabIndex || Infinity) - (right.tabIndex || Infinity) || 0
        );
    }

    window.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.key !== 'Enter' ||
            event.altKey || event.ctrlKey || event.metaKey) return;

        const control = event.target;
        const form = control.form || control.closest('form');
        if (form?.method !== 'post' || form.matches('.login-card, [data-viewing]')) return;
        // Enter en un submit debe confirmar (p. ej. Confirmar venta en POS), no saltar al siguiente control.
        if (control.matches('button[type="submit"], input[type="submit"]')) return;

        event.preventDefault();
        if (event.repeat) return;
        const stops = tabStops();
        const current = stops.indexOf(control);
        const next = current < 0
            ? stops.find(target => control.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING)
            : stops[current + (event.shiftKey ? -1 : 1)];
        next?.focus();
    });
})();
