const currentBox = document.querySelector('[data-assigned-box]');
if (currentBox) {
    try {
        localStorage.setItem('nawa.pos.puesto', JSON.stringify({
            caja: currentBox.dataset.assignedBox,
            computadora: currentBox.dataset.assignedComputer
        }));
    } catch {
        // The box is identified by its server-validated cookie; this local copy is optional.
    }
}
