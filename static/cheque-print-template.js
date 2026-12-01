(() => {
    const form = document.getElementById('cheque-template-form');
    const paper = document.querySelector('[data-cheque-paper]');
    if (!form || !paper) return;

    const fieldsInput = form.querySelector('[data-template-fields]');
    const widthInput = form.querySelector('[data-template-width]');
    const heightInput = form.querySelector('[data-template-height]');
    const props = form.querySelector('[data-field-props]');
    const fontInput = form.querySelector('[data-prop-font]');
    const widthProp = form.querySelector('[data-prop-width]');
    const alignInput = form.querySelector('[data-prop-align]');
    const positionText = form.querySelector('[data-prop-position]');
    const sample = JSON.parse(paper.dataset.sample || '{}');
    const labels = JSON.parse(paper.dataset.labels || '{}');
    const standardFields = JSON.parse(paper.dataset.standardFields || '[]');
    const defaults = Object.fromEntries(standardFields.map((field) => [field.clave, {
        x: field.x, y: field.y, ancho: field.ancho, fuente: field.fuente, alineacion: field.alineacion,
    }]));
    Object.assign(defaults, {
        fecha_emision: { x: 100, y: 30, ancho: 44, fuente: 11, alineacion: 'left' },
        fecha_vencimiento: { x: 100, y: 22, ancho: 44, fuente: 10, alineacion: 'left' },
        numero_cheque: { x: 78, y: 8, ancho: 36, fuente: 10, alineacion: 'left' },
    });

    let fields = JSON.parse(fieldsInput.value || '[]');
    let selected = null;
    let drag = null;

    const pxPerMm = () => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:absolute;left:-9999px;width:100mm;height:1px';
        document.body.appendChild(probe);
        const value = probe.getBoundingClientRect().width / 100;
        probe.remove();
        return value || 3.78;
    };

    const syncSize = () => {
        paper.style.setProperty('--cheque-width', `${widthInput.value || 175}mm`);
        paper.style.setProperty('--cheque-height', `${heightInput.value || 80}mm`);
    };

    const persist = () => {
        fieldsInput.value = JSON.stringify(fields);
    };

    const syncToggles = () => {
        const active = new Set(fields.map((item) => item.clave));
        for (const toggle of form.querySelectorAll('[data-field-toggle]')) {
            toggle.checked = active.has(toggle.value);
        }
    };

    const select = (key) => {
        selected = key;
        for (const node of paper.querySelectorAll('[data-field]')) {
            node.classList.toggle('is-selected', node.dataset.field === key);
        }
        const field = fields.find((item) => item.clave === key);
        props.hidden = !field;
        if (!field) return;
        fontInput.value = field.fuente;
        widthProp.value = field.ancho;
        alignInput.value = field.alineacion;
        positionText.textContent = `Posición: ${Number(field.x).toFixed(1)} mm, ${Number(field.y).toFixed(1)} mm`;
    };

    const render = () => {
        for (const node of [...paper.querySelectorAll('[data-field]')]) node.remove();
        for (const field of fields) {
            const node = document.createElement('div');
            node.className = 'cheque-field-box';
            node.dataset.field = field.clave;
            node.style.left = `${field.x}mm`;
            node.style.top = `${field.y}mm`;
            node.style.width = `${field.ancho}mm`;
            node.style.fontSize = `${field.fuente}pt`;
            node.style.textAlign = field.alineacion;
            const caption = document.createElement('span');
            caption.className = 'cheque-field-caption';
            caption.textContent = labels[field.clave] || field.clave;
            const value = document.createElement('span');
            value.className = 'cheque-field-value';
            value.textContent = sample[field.clave] || '';
            node.append(caption, value);
            node.addEventListener('pointerdown', (event) => startDrag(event, field.clave));
            paper.appendChild(node);
        }
        persist();
        syncToggles();
        if (selected && fields.some((item) => item.clave === selected)) select(selected);
        else {
            selected = null;
            props.hidden = true;
        }
    };

    const startDrag = (event, key) => {
        if (event.button !== 0) return;
        event.preventDefault();
        select(key);
        const field = fields.find((item) => item.clave === key);
        const scale = pxPerMm();
        drag = {
            key,
            originX: event.clientX,
            originY: event.clientY,
            startX: Number(field.x),
            startY: Number(field.y),
            scale,
        };
        paper.setPointerCapture?.(event.pointerId);
    };

    const onMove = (event) => {
        if (!drag) return;
        const field = fields.find((item) => item.clave === drag.key);
        if (!field) return;
        field.x = Math.round((drag.startX + (event.clientX - drag.originX) / drag.scale) * 10) / 10;
        field.y = Math.round((drag.startY + (event.clientY - drag.originY) / drag.scale) * 10) / 10;
        render();
        select(drag.key);
    };

    const onUp = () => {
        drag = null;
    };

    for (const toggle of form.querySelectorAll('[data-field-toggle]')) {
        toggle.addEventListener('change', () => {
            const key = toggle.value;
            if (toggle.checked) {
                if (!fields.some((item) => item.clave === key)) {
                    fields.push({ clave: key, ...(defaults[key] || { x: 20, y: 20, ancho: 40, fuente: 10, alineacion: 'left' }) });
                }
            } else {
                fields = fields.filter((item) => item.clave !== key);
                if (selected === key) selected = null;
            }
            render();
        });
    }

    const applyStandard = () => {
        widthInput.value = paper.dataset.standardWidth || '175';
        heightInput.value = paper.dataset.standardHeight || '80';
        fields = standardFields.map((field) => ({ ...field }));
        selected = null;
        syncSize();
        render();
    };

    document.querySelector('[data-standard-model]')?.addEventListener('click', applyStandard);
    widthInput.addEventListener('input', syncSize);
    heightInput.addEventListener('input', syncSize);
    fontInput.addEventListener('change', () => {
        const field = fields.find((item) => item.clave === selected);
        if (!field) return;
        field.fuente = Math.min(36, Math.max(6, Number(fontInput.value) || 10));
        render();
        select(selected);
    });
    widthProp.addEventListener('change', () => {
        const field = fields.find((item) => item.clave === selected);
        if (!field) return;
        field.ancho = Math.min(400, Math.max(5, Number(widthProp.value) || 40));
        render();
        select(selected);
    });
    alignInput.addEventListener('change', () => {
        const field = fields.find((item) => item.clave === selected);
        if (!field) return;
        field.alineacion = alignInput.value;
        render();
        select(selected);
    });

    paper.addEventListener('pointermove', onMove);
    paper.addEventListener('pointerup', onUp);
    paper.addEventListener('pointercancel', onUp);
    form.addEventListener('submit', persist);

    syncSize();
    render();
})();
