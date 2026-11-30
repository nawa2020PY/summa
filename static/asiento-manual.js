(() => {
    const journal = document.querySelector('[data-journal]');
    if (!journal) return;
    const editor = journal.querySelector('[data-journal-editor]');
    if (!editor) return;
    const body = editor.querySelector('tbody');
    const template = editor.querySelector('[data-journal-row]');
    const otherBody = journal.querySelector('[data-journal-other]');
    const otherTemplate = journal.querySelector('[data-journal-other-row]');
    const rate = journal.querySelector('[data-journal-rate]');
    const origin = journal.querySelector('[name="base_origen"]');
    const date = journal.querySelector('[name="fecha"]');
    const status = journal.querySelector('[data-quote-status]');
    const save = document.querySelector('[form="journal-form"][value="guardar"]');
    const places = [0, Number(journal.dataset.principalPlaces), Number(journal.dataset.secondaryPlaces)];
    const defaults = JSON.parse(journal.dataset.benefitDefaults);
    const sides = ['debe', 'haber'];
    let editingBase = Number(origin.value);
    let requestId = 0;

    function scaled(value, precision) {
        const match = /^(\d*)(?:\.(\d*))?$/.exec(value);
        if (!match || !(match[1] || match[2])) return null;
        const fraction = (match[2] || '').replace(/0+$/, '');
        if (fraction.length > precision) return null;
        return BigInt(match[1] + fraction.padEnd(precision, '0'));
    }
    function asDecimal(units, precision) {
        const sign = units < 0n ? '-' : '';
        const digits = (units < 0n ? -units : units).toString().padStart(precision + 1, '0');
        return sign + (precision ? digits.slice(0, -precision) + '.' + digits.slice(-precision) : digits);
    }
    function localized(units, precision) {
        const [whole, fraction] = asDecimal(units, precision).split('.');
        const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        return fraction === undefined ? grouped : grouped + ',' + fraction;
    }
    function readAmount(value, precision) {
        value = value.trim();
        if (!value) return 0n;
        if (!/^(?:(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d*)?|,\d+)$/.test(value)) return null;
        return scaled(value.replaceAll('.', '').replace(',', '.'), precision);
    }
    function convert(value, base, quote) {
        const input = readAmount(value, places[base]);
        if (input === null || (!quote && input !== 0n)) return null;
        if (input === 0n) return 0n;
        const primaryScale = 10n ** BigInt(places[1]);
        const secondaryScale = 10n ** BigInt(places[2]);
        const rateScale = 100000000n;
        const numerator = base === 1 ? input * secondaryScale * rateScale : input * primaryScale * quote;
        const denominator = base === 1 ? primaryScale * quote : secondaryScale * rateScale;
        return (numerator * 2n + denominator) / (2n * denominator);
    }
    function refresh() {
        const quote = scaled(rate.dataset.rawRate, 8);
        const otherBase = 3 - editingBase;
        journal.querySelector('[data-origin-rate]').value = editingBase === 1 ? formatRate('1') : rate.value;
        const totals = {1: {debe: 0n, haber: 0n}, 2: {debe: 0n, haber: 0n}};
        const preview = document.createDocumentFragment();
        for (const row of body.rows) {
            const index = row.sectionRowIndex;
            const otherRow = otherBody.rows[index];
            const account = row.querySelector('[name="cuenta"]');
            row.querySelector('[data-journal-line]').textContent = index + 1;
            otherRow.querySelector('[data-journal-line]').textContent = index + 1;
            otherRow.querySelector('[data-journal-account]').textContent =
                account.value ? account.selectedOptions[0].textContent : '—';
            const debit = row.querySelector('[name="debe"]');
            const credit = row.querySelector('[name="haber"]');
            const debitPositive = readAmount(debit.value, places[editingBase]) > 0n;
            const creditPositive = readAmount(credit.value, places[editingBase]) > 0n;
            debit.readOnly = creditPositive && !debitPositive;
            credit.readOnly = debitPositive && !creditPositive;
            credit.setCustomValidity(debitPositive && creditPositive
                ? 'Ingresá un importe solo en Debe o en Haber.' : '');
            const controls = [...row.querySelectorAll('input,select')];
            const values = controls.map(control => {
                if (!sides.includes(control.name)) {
                    if (!control.value) return '—';
                    return control.matches('select') ? control.selectedOptions[0]?.textContent : control.value;
                }
                const converted = convert(control.value, editingBase, quote);
                totals[editingBase][control.name] += readAmount(control.value, places[editingBase]) ?? 0n;
                totals[otherBase][control.name] += converted ?? 0n;
                return converted === null ? '—' : localized(converted, places[otherBase]);
            });
            if (controls.some(control => control.value)) {
                const line = document.createElement('tr');
                line.insertCell().textContent = index + 1;
                for (const value of values) line.insertCell().textContent = value;
                preview.append(line);
            }
        }
        journal.querySelector('[data-journal-preview="' + otherBase + '"] tbody').replaceChildren(preview);
        for (const field of journal.querySelectorAll('[data-journal-total]')) {
            const base = Number(field.closest('[data-journal-totals]').dataset.journalTotals);
            const side = field.dataset.journalTotal;
            const units = side === 'diferencia' ? totals[base].debe - totals[base].haber : totals[base][side];
            field.value = !quote && base === otherBase ? '' : localized(units, places[base]);
        }
    }

    function formatRate(value) {
        if (!value) return '';
        const units = scaled(value, 8);
        const amount = (units + 500000n) / 1000000n;
        const [whole, fraction] = asDecimal(amount, 2).split('.');
        return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + fraction;
    }

    function showQuote(value, message) {
        rate.dataset.rawRate = value || '';
        rate.value = formatRate(value);
        status.textContent = message || '';
        status.hidden = !message;
        save.disabled = !value;
        refresh();
    }

    date.addEventListener('change', async () => {
        const current = ++requestId;
        if (!date.value) {
            showQuote(null, 'Ingresá la fecha contable.');
            return;
        }
        showQuote(null, 'Buscando la cotización...');
        const url = new URL(journal.dataset.quoteUrl, location.href);
        url.searchParams.set('fecha', date.value);
        try {
            const response = await fetch(url, {cache: 'no-store'});
            if (!response.ok) throw new Error('Cotización no disponible');
            const {tasa} = await response.json();
            if (current === requestId) showQuote(tasa, tasa ? '' : 'Falta una tasa de venta activa para la fecha contable.');
        } catch {
            if (current === requestId) showQuote(null, 'No se pudo consultar la cotización. Volvé a seleccionar la fecha.');
        }
    });

    origin.addEventListener('change', () => {
        const next = Number(origin.value);
        const quote = scaled(rate.dataset.rawRate, 8);
        const inputs = [...body.querySelectorAll('input[name="debe"],input[name="haber"]')];
        const converted = inputs.map(input => convert(input.value, editingBase, quote));
        if (converted.includes(null)) {
            origin.value = String(editingBase);
            status.textContent = 'Para cambiar la moneda, ingresá importes válidos y verificá la cotización.';
            status.hidden = false;
            return;
        }
        inputs.forEach((input, index) => { input.value = localized(converted[index], places[next]);
            input.inputMode = places[next] ? 'decimal' : 'numeric'; });
        journal.querySelector('[data-journal-preview="' + editingBase + '"]').hidden = false;
        journal.querySelector('[data-journal-preview="' + next + '"]').hidden = true;
        journal.querySelector('[data-journal-editor-slot="' + next + '"]').append(editor);
        editingBase = next;
        journal.querySelector('[data-tab="partida-' + next + '"]').click();
        if (quote) status.hidden = true;
        refresh();
    });
    journal.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button?.hasAttribute('data-journal-add')) {
            body.append(template.content.cloneNode(true));
            for (const side of sides) {
                body.rows[body.rows.length - 1].querySelector('[name="' + side + '"]').value =
                    localized(0n, places[editingBase]);
            }
            otherBody.append(otherTemplate.content.cloneNode(true));
        } else if (button?.hasAttribute('data-journal-remove')) {
            const row = button.closest('tr');
            otherBody.deleteRow(row.sectionRowIndex);
            row.remove();
        } else {
            return;
        }
        refresh();
    });
    journal.addEventListener('change', event => {
        if (event.target.matches('[name="tipo_auxiliar"]')) {
            const auxiliary = event.target.closest('tr').querySelector('[name="auxiliar"]');
            auxiliary.value = '';
            for (const option of auxiliary.options) {
                if (option.value) option.hidden = option.disabled = option.dataset.auxType !== event.target.value;
            }
            auxiliary.dispatchEvent(new Event('change', {bubbles: true}));
        }
        if (event.target.name === 'centro_costo') {
            const benefit = event.target.closest('tr').querySelector('[name="centro_beneficio"]');
            const preferred = defaults[event.target.value];
            if (!benefit.value && preferred && [...benefit.options].some(option => option.value === preferred)) {
                benefit.value = preferred;
            }
        }
        if (editor.contains(event.target)) refresh();
    });
    editor.addEventListener('input', refresh);
    editor.addEventListener('focusout', event => {
        const input = event.target;
        if (!sides.includes(input.name)) return;
        const units = readAmount(input.value, places[editingBase]);
        if (units !== null) input.value = localized(units, places[editingBase]);
        refresh();
    });
    const form = editor.closest('form');
    const dialog = document.querySelector('[data-journal-validation-dialog]');
    let saving = false;

    function showSaveError(message) {
        dialog.querySelector('p').textContent = message;
        if (!dialog.open) dialog.showModal();
    }

    form.addEventListener('submit', async event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (saving || !rate.dataset.rawRate) return;
        const data = new FormData(form);
        data.set('accion', 'guardar');
        for (const side of sides) {
            const inputs = [...body.querySelectorAll('[name="' + side + '"]')];
            const amounts = inputs.map(input => readAmount(input.value, places[editingBase]));
            const invalid = amounts.indexOf(null);
            if (invalid !== -1) {
                journal.querySelector('[data-tab="partida-' + editingBase + '"]').click();
                inputs[invalid].focus();
                showSaveError('Fila ' + (invalid + 1) + ': revisá el importe y los decimales de la moneda.');
                return;
            }
            data.delete(side);
            for (const amount of amounts) data.append(side, asDecimal(amount, places[editingBase]));
        }
        saving = true;
        save.disabled = true;
        form.inert = true;
        try {
            const response = await fetch(form.action, {method: 'POST', headers: {Accept: 'application/json'}, body: data});
            if (response.headers.get('Content-Type')?.includes('application/json')) {
                const result = await response.json();
                if (response.ok && result.url) {
                    window.location.assign(result.url);
                    return;
                }
                if (result.error) {
                    showSaveError(result.error);
                    return;
                }
            }
            showSaveError('No se pudo confirmar el guardado. Verificá la sesión antes de volver a intentar.');
        } catch {
            showSaveError('No se pudo confirmar el guardado. Verificá la conexión antes de volver a intentar.');
        } finally {
            saving = false;
            form.inert = false;
            save.disabled = !rate.dataset.rawRate;
        }
    });
    save.disabled = !rate.dataset.rawRate;
    refresh();
})();
