const articlePicker = (() => {
    const dialog = document.getElementById('article-search');
    const query = document.getElementById('article-query');
    const results = document.getElementById('article-results');
    const status = document.getElementById('article-search-status');
    let choose, returnFocus, search, timer;

    async function lookup(value, exact = false, signal) {
        const url = new URL(dialog.dataset.url, location.href);
        url.searchParams.set('q', value);
        const depot = document.querySelector('select[name=deposito]')?.value;
        if (depot) url.searchParams.set('deposito', depot);
        if (exact) url.searchParams.set('exacto', '1');
        const response = await fetch(url, {signal});
        if (!response.ok || response.redirected) throw new Error('Búsqueda no disponible');
        const data = await response.json();
        return data.articulos.map(article => ({
            ...article, precios: data.precios.filter(price => price.articulo === article.id),
        }));
    }

    function salePriceLabel(article) {
        const form = document.querySelector('#document');
        const listId = form?.elements?.lista?.value;
        const price = (article.precios || []).find(item => String(item.lista) === String(listId))
            || (article.precios || [])[0];
        if (!price?.precio && price?.precio !== 0) return '';
        const currency = form?.elements?.moneda?.selectedOptions?.[0]?.dataset?.code || 'PYG';
        const places = Number(form?.elements?.moneda?.selectedOptions?.[0]?.dataset?.precision ?? 0);
        const amount = typeof numericPrecision !== 'undefined'
            ? numericPrecision.format(Number(price.precio), places)
            : Number(price.precio).toLocaleString('es-PY');
        return currency + ' ' + amount;
    }

    function resultLabel(article) {
        const parts = [article.codigo, article.nombre, article.barras || null, salePriceLabel(article) || null];
        return parts.filter(Boolean).join(' · ');
    }

    function assign(field, article) {
        const codeField = field.closest('[data-article-picker]')?.querySelector('[data-article-code]');
        if (codeField) searchableCombobox.dismiss(codeField);
        field.value = article?.id ?? '';
        field.dataset.code = article?.codigo ?? '';
        field.dataset.description = article?.nombre ?? '';
        field.dataset.barcode = article?.barras ?? '';
        field.dataset.unit = article?.unidad ?? '';
        const quantity = field.closest('tr, .line')?.querySelector('[name="cantidad"]');
        if (quantity && article) {
            quantity.step = String(10 ** -(article.decimales_cantidad ?? 3));
            quantity.min = quantity.step;
        }
        const picker = field.closest('[data-article-picker]');
        if (picker) {
            const code = picker.querySelector('[data-article-code]');
            code.value = field.dataset.code;
            code.setCustomValidity('');
            picker.querySelector('[data-article-description]').textContent = field.dataset.description;
            const barcode = picker.querySelector('[data-article-barcode]');
            if (barcode) barcode.textContent = article?.barras || '—';
            const unit = picker.querySelector('[data-article-unit]');
            unit.hidden = !field.dataset.unit;
            unit.textContent = (picker.classList.contains('article-picker') ? 'Unidad: ' : '') + field.dataset.unit;
        }
        field.dispatchEvent(new CustomEvent('input', {bubbles:true, detail:article}));
    }

    function open(callback, trigger, initial = '') {
        choose = callback;
        returnFocus = trigger;
        query.value = initial;
        dialog.showModal();
        query.focus();
        query.select();
        queueSearch();
    }

    function queueSearch() {
        clearTimeout(timer);
        search?.abort();
        results.replaceChildren();
        const value = query.value.trim();
        status.textContent = value ? 'Buscando…' : 'Escribí un código o parte de la descripción.';
        if (!value) return;
        const request = new AbortController();
        search = request;
        timer = setTimeout(async () => {
            try {
                const found = await lookup(value, false, request.signal);
                if (request.signal.aborted) return;
                status.textContent = found.length ? '' : 'Sin coincidencias.';
                for (const article of found) {
                    const li = document.createElement('li');
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'secondary';
                    button.textContent = resultLabel(article);
                    button.addEventListener('click', () => {
                        dialog.close();
                        choose(article);
                    });
                    li.append(button);
                    results.append(li);
                }
                results.querySelector('button')?.focus();

            } catch {
                if (!request.signal.aborted) status.textContent = 'No se pudo buscar.';
            }
        }, 180);
    }

    query.addEventListener('input', queueSearch);
    dialog.addEventListener('keydown', event => {
        const buttons = [...results.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = event.key === 'ArrowDown' ? index + 1 : index === -1 ? buttons.length - 1 : index - 1;
            (buttons[next] || query).focus();
        } else if (event.key === 'Enter' && document.activeElement === query && !event.isComposing) {
            event.preventDefault();
            buttons[0]?.click();
        }
    });
    document.getElementById('close-article-search').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        clearTimeout(timer);
        search?.abort();
        if (dialog.contains(document.activeElement) || document.activeElement === document.body) returnFocus?.focus();
    });

    const pending = new WeakMap();
    const inputTimers = new WeakMap();
    async function resolve(code, focusQuantity) {
        clearTimeout(inputTimers.get(code));
        if (!code.isConnected) return;
        const picker = code.closest('[data-article-picker]');
        const field = picker.querySelector('[name="articulo"]');
        const description = picker.querySelector('[data-article-description]');
        const value = code.value.trim();
        if (!value || (field.value && value === field.dataset.code)) return;
        pending.get(code)?.abort();
        const request = new AbortController();
        pending.set(code, request);
        description.textContent = 'Buscando…';
        code.setCustomValidity('Esperá a que se resuelva el código ingresado.');
        try {
            const [article] = await lookup(value, true, request.signal);
            if (request.signal.aborted || code.value.trim() !== value || !code.isConnected) return;
            if (article) {
                assign(field, article);
                if (focusQuantity && document.activeElement === code) {
                    picker.closest('tr, .line')?.querySelector('[name="cantidad"]')?.focus();
                }
            } else {
                if (!focusQuantity && document.activeElement === code) {
                    const matches = await lookup(value, false, request.signal);
                    if (request.signal.aborted || code.value.trim() !== value || document.activeElement !== code) return;
                    if (matches.length) {
                        description.textContent = '';
                        code.setCustomValidity('Seleccioná un artículo de la lista.');
                        searchableCombobox.suggest(code, matches.map(item => ({
                            label: item.codigo + ' · ' + item.nombre,
                            select() {
                                assign(field, item);
                                picker.closest('tr, .line')?.querySelector('[name="cantidad"]')?.focus();
                            },
                        })));
                        return;
                    }
                }
                description.textContent = 'Artículo no encontrado.';
                code.setCustomValidity('Buscá un artículo válido o corregí el código.');
            }
        } catch {
            if (!request.signal.aborted) {
                description.textContent = 'No se pudo buscar.';
                code.setCustomValidity('Volvé a intentar la búsqueda.');
            }
        } finally {
            if (pending.get(code) === request) pending.delete(code);
        }
    }

    document.addEventListener('input', event => {
        const code = event.target;
        if (!code.matches('[data-article-code]')) return;
        const picker = code.closest('[data-article-picker]');
        const field = picker.querySelector('[name="articulo"]');
        searchableCombobox.dismiss(code);
        clearTimeout(inputTimers.get(code));
        pending.get(code)?.abort();
        field.value = '';
        const barcode = picker.querySelector('[data-article-barcode]');
        if (barcode) barcode.textContent = '—';
        picker.querySelector('[data-article-unit]').hidden = true;
        code.setCustomValidity(code.value.trim() ? 'Esperá a que se resuelva el código ingresado.' : '');
        picker.querySelector('[data-article-description]').textContent = '';
        field.dispatchEvent(new Event('input', {bubbles:true}));
        if (code.value.trim() && !event.isComposing) {
            inputTimers.set(code, setTimeout(() => resolve(code, false), 250));
        }
    });
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.key !== 'Enter' || event.isComposing || !event.target.matches('[data-article-code]')) return;
        event.preventDefault();
        if (!event.ctrlKey) resolve(event.target, true);
    });
    document.addEventListener('focusout', event => {
        if (event.target.matches('[data-article-code]') && !event.relatedTarget?.matches('[data-find-article]')) {
            searchableCombobox.dismiss(event.target);
            resolve(event.target, false);
        }
    });
    document.addEventListener('click', event => {
        const button = event.target.closest('[data-find-article]');
        if (!button) return;
        const picker = button.closest('[data-article-picker]');
        const code = picker.querySelector('[data-article-code]');
        const field = picker.querySelector('[name="articulo"]');
        clearTimeout(inputTimers.get(code));
        pending.get(code)?.abort();
        open(article => {
            pending.get(code)?.abort();
            assign(field, article);
            (picker.closest('tr, .line')?.querySelector('[name="cantidad"]') || code).focus();
        }, button, code.value.trim());
    });
    return {assign, lookup, open};
})();
