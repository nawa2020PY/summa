# Formularios de Colossus

Al agregar campos, ajustar su ancho al tipo y a la longitud esperada del dato. Usar anchos compactos para fechas, códigos e importes, y más espacio para nombres y descripciones. Alinear los campos a la izquierda y permitir que pasen a la siguiente fila en ventanas estrechas. Evitar que un campo se estire para llenar el ancho de la ventana.

# Anulación de registros transaccionales

Esta directiva rige para todo registro transaccional que tenga botón **Aprobar** (facturas de compra y de venta, notas de crédito, órdenes de compra y de venta, documentos y conteos de stock, recibos, pagos a proveedores, movimientos financieros, depósitos bancarios, cambios de divisas, asientos manuales, chequeras, etc.), presente o futuro.

1. **Solo se anula lo aprobado.** Un registro que no está Aprobado (pendiente, desaprobado o ya anulado) no admite **Anular**. El botón no se muestra y el servidor rechaza la acción con el mensaje «Solo se puede anular un registro aprobado. Aprobalo primero.». Para ello, toda ruta de anulación llama a `require_approved_to_annul(action, aprobado)` antes de actuar. Un registro pendiente se edita, se borra (si su pantalla lo permite) o se aprueba, pero no se anula.
2. **Sin transacciones posteriores.** No se puede anular un registro si de él se generaron otras transacciones vigentes (no anuladas): por ejemplo, una factura con recibos, salidas o entradas de stock, notas de crédito o pagos aplicados. Primero hay que revertir esas transacciones.
3. **Sin datos que ya cambiaron de estado.** No se puede anular un registro cuyos datos vinculados ya avanzaron de estado. Ejemplo: si una factura de venta, un recibo o un movimiento financiero de entrada tiene cheques de clientes que ya figuran Depositados (por ejemplo, en un depósito bancario), Acreditados, Rechazados o Vendidos, no se anula. Lo mismo vale para cheques propios que ya no están Emitidos. La anulación debe devolver los cheques al estado en que estaban antes de aprobar, y si no están en ese estado, se rechaza con un mensaje que indique el cheque y su estado actual.
4. Al agregar un registro transaccional nuevo, o un vínculo nuevo entre registros (por ejemplo, un movimiento financiero que genere o consuma cheques), aplicar las tres reglas y cubrirlas con pruebas.

# Pruebas antes de subir

Para **todo cambio** (feature, bugfix, migración, UI, POS, opciones, seguridad):

1. **Escribí o ampliá tests minuciosos** del cambio: no alcanza con un smoke test. Cubrir rutas felices, rechazos, bordes, regresión del bug, y (si aplica) HTTP real, SQL/migración y JS/plantillas tocados.
2. **Corré la suite afectada y dejala en verde** antes de `git commit` / `git push` / empacar ZIP. Si falla, corregí código o tests; no subas a medias.
3. Preferí `python -m unittest tests.test_<modulo> -v` (o el módulo nuevo del cambio). Si el cambio es transversal, corré también los tests vecinos que puedan romper.
4. Los tests deben demostrar el arreglo (p. ej. que Opciones Generales no mande tuplas a `bigint`, que el web no ejecute DDL de dueño, que un lookup rechace moneda/vigencia/estado).
5. Solo después de verde: commit, push y, si corresponde, `empaquetar_zip.sh` hacia `/agent/repos/`.

# Entrega del zip

El zip `Colossus_Enterprise_primera_version.zip` debe tener una única carpeta raíz `POS_NAWA/` con todo el proyecto dentro, porque el usuario lo descomprime en `C:\NAWA_PRUEBAS` y reemplaza la carpeta `POS_NAWA`. No incluir `pos-nawa.env` (solo el `.example`), `.venv` ni `.git`.

**Ubicación de entrega obligatoria:** copiar siempre el ZIP (y cualquier paquete auxiliar como `POS_NAWA_migraciones_v125.zip`) a `/agent/repos/`. Esa es la carpeta desde la que el usuario descarga. No alcanza con dejarlo solo dentro del repo git ni solo en artifacts: actualizar `/agent/repos/` en cada entrega. No anidar el ZIP dentro de sí mismo.
