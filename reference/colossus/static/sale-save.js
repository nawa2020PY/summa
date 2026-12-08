(() => {
    const form = document.getElementById('document');
    const dialog = document.querySelector('[data-sale-validation-dialog]');
    let saving = false;

    function showError(message, panel) {
        if (panel === 'payments') form.querySelector('[data-purchase-tab="payments"], [data-tab="payments"]')?.click();
        dialog.querySelector('p').textContent = message;
        if (!dialog.open) dialog.showModal();
    }

    form.addEventListener('submit', async event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (saving) return;

        const submitter = event.submitter;
        const data = new FormData(form, submitter || undefined);
        saving = true;
        if (submitter) submitter.disabled = true;
        try {
            const response = await fetch(form.action, {
                method: 'POST',
                headers: {Accept: 'application/json'},
                body: data,
            });
            if (response.redirected || !response.headers.get('Content-Type')?.includes('application/json')) {
                showError('No se pudo confirmar el guardado. Verificá que tu sesión siga activa e intentá nuevamente.');
                return;
            }
            const result = await response.json();
            if (!response.ok) {
                showError(result.error || 'Revisá los datos del documento.', result.panel);
                return;
            }
            if (result.url) {
                window.location.assign(result.url);
                return;
            }
            showError('No se pudo confirmar el guardado. Intentá nuevamente.');
        } catch {
            showError('No se pudo confirmar el guardado. Verificá la conexión e intentá nuevamente.');
        } finally {
            saving = false;
            if (submitter) submitter.disabled = false;
        }
    });
})();
