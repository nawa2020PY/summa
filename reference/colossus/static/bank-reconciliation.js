(() => {
    const form = document.getElementById('reconciliation-form');
    if (!form) return;
    const account = form.querySelector('[data-reconciliation-account]');
    const period = form.elements.periodo;
    const currency = form.querySelector('[data-reconciliation-currency]');
    const code = form.querySelector('[data-reconciliation-code]');
    const cutoff = form.querySelector('[data-reconciliation-cutoff]');
    const status = form.querySelector('[data-reconciliation-status]');
    const body = form.querySelector('[data-reconciliation-lines]');
    const balance = form.querySelector('[data-reconciliation-balance]');
    const extract = form.querySelector('[data-extract]');
    const previous = form.querySelector('[data-previous]');
    let request;

    const places = () => Number(account.selectedOptions[0]?.dataset.precision || 0);
    const units = value => Math.round((Number(value) || 0) * 10 ** places());
    const format = (value, decimals) => new Intl.NumberFormat('es-PY', {
        minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always'
    }).format(value).replace(/(?<=\d)[\s\u00a0\u202f](?=\d)/g, '.');
    const show = (field, amount) => { field.value = format(amount / 10 ** places(), places()); };
    const dateText = iso => iso.split('-').reverse().join('/');

    function message(text) {
        status.hidden = !text;
        status.textContent = text || '';
    }

    function recalc() {
        let selected = 0;
        for (const box of body.querySelectorAll('[name="partida"]:checked')) selected += units(box.dataset.amount);
        const before = units(previous.dataset.value);
        show(form.querySelector('[data-selected]'), selected);
        show(form.querySelector('[data-reconciled]'), before + selected);
        const difference = form.querySelector('[data-difference]');
        if (extract.value === '') difference.value = '';
        else show(difference, units(extract.value) - before - selected);
    }

    function cell(text, className) {
        const td = document.createElement('td');
        td.textContent = text;
        if (className) td.className = className;
        return td;
    }

    function render(lines) {
        body.replaceChildren();
        for (const line of lines) {
            const key = `${line.asiento}-${line.linea}`;
            const row = document.createElement('tr');
            row.dataset.reconciliationRow = '';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.name = 'partida';
            box.value = key;
            box.checked = line.seleccionada;
            box.dataset.amount = line.importe;
            box.setAttribute('aria-label', 'Conciliar partida');
            const first = document.createElement('td');
            first.append(box);
            const cleared = document.createElement('input');
            cleared.type = 'date';
            cleared.name = `fecha_extracto_${line.asiento}_${line.linea}`;
            cleared.value = line.fecha_extracto;
            cleared.setAttribute('aria-label', 'Fecha en el extracto');
            const last = document.createElement('td');
            last.append(cleared);
            row.append(first, cell(dateText(line.fecha)), cell(line.numero), cell(line.origen),
                cell(line.concepto || '—'), cell(format(Number(line.importe), places()), 'number'), last);
            body.append(row);
        }
    }

    function reset(text) {
        body.replaceChildren();
        previous.dataset.value = '0';
        recalc();
        message(text);
    }

    async function loadLines() {
        request?.abort();
        currency.value = account.selectedOptions[0]?.dataset.code || '';
        balance.dataset.precision = String(places());
        if (!account.value || !period.value) return reset('Seleccioná la cuenta bancaria y el mes para ver las partidas pendientes.');
        const controller = new AbortController();
        request = controller;
        message('Consultando partidas…');
        try {
            const url = new URL(form.dataset.linesUrl, window.location.href);
            const query = {cuenta: account.value, periodo: period.value};
            if (form.dataset.item) query.conciliacion = form.dataset.item;
            url.search = new URLSearchParams(query);
            const response = await fetch(url, {signal: controller.signal, cache: 'no-store'});
            const data = await response.json().catch(() => ({}));
            if (request !== controller) return;
            if (!response.ok) return reset(data.error || 'No se pudieron consultar las partidas.');
            code.value = data.codigo;
            cutoff.value = dateText(data.corte);
            previous.dataset.value = data.anterior;
            show(previous, units(data.anterior));
            render(data.partidas);
            recalc();
            message(data.partidas.length ? '' : 'No hay partidas pendientes de conciliar hasta la fecha de corte.');
        } catch {
            if (!controller.signal.aborted) reset('No se pudieron consultar las partidas.');
        }
    }

    form.addEventListener('change', event => {
        if (event.target === account || event.target === period) return void loadLines();
        if (event.target.matches('[name="partida"]')) recalc();
    });
    form.addEventListener('input', event => {
        if (event.target === extract) recalc();
    });
    form.addEventListener('click', event => {
        const all = event.target.closest('[data-select-all]');
        const none = event.target.closest('[data-select-none]');
        if (!all && !none) return;
        for (const box of body.querySelectorAll('[name="partida"]')) box.checked = Boolean(all);
        recalc();
    });

    const dialog = document.querySelector('[data-reconciliation-validation-dialog]');
    let saving = false;

    function showError(text) {
        dialog.querySelector('p').textContent = text;
        if (!dialog.open) dialog.showModal();
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        const data = new FormData(form);
        data.set('accion', 'guardar');
        saving = true;
        form.inert = true;
        try {
            const response = await fetch(form.action || window.location.href, {method: 'POST', headers: {Accept: 'application/json'}, body: data});
            if (response.headers.get('Content-Type')?.includes('application/json')) {
                const result = await response.json();
                if (response.ok && result.url) {
                    window.location.assign(result.url);
                    return;
                }
                if (result.error) {
                    showError(result.error);
                    return;
                }
            }
            showError('No se pudo confirmar el guardado. Verificá la sesión antes de volver a intentar.');
        } catch {
            showError('No se pudo confirmar el guardado. Verificá la conexión antes de volver a intentar.');
        } finally {
            saving = false;
            form.inert = false;
        }
    });

    recalc();
})();
