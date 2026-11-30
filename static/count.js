(() => {
    const editor = document.getElementById('count-editor');
    const table = document.getElementById('count');
    const dialog = document.getElementById('count-article-dialog');
    const query = document.getElementById('count-query');
    const results = document.getElementById('count-results');
    const selection = document.getElementById('count-selection');
    const quantity = document.getElementById('count-quantity');
    const accept = document.getElementById('count-dialog-accept');
    const find = document.getElementById('count-find');
    const normalize = value => value.trim().toLocaleLowerCase('es-PY');
    let selected = null;
    let adding = false;
    let manual = null;
    let lookupRevision = 0;
    const title = document.getElementById('count-dialog-title');

    function updateRow(row, input) {
        const counted = input.value !== '' && input.validity.valid;
        input.closest('td').classList.toggle('is-counted', counted);
        row.querySelector('.difference').textContent = counted
            ? numericPrecision.format(Number(input.value) - Number(row.querySelector('.reference').dataset.raw),
                numericPrecision.places(input)) : '—';
        if (row.dataset.moved !== '1') {
            row.querySelector('.count-row-state').textContent = counted ? 'Contado' : 'Pendiente';
        }
    }

    table.addEventListener('input', event => {
        if (event.target.name?.startsWith('fisico_')) updateRow(event.target.closest('tr'), event.target);
    });

    function select(row) {
        selected = row?.querySelector('input[name^="fisico_"]') ?? null;
        quantity.disabled = accept.disabled = !selected;
        quantity.value = selected?.value ?? '';
        selection.textContent = selected ? row.dataset.code + ' · ' + row.dataset.name : '';
        if (selected) {
            quantity.step = selected.step;
            quantity.focus();
            quantity.select();
        }
    }

    function showMatches(matches, describe, choose, emptyMessage) {
        if (matches.length === 1) {
            choose(matches[0]);
            return;
        }
        for (const match of matches) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'secondary';
            button.textContent = describe(match);
            button.addEventListener('click', () => {
                results.replaceChildren();
                choose(match);
            });
            results.append(button);
        }
        selection.textContent = matches.length ? 'Seleccioná un artículo.' : emptyMessage;
        results.querySelector('button')?.focus();
    }

    function resetLookup() {
        lookupRevision++;
        manual = null;
        select(null);
        results.replaceChildren();
    }

    function openDialog(forAddition) {
        adding = forAddition;
        title.textContent = adding ? 'Agregar fila' : 'Contar artículo';
        query.value = '';
        resetLookup();
        dialog.showModal();
        query.focus();
    }

    find.addEventListener('click', () => openDialog(false));
    query.addEventListener('input', resetLookup);
    query.addEventListener('keydown', event => {
        if (event.isComposing || (event.key !== 'Enter' && (event.key !== 'Tab' || event.shiftKey))) return;
        const term = normalize(query.value);
        if (!term && event.key === 'Tab') return;
        event.preventDefault();
        if (!term || selected || manual) {
            if (selected || manual) quantity.focus();
            return;
        }
        resetLookup();
        if (adding) {
            void searchCatalog();
            return;
        }
        const matches = [...table.tBodies[0].rows].filter(row =>
            [row.dataset.code, row.dataset.barcode].some(value => normalize(value) === term));
        showMatches(matches, row => [row.dataset.code, row.dataset.barcode, row.dataset.name].filter(Boolean).join(' · '),
            select, 'El código no está en las filas cargadas.');
    });
    quantity.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (quantity.reportValidity()) accept.focus();
    });
    document.getElementById('count-dialog-cancel').addEventListener('click', () => dialog.close());
    dialog.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        if (!quantity.reportValidity()) return;
        if (adding) {
            if (!manual) return;
            const row = addArticle(manual, table.tBodies[0]);
            const input = row.querySelector('[name^="fisico_"]');
            input.value = quantity.value;
            input.dispatchEvent(new Event('input', {bubbles:true}));
            save.disabled = find.disabled = false;
            for (const button of existingActions) button.disabled = true;
            status.textContent = '';
            dialog.close();
            return;
        }
        if (!selected) return;
        selected.value = quantity.value;
        selected.dispatchEvent(new Event('input', {bubbles: true}));
        dialog.close();
    });

    if (!editor.dataset.articlesUrl) return;
    const filters = document.getElementById('count-filters');
    const add = document.getElementById('count-add');
    const load = document.getElementById('count-load');
    const save = document.getElementById('count-save');
    const status = document.getElementById('count-load-status');
    const existingActions = editor.querySelectorAll('[data-count-existing-action]');
    const reload = editor.elements.recargar;
    const confirmed = editor.elements.confirma_recarga;
    let loadRevision = 0;

    function addArticle(article, body) {
        const row = body.insertRow();
        Object.assign(row.dataset, {code: article.codigo, barcode: article.barras || '', name: article.nombre, articleId: article.id});
        for (const value of [article.codigo, article.barras || '—', article.nombre, article.unidad]) {
            row.insertCell().textContent = value;
        }
        const reference = row.insertCell();
        reference.className = 'reference';
        reference.dataset.raw = article.referencia;
        reference.textContent = numericPrecision.format(Number(article.referencia), article.decimales);
        const cell = row.insertCell();
        cell.className = 'counted-quantity';
        const input = document.createElement('input');
        Object.assign(input, {type: 'number', min: '0', step: String(10 ** -article.decimales),
            name: 'fisico_nuevo_' + article.id, value: ''});
        input.setAttribute('aria-label', 'Cantidad contada de ' + article.nombre);
        cell.append(input);
        for (const [name, value] of [['articulo',article.id], ['revision_' + article.id,article.revision]]) {
            const hidden = document.createElement('input');
            Object.assign(hidden, {type:'hidden', name, value});
            cell.append(hidden);
        }
        row.insertCell().className = 'difference';
        row.insertCell().className = 'count-row-state';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'row-action edit-record';
        remove.dataset.removeCountRow = '';
        remove.setAttribute('aria-label', 'Quitar fila');
        remove.textContent = '⌫';
        row.insertCell().append(remove);
        updateRow(row, input);
        return row;
    }

    function chooseArticle(article) {
        if ([...table.tBodies[0].rows].some(row => row.dataset.articleId === String(article.id))) {
            selection.textContent = 'El artículo ya está en el conteo.';
            return;
        }
        manual = article;
        quantity.disabled = accept.disabled = false;
        quantity.step = String(10 ** -article.decimales);
        quantity.value = '';
        selection.textContent = article.codigo + ' · ' + article.nombre;
        quantity.focus();
    }

    async function searchCatalog() {
        const term = query.value.trim();
        if (!term || !adding || !dialog.open) return;
        const revision = ++lookupRevision;
        const url = new URL(editor.dataset.articlesUrl, location.href);
        url.searchParams.set('deposito', editor.elements.deposito.value);
        url.searchParams.set('buscar', term);
        try {
            const response = await fetch(url, {cache:'no-store'});
            if (!response.ok || response.redirected) throw new Error();
            const {articulos} = await response.json();
            if (revision !== lookupRevision || !adding || !dialog.open) return;
            showMatches(articulos, article => [article.codigo, article.barras, article.nombre].filter(Boolean).join(' · '),
                chooseArticle, 'No se encontraron artículos con ese código.');
        } catch {
            if (revision === lookupRevision) selection.textContent = 'No se pudo buscar el artículo.';
        }
    }

    add.addEventListener('click', () => {
        if (!editor.elements.deposito.reportValidity()) return;
        if (save.disabled && table.tBodies[0].rows.length) {
            status.textContent = 'Volvé a cargar los artículos para aplicar los filtros.';
            return;
        }
        openDialog(true);
    });

    table.addEventListener('click', async event => {
        const button = event.target.closest('[data-remove-count-row]');
        if (!button) return;
        const row = button.closest('tr');
        if (row.querySelector('[name^="fisico_"]').value !== '' &&
                !await confirmNawa('La fila tiene una cantidad contada. ¿Querés quitarla?', 'Confirmar eliminación de fila')) return;
        if (row.dataset.lineId) {
            const removed = document.createElement('input');
            Object.assign(removed, {type:'hidden', name:'quitar_linea', value:row.dataset.lineId});
            editor.append(removed);
        }
        row.remove();
        if (!table.tBodies[0].rows.length) save.disabled = find.disabled = true;
        for (const button of existingActions) button.disabled = true;
    });

    filters.addEventListener('change', () => {
        loadRevision++;
        load.disabled = add.disabled = false;
        save.disabled = find.disabled = true;
        for (const button of existingActions) button.disabled = true;
        status.textContent = 'Volvé a cargar los artículos para aplicar los filtros.';
    });

    load.addEventListener('click', async () => {
        if (!editor.elements.deposito.reportValidity()) return;
        const counted = editor.dataset.hasCounts === '1' ||
            [...table.querySelectorAll('input[name^="fisico_"]')].some(input => input.value !== '');
        if (counted && !await confirmNawa('Hay cantidades contadas. ¿Querés continuar y reemplazar las filas?', 'Confirmar recarga')) return;
        const revision = ++loadRevision;
        const url = new URL(editor.dataset.articlesUrl, location.href);
        for (const field of filters.querySelectorAll('select, input[name=deposito]')) url.searchParams.set(field.name, field.value);
        const saveWasDisabled = save.disabled;
        const findWasDisabled = find.disabled;
        load.disabled = save.disabled = find.disabled = add.disabled = true;
        const actionsWereDisabled = [...existingActions].map(button => button.disabled);
        for (const button of existingActions) button.disabled = true;
        status.textContent = 'Cargando artículos…';
        try {
            const response = await fetch(url, {cache:'no-store'});
            if (!response.ok || response.redirected) throw new Error();
            const {articulos} = await response.json();
            if (revision !== loadRevision) return;
            const body = document.createElement('tbody');
            for (const article of articulos) addArticle(article, body);
            table.tBodies[0].replaceWith(body);
            editor.querySelectorAll('[name=quitar_linea]').forEach(input => input.remove());
            editor.dataset.hasCounts = '0';
            if (reload) {
                reload.value = '1';
                if (counted) confirmed.value = '1';
            }
            save.disabled = find.disabled = !articulos.length;
            status.textContent = articulos.length ? articulos.length + ' artículos cargados.' : 'No hay artículos que coincidan con los filtros.';
        } catch {
            if (revision === loadRevision) {
                save.disabled = saveWasDisabled;
                find.disabled = findWasDisabled;
                existingActions.forEach((button, index) => { button.disabled = actionsWereDisabled[index]; });
                status.textContent = 'No se pudieron cargar los artículos.';
            }
        } finally {
            if (revision === loadRevision) load.disabled = add.disabled = false;
        }
    });
    editor.addEventListener('submit', event => {
        if (save.disabled) event.preventDefault();
    });
})();
