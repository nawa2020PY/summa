(() => {
    const form = document.getElementById('cheque-template-form');
    const paper = document.querySelector('[data-cheque-paper]');
    if (!form || !paper) return;

    const fieldsInput = form.querySelector('[data-template-fields]');
    const widthInput = form.querySelector('[data-template-width]');
    const heightInput = form.querySelector('[data-template-height]');
    const stubInput = form.querySelector('[data-template-stub]');
    const props = form.querySelector('[data-field-props]');
    const fontInput = form.querySelector('[data-prop-font]');
    const widthProp = form.querySelector('[data-prop-width]');
    const alignInput = form.querySelector('[data-prop-align]');
    const positionText = form.querySelector('[data-prop-position]');
    const dateGuide = paper.querySelector('[data-date-guide]');
    const perforation = paper.querySelector('[data-perforation]');
    const stubZone = paper.querySelector('[data-stub-zone]');
    const sample = JSON.parse(paper.dataset.sample || '{}');
    const labels = JSON.parse(paper.dataset.labels || '{}');

    const parseModel = (raw) => JSON.parse(raw || '[]');
    let models = {
        'Al día': parseModel(paper.dataset.modelAlDia),
        'Diferido': parseModel(paper.dataset.modelDiferido),
    };

    const bodyDefaults = {
        'Al día': [
            { clave: 'monto', x: 128, y: 8, ancho: 40, fuente: 12, alineacion: 'right' },
            { clave: 'fecha_emision_dia', x: 100, y: 28, ancho: 10, fuente: 11, alineacion: 'center' },
            { clave: 'fecha_emision_mes', x: 114, y: 28, ancho: 10, fuente: 11, alineacion: 'center' },
            { clave: 'fecha_emision_anio', x: 128, y: 28, ancho: 16, fuente: 11, alineacion: 'center' },
            { clave: 'beneficiario', x: 45, y: 38, ancho: 120, fuente: 11, alineacion: 'left' },
            { clave: 'monto_letras', x: 45, y: 48, ancho: 120, fuente: 10, alineacion: 'left' },
        ],
        'Diferido': [
            { clave: 'monto', x: 132, y: 7, ancho: 38, fuente: 12, alineacion: 'right' },
            { clave: 'fecha_emision_dia', x: 78, y: 28, ancho: 8, fuente: 10, alineacion: 'center' },
            { clave: 'fecha_emision_mes', x: 88, y: 28, ancho: 8, fuente: 10, alineacion: 'center' },
            { clave: 'fecha_emision_anio', x: 98, y: 28, ancho: 14, fuente: 10, alineacion: 'center' },
            { clave: 'fecha_vencimiento_dia', x: 126, y: 28, ancho: 8, fuente: 10, alineacion: 'center' },
            { clave: 'fecha_vencimiento_mes', x: 136, y: 28, ancho: 8, fuente: 10, alineacion: 'center' },
            { clave: 'fecha_vencimiento_anio', x: 146, y: 28, ancho: 14, fuente: 10, alineacion: 'center' },
            { clave: 'beneficiario', x: 48, y: 40, ancho: 118, fuente: 11, alineacion: 'left' },
            { clave: 'monto_letras', x: 48, y: 50, ancho: 118, fuente: 10, alineacion: 'left' },
        ],
    };
    const stubDefaults = {
        'Al día': [
            { clave: 'talon_numero', x: 3, y: 5, ancho: 38, fuente: 9, alineacion: 'left' },
            { clave: 'talon_fecha', x: 3, y: 16, ancho: 38, fuente: 9, alineacion: 'left' },
            { clave: 'talon_beneficiario', x: 3, y: 28, ancho: 38, fuente: 8, alineacion: 'left' },
            { clave: 'talon_monto', x: 3, y: 48, ancho: 38, fuente: 9, alineacion: 'left' },
            { clave: 'talon_concepto', x: 3, y: 58, ancho: 38, fuente: 8, alineacion: 'left' },
        ],
        'Diferido': [
            { clave: 'talon_numero', x: 3, y: 4, ancho: 38, fuente: 9, alineacion: 'left' },
            { clave: 'talon_fecha', x: 3, y: 14, ancho: 38, fuente: 8, alineacion: 'left' },
            { clave: 'talon_fecha_pago', x: 3, y: 24, ancho: 38, fuente: 8, alineacion: 'left' },
            { clave: 'talon_beneficiario', x: 3, y: 34, ancho: 38, fuente: 8, alineacion: 'left' },
            { clave: 'talon_monto', x: 3, y: 50, ancho: 38, fuente: 9, alineacion: 'left' },
            { clave: 'talon_concepto', x: 3, y: 60, ancho: 38, fuente: 8, alineacion: 'left' },
        ],
    };

    const buildModel = (kind, stubMm) => {
        const stub = Number(stubMm) || 0;
        return [
            ...stubDefaults[kind].map((field) => ({ ...field })),
            ...bodyDefaults[kind].map((field) => ({ ...field, x: field.x + stub })),
        ];
    };

    const defaults = {};
    const refreshDefaults = () => {
        for (const key of Object.keys(defaults)) delete defaults[key];
        for (const kind of ['Al día', 'Diferido']) {
            for (const field of buildModel(kind, stubInput.value)) {
                defaults[field.clave] = {
                    x: field.x, y: field.y, ancho: field.ancho, fuente: field.fuente, alineacion: field.alineacion,
                };
            }
        }
        Object.assign(defaults, {
            fecha_emision: { x: Number(stubInput.value || 0) + 70, y: 26, ancho: 36, fuente: 10, alineacion: 'left' },
            fecha_vencimiento: { x: Number(stubInput.value || 0) + 118, y: 26, ancho: 36, fuente: 10, alineacion: 'left' },
            numero_cheque: { x: Number(stubInput.value || 0) + 78, y: 8, ancho: 36, fuente: 10, alineacion: 'left' },
        });
    };

    let fields = JSON.parse(fieldsInput.value || '[]');
    let selected = null;
    let drag = null;
    let activeModel = form.dataset.chequeKind === 'Diferido' ? 'Diferido' : 'Al día';

    const pxPerMm = () => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:absolute;left:-9999px;width:100mm;height:1px';
        document.body.appendChild(probe);
        const value = probe.getBoundingClientRect().width / 100;
        probe.remove();
        return value || 3.78;
    };

    const syncSize = () => {
        const stub = Number(stubInput.value || 0);
        const width = Number(widthInput.value || 175);
        const height = Number(heightInput.value || 76);
        paper.style.setProperty('--stub-width', `${stub}mm`);
        paper.style.setProperty('--cheque-width', `${width}mm`);
        paper.style.setProperty('--cheque-height', `${height}mm`);
        if (perforation) perforation.style.left = `${stub}mm`;
        if (stubZone) {
            stubZone.style.width = `${stub}mm`;
            stubZone.hidden = stub <= 0;
        }
        refreshDefaults();
        models = {
            'Al día': buildModel('Al día', stub),
            'Diferido': buildModel('Diferido', stub),
        };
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

    const syncModelButtons = () => {
        for (const button of document.querySelectorAll('[data-cheque-model]')) {
            button.classList.toggle('is-current-model', button.dataset.chequeModel === activeModel);
        }
        if (dateGuide) {
            dateGuide.textContent = activeModel === 'Diferido' ? 'Emisión · Pago' : 'Emisión DD · MM · AAAA';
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
            node.className = 'cheque-field-box' + (String(field.clave).startsWith('talon_') ? ' is-stub-field' : '');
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
        syncModelButtons();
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
                    fields.push({ clave: key, ...(defaults[key] || { x: 3, y: 20, ancho: 30, fuente: 9, alineacion: 'left' }) });
                }
            } else {
                fields = fields.filter((item) => item.clave !== key);
                if (selected === key) selected = null;
            }
            render();
        });
    }

    const applyModel = (kind) => {
        activeModel = kind;
        widthInput.value = paper.dataset.standardWidth || '175';
        heightInput.value = paper.dataset.standardHeight || '76';
        if (stubInput.value === '' || Number(stubInput.value) < 0) {
            stubInput.value = paper.dataset.defaultStub || '45';
        }
        syncSize();
        fields = buildModel(kind, stubInput.value).map((field) => ({ ...field }));
        selected = null;
        render();
    };

    for (const button of document.querySelectorAll('[data-cheque-model]')) {
        button.addEventListener('click', () => applyModel(button.dataset.chequeModel));
    }
    widthInput.addEventListener('input', syncSize);
    heightInput.addEventListener('input', syncSize);
    stubInput.addEventListener('input', () => {
        syncSize();
        render();
    });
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
