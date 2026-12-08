(() => {
    const area = document.querySelector('[name="clasificacion_area"]');
    const rubro = document.querySelector('[name="clasificacion_rubro"]');
    const subrubro = document.querySelector('[name="clasificacion_subrubro"]');
    if (!area || !rubro || !subrubro) return;

    const rubros = Array.from(rubro.options).slice(1);
    const subrubros = Array.from(subrubro.options).slice(1);

    function filterByParent(select, options, parent, selected = '') {
        const placeholder = select.options[0];
        const matches = parent ? options.filter(option => option.dataset.parent === parent) : [];
        select.replaceChildren(placeholder, ...matches);
        select.value = matches.some(option => option.value === selected) ? selected : '';
        select.disabled = !parent;
    }

    filterByParent(rubro, rubros, area.value, rubro.value);
    filterByParent(subrubro, subrubros, rubro.value, subrubro.value);
    area.addEventListener('change', () => {
        filterByParent(rubro, rubros, area.value);
        filterByParent(subrubro, subrubros, '');
    });
    rubro.addEventListener('change', () => filterByParent(subrubro, subrubros, rubro.value));
})();
