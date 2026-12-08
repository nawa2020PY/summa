# Colossus Enterprise

Aplicación web en español para operar en guaraníes con PostgreSQL. El comprobante impreso es interno. La emisión fiscal y la integración con Sincro/SIFEN u OpenOrange se definirán antes del uso fiscal.

## Instalar en Windows

1. Instalá Python 3.11 o superior y PostgreSQL. En PostgreSQL creá una base vacía y un usuario propietario exclusivo para la aplicación. Estos comandos son para `psql` con una cuenta administradora:

   ```sql
   CREATE ROLE pos_nawa LOGIN;
   \password pos_nawa
   CREATE DATABASE pos_nawa OWNER pos_nawa;
   ```

2. Descomprimí el ZIP, abrí PowerShell dentro de `POS_NAWA` y ejecutá:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   Copy-Item pos-nawa.env.example pos-nawa.env
   notepad pos-nawa.env
   # Guardá la configuración antes de continuar.
   .\.venv\Scripts\python.exe -m flask --app app inicializar --usuario admin
   .\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8080 app:app
   ```

   La inicialización solicita una clave de al menos 12 caracteres y crea las tablas y los siete medios iniciales. El archivo pos-nawa.env se lee automáticamente en cada arranque y migración. La instalación escucha en el propio equipo. Para acceso desde sucursales, configurá un servidor HTTPS con un proxy inverso y `POS_HTTPS=1`.

3. Abrí `http://localhost:8080` e ingresá con la cuenta creada.

## Configurar la conexión una sola vez

En la carpeta de Colossus Enterprise, copiá `pos-nawa.env.example` a `pos-nawa.env` si todavía no lo tenés.
Editá `DATABASE_URL` con la cadena que ya usabas, incluido el puerto real de PostgreSQL.
Para `POS_SECRET`, reutilizá la clave de sesión existente o generá una con este comando
y guardá el resultado en `pos-nawa.env`:

```powershell
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
```

Conservá `pos-nawa.env` al instalar nuevas versiones. Contiene la contraseña y la clave
de sesión. Las variables definidas por el servicio o por PowerShell tienen prioridad
sobre las del archivo.

Para **servidor cloud**, usá `POS_ENV=production` y secretos del entorno del hosting
(no subas `pos-nawa.env`). Ver `SEGURIDAD_CLOUD.md`.

## Configuración inicial

En **Catálogos**, cargá Empresa → Sucursal → Computadora → Caja. Cargá un depósito en esa sucursal. Elegí el ancho de ticket en la computadora asociada a la caja. Si la sucursal carece de configuración específica de medios, utiliza todos los medios del catálogo. Tras guardar la primera asignación, se utilizan solo los medios habilitados expresamente para esa sucursal. Las sesiones abiertas conservan los medios del momento de apertura.

Cargá artículos, proveedores, clientes cuando corresponda y una lista de precios con sus artículos. Precios de venta y costos ingresados en compras incluyen IVA. Si hay descuentos vigentes superpuestos para un artículo, se aplica el mayor, sin acumulación. El administrador puede crear usuarios con rol Cajero.

## Operación

- **Compra.** Compras → Nueva compra. Indicá proveedor, número, fecha, depósito, artículos, cantidades recibidas y costo. En contado, completá las formas de pago por el total. Si el pago sale de caja, elegí el turno. A crédito, indicá el vencimiento. La confirmación ingresa al stock las cantidades de artículos controlados. La primera versión registra factura y recepción juntas.
- **Conteo.** Inventario → Conteos → Nuevo conteo. Seleccioná depósito y un artículo o todos. Podés guardar cantidades incompletas. Al aplicar, completá todas las líneas, incluido cero cuando corresponda. Si hubo movimientos, actualizá las líneas afectadas y volvé a contarlas. Los ajustes positivos y negativos se registran en Movimientos de stock.
- **Venta.** Abrí la caja con su fondo inicial. Creá la venta, seleccioná turno, depósito, lista de precios y artículos. Declarar uno o varios medios por el total exacto. Confirmar registra venta, cobro y stock en una transacción. Para efectivo, declarás el neto cobrado después del vuelto.
- **Nota de crédito.** Como administrador, abrí la venta y elegí Emitir nota de crédito. Ingresá el motivo, cantidad acreditada y si repone stock. Para devoluciones de contado con reintegro, seleccioná la caja donde se efectúa y los medios del reintegro.
- **Cierre.** En el turno abierto, ingresá el arqueo de cada medio, incluso cero. Al cerrar se guarda el esperado y la diferencia. Podés consultar el cierre después desde Turnos de caja.
- **Ticket.** Abrí el documento y pulsá Imprimir comprobante. Seleccioná la impresora y el tamaño de papel en el diálogo del navegador, sin encabezados ni pies de página. El nombre de impresora del catálogo es una referencia para configurar el equipo.
- **Modelo por computadora.** En Catálogo → Computadoras elegí Ticket 58 mm, Ticket 80 mm u Hoja A4. Así, en la misma sucursal un puesto puede imprimir A4 y otro ticket. La opción de empresa queda como valor por defecto cuando el equipo no define uno.

## Alcance inicial

Un turno activo por caja, una moneda y permisos de administrador o cajero. Esta edición registra un vencimiento por compra a crédito. Quedan para una etapa posterior la cuenta corriente y los pagos posteriores, ventas a crédito, recepciones parciales, aprobación de diferencias, denominaciones, automatización de impresoras, emisión fiscal y reportes configurables. La configuración por empresa registra los datos del emisor y sus establecimientos dentro de una misma instalación administrada, sin aislamiento de cuentas por empresa.

## Actualizar de v1 a v1.1

1. Detené Waitress con Ctrl+C y conservá la misma ventana de PowerShell para reutilizar la conexión y la clave de sesión.
2. Extraé el ZIP en `C:\NAWA` y confirmá la sustitución de los archivos de la aplicación en `C:\NAWA\POS_NAWA`. Conservá la carpeta `.venv`.
3. Ejecutá los siguientes comandos usando el `DATABASE_URL` de tu instalación. En la primera instalación de referencia, PostgreSQL está en el puerto 5433.

   ```powershell
   Set-Location C:\NAWA\POS_NAWA
   .\.venv\Scripts\python.exe -m flask --app app actualizar
   if ($LASTEXITCODE -eq 0) {
       .\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8080 app:app
   }
   ```

Los artículos existentes conservan sus códigos. Para los nuevos, PostgreSQL genera un número secuencial que arranca después del mayor código numérico existente. Al crear o editar un cliente se elige CI, RUC o Diplomático. Los clientes registrados antes de esta actualización permanecen gravados hasta que se clasifiquen. Diplomático activa automáticamente la exención y el cobro con IVA cero. Como la lista incluye IVA, para clientes exentos se toma el precio unitario sin el impuesto incluido, redondeado a guaraníes, y después se calculan la cantidad y el descuento de la línea.

## RUC de clientes

Al guardar un cliente de tipo RUC, aceptá el número base o el formato `número-DV`. El POS calcula el dígito con la lógica de OpenOrange, guarda el formato completo y avisa si corrigió un dígito ingresado. Se aplica en altas y ediciones. CI y Diplomático conservan el documento ingresado. Si ya instalaste v1.1 o v1.1.1, para esta revisión basta con reemplazar los archivos de la aplicación y reiniciar Waitress.

## Actualizar a v1.2

Detené Waitress con Ctrl+C y conservá la ventana de PowerShell con `DATABASE_URL` y `POS_SECRET`. Extraé el ZIP en `C:\NAWA` y reemplazá los archivos de `C:\NAWA\POS_NAWA`. Ejecutá, en orden:

```powershell
Set-Location C:\NAWA\POS_NAWA
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m flask --app app actualizar
.\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8080 app:app
```

Continuá con el comando siguiente después de que termine correctamente el anterior. La actualización del esquema conserva los datos y agrega auditoría. Los valores históricos desconocidos quedan vacíos.

Desde un listado, **Exportar** descarga todos los resultados de los filtros aplicados. En catálogos, **Eliminar** respeta las claves foráneas de PostgreSQL. Si un registro marcado tiene dependencias, se revierte toda la selección.

La ficha abre en **Datos**, en modo vista. **Cancelar** descarta la edición y vuelve a esa ficha. **Acciones → Copiar** abre una ficha nueva. En documentos, se copian datos y líneas para revisar, y se ingresa de nuevo la caja y la forma de pago. Los comprobantes confirmados, movimientos y existencias se consultan en modo vista. Las existencias cambian mediante las operaciones de inventario.

## Actualizar a v1.2.1

Seguí los pasos de actualización de v1.2, incluido `flask --app app actualizar`.
La opción Activo estará disponible en las fichas y listados de los datos maestros.
Los registros existentes y las altas quedan activos por defecto. Al desmarcarlo
en una ficha guardada, Auditoría muestra la fecha y el usuario de inactivación.
Este estado se registra en el maestro. La selección en compras, ventas y caja
continúa con las reglas operativas de la versión 1.2.

## Actualizar a v1.3

Seguí el procedimiento de v1.2, incluido `flask --app app actualizar`. En
**Catálogos → Monedas** aparecen PYG y USD. Los medios existentes generan un
tipo de pago en PYG. En **Tipos de pago** podés crear, por ejemplo, Efectivo USD
y asociarlo al medio Efectivo y a la moneda USD.

La compra registra la moneda y el costo en esa moneda. Para vender en otra
moneda, creá una lista de precios en ella y cargá sus precios. La nota de
crédito hereda la moneda de su factura. La factura acepta tipos de pago de su
propia moneda y admite decimales para monedas extranjeras. El resumen de ventas
y el arqueo muestran los importes por moneda. El fondo inicial de esta versión
se declara en PYG. Los tipos nuevos entran en el arqueo al abrir un nuevo turno.

## Actualizar a v1.4

Detené Waitress y reemplazá los archivos desde el ZIP. En la misma ventana de
PowerShell, con las variables de conexión y la clave de sesión configuradas,
ejecutá:

```powershell
Set-Location C:\NAWA\POS_NAWA
.\.venv\Scripts\python.exe -m flask --app app actualizar
if ($LASTEXITCODE -eq 0) {
    .\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8080 app:app
}
```

- En Usuarios, asigná una sucursal a cada operador y al administrador que
  configurará las cajas. Una cuenta sin sucursal conserva acceso a las
  pantallas permitidas, pero no puede operar una caja.
- Desde el navegador del puesto, ingresá como administrador y usá **Asignar
  caja** en la barra superior. Guardá una caja de la misma sucursal y luego
  ingresá con la cuenta del cajero. Abrí el turno y comprobá el código en la
  barra superior. La asignación es por perfil y dirección del sitio. Usá la
  misma dirección, por ejemplo http://127.0.0.1:8080, y conservá POS_SECRET
  entre reinicios para que pueda verificarse la asignación.
- En Empresas → Parámetros, configurá la moneda local, la moneda y condición
  predeterminadas de venta, y el cliente predeterminado opcional.
- En Términos de pago, definí Crédito con días de plazo o Cuotas con su
  cantidad. Para Cuotas, completá Detalle de cuotas con numeración consecutiva
  y días crecientes. Las fechas se calculan sobre la emisión y el total se
  reparte respetando los decimales de la moneda. Contado registra el pago
  habitual, y Crédito y Cuotas registran los vencimientos pendientes. El
  cobro o pago posterior no forma parte de esta revisión.
- En Monedas, Para convertir define si se multiplica o divide para pasar de
  la moneda del documento a la moneda local. En Tasas de cambio cargá la
  tasa por empresa, fecha y moneda. Compras y ventas en moneda extranjera
  requieren tasa activa para el día de emisión, y guardan la tasa aplicada
  y el equivalente local. Las notas de crédito conservan la conversión del
  original si está disponible. La tasa de caja queda configurable para
  operaciones de conversión de caja. Cada factura se cobra en su moneda.

## Actualizar a v1.4.1

Usá el mismo procedimiento de actualización de v1.4, incluido
`flask --app app actualizar`. Para un término de tipo **Cuotas** podés
guardar la cantidad y el plazo común en días. Si no hay filas en **Detalle
de cuotas**, todas vencen en la fecha de emisión más ese plazo. Si usás
vencimientos distintos, cargá el detalle completo. Los vencimientos ya
guardados en facturas se conservan.

## v1.6 · Reserva exclusiva de caja por navegador

Actualizá los archivos del servidor y ejecutá `flask --app app actualizar`.
Es una actualización acumulativa. Puede instalarse directamente sobre las
versiones anteriores del POS sin pasar por v1.5.

1. Desde el navegador y perfil que se van a usar en la caja, ingresá al POS
   por la URL habitual como administrador de esa sucursal.
2. Pulsá **Asignar caja** y elegí una caja libre. La computadora que figura
   es la que está vinculada a esa caja en el catálogo.
3. Guardá y verificá el código de caja en la barra superior. Cerrá sesión e
   ingresá con cualquier cajero habilitado de esa sucursal.
4. Usá **Abrir caja**. El POS lee el código y la computadora guardados por el
   navegador y valida en el servidor que la reserva siga vigente.

PostgreSQL permite una sola reserva por caja y una por navegador. La reserva
continúa al cerrar sesión o cerrar el turno. Para cambiar de navegador o de
equipo, cerrá el turno y, como administrador, usá **Liberar** en la lista de
reservas antes de volver a asignar. Conservá los datos del sitio en el
navegador y la misma dirección del POS. No se requiere un INI ni un lanzador.

## v1.7 · Lista de precios en ventas

Ejecutá `flask --app app actualizar` después de reemplazar los archivos. Podés
establecer una **Lista de precios** en **Empresas → Parámetros**, en la ficha de
**Sucursal** y en la de **Cliente**. La venta conserva la lista aplicada y sus
precios unitarios al guardarse.

Al crear una factura se propone la lista activa de la sucursal, o la de la
empresa. Si el cliente elegido tiene una lista activa, se aplica por encima de
las anteriores. Al quitarlo o cambiarlo por un cliente sin lista se recupera la
de sucursal o empresa. Si no hay lista activa en ninguno de los tres niveles,
se puede elegir manualmente.

La moneda de la venta se ajusta a la de la lista aplicada. Si cambia la moneda,
los importes y tipos de pago ya ingresados se limpian. Las líneas y cantidades
se conservan, se vuelven a buscar sus precios y se recalculan los totales. Si
falta el precio activo de un artículo, se informa antes de guardar.

## v1.9 · POS rápido

En Ventas → **Nueva venta / POS** se abre la pantalla rápida. **Factura
tradicional** abre el formulario habitual. Los dos guardan con las mismas
reglas de venta y usan la caja asignada al navegador.

- **F2** lleva al campo de código de barras. El lector se utiliza como teclado
  y debe enviar Enter al terminar. Si el artículo ya está cargado, se suma
  una unidad. También se admite el código interno.
- **F4** lleva al documento del cliente. Ingresá CI o RUC y pulsá Enter.
  **Buscar por nombre** abre una ventana para buscar por nombre o razón social
  a partir de tres caracteres y elegir el resultado.
- **F8** abre **Cargar pagos** en ventas de contado. Podés usar varios medios.
- **Ctrl+Enter** confirma la factura después de las validaciones del formulario.

Esta actualización no modifica el esquema respecto de la v1.8.

## v1.10 · Rangos seriales y timbrado

Después de reemplazar los archivos, ejecutá `flask --app app actualizar`.
Antes de emitir, configurá el código numérico de la sucursal y el punto de
expedición de la caja. En **Configuración → Rangos seriales**, cargá un
rango activo para **Factura** y otro para **Nota de crédito** según sea
necesario. Cada uno tiene caja, sucursal, vigencia, número inicial, número
final y número de timbrado. El número actual indica el último correlativo
utilizado. Para un rango nuevo empieza en el número inicial menos uno.

Al guardar, PostgreSQL asigna el siguiente correlativo solicitado para el
tipo, la caja y la sucursal, y copia el número legal y los datos de timbrado
al documento. Si falta un rango vigente o se agotó, la emisión se bloquea.
Las facturas de compra mantienen el número y timbrado del proveedor y
permiten registrar el inicio y fin de su vigencia. El POS conserva las
ventas y notas anteriores con su numeración original.

## v1.11 · Pantalla rápida del POS

Actualizá el esquema mediante `flask --app app actualizar`. En la ficha del
usuario podés configurar un depósito de venta activo de su sucursal. Si no
se configuró todavía y hay un solo depósito activo en la sucursal, el POS lo
usa automáticamente. El logo de Empresas admite URL HTTPS o una imagen bajo
`/static/`.

La pantalla rápida utiliza la distribución de la maqueta. F2 enfoca el
escáner, F3 abre la búsqueda de artículos, F4 la búsqueda del cliente por
documento parcial o nombre, y F8 abre los medios de pago. Las opciones
secundarias de la venta están en Datos de la venta. Para confirmar, usá el
botón al pie o Ctrl+Enter.

## v1.11.2 · Reserva de caja independiente de la sesión

La reserva se conserva en PostgreSQL y el identificador del navegador es
independiente de POS_SECRET. Cerrar sesión, reiniciar el POS o cambiar esa
clave sigue requiriendo el login habitual, pero no una nueva asignación de
caja. Las cookies anteriores que aún se pueden validar se convierten al
entrar al POS, conservando la misma reserva. Si una cookie anterior ya no se
reconoce, aplicá una vez Liberar (turno cerrado) o Recuperar turno (turno
abierto) desde Asignar caja. Estas acciones son de administrador.

La reserva no vence en PostgreSQL. Si se borran las cookies o se usa otro
perfil o dirección, el administrador debe autorizar el traslado. Esta
revisión no cambia el esquema de la v1.11.

### v1.12 · Documentos de stock

Actualizá el esquema mediante `flask --app app actualizar` después de reemplazar
los archivos. En **Inventario / Stock → Causas de stock**, creá las causas que
vas a usar, por ejemplo `INI` con descripción **Stock inicial**.

Creá una **Entrada de stock**, **Salida de stock** o **Traslado de stock**,
seleccioná la causa y el depósito, y cargá una cantidad positiva por artículo.
En los traslados se requiere un depósito distinto para el destino, que puede
pertenecer a la misma sucursal o a otra.

**Guardar** deja el documento pendiente. En la ficha guardada, **Aprobar**
aplica el stock. **Desaprobar** revierte el stock y habilita la edición.
**Anular** solo está disponible para documentos aprobados y vigentes,
revierte el stock y deja el registro en consulta. Las reversiones que dejarían
existencias negativas se rechazan. Consultá el usuario y las fechas en
**Auditoría**, y los cambios de cantidades en **Movimientos de stock**.

### v1.13 · Facturas de compra

Ejecutá `flask --app app actualizar` al instalar esta versión. Las compras
existentes se conservan como aprobadas con sus existencias ya contabilizadas.
Las compras nuevas se guardan pendientes. **Aprobar** suma las cantidades al
depósito únicamente si **Actualiza stock** está tildado. **Desaprobar** y
**Anular** revierten ese ingreso. La reversión se rechaza si deja existencia
negativa. Una compra aprobada o anulada se consulta desde su ficha de factura.

La ficha incluye la pestaña **Auditoría**. Para editar una compra aprobada,
primero desaprobala. Si ya tiene pagos registrados en caja, la edición conserva
la sucursal, la moneda y esos pagos. Los cambios de estado de la compra no
revierten el movimiento de caja.

## Catálogo interno de transacciones

El catálogo `registros_transaccionales` se instala mediante migraciones y no
forma parte de los catálogos administrables en la web. Para contrastar la tabla
con el diccionario del programa desde la carpeta de Colossus Enterprise:

```powershell
.\.venv\Scripts\python.exe -m flask --app app verificar-transacciones
```

La verificación es de solo lectura. Informa códigos faltantes, adicionales y
nombres distintos, con código de salida distinto de cero si hay diferencias.
`actualizar-transacciones` también ejecuta esta verificación antes de confirmar
la migración.

## Costos de artículos

Ejecutá `flask --app app actualizar-costos` al instalar esta versión.
Elegí el método en **Empresa → Parámetros**. El valor predeterminado es
promedio ponderado. **Inventario → Costo de Artículos** muestra los costos
por empresa y unidad de medida en PYG, con una ficha de solo lectura.

La migración recalcula los costos desde el historial de movimientos de cada
empresa. Si existía la tabla de costos de la versión anterior, la conserva
como `costos_articulos_anterior`.

Las órdenes en PYG proponen el precio con IVA de la última factura de compra
aprobada, incluso cuando no actualiza stock. Las entradas manuales proponen el costo actual sin
IVA en PYG y permiten cambiarlo. Las entradas vinculadas toman el costo neto de
la orden y usan su tasa de compra cuando la orden está en otra moneda.

## Ensayo de migración multiempresa

Esta versión incluye un ensayo reversible para una copia de PostgreSQL con el
esquema de Colossus Enterprise actualizado a la versión 1.20.35. Configurá el
`DATABASE_URL` de esa copia en `pos-nawa.env` y ejecutá desde PowerShell:

```powershell
.\.venv\Scripts\python.exe -m flask --app app ensayar-multiempresa
```

La conexión debe tener permisos para modificar el esquema de la copia. El
ensayo toma bloqueos de esquema, conserva las claves primarias existentes,
valida claves foráneas que incluyen la empresa y simula la asignación de los
usuarios y sus permisos. El comando revierte la transacción tanto si pasa como
si falla. La asignación automática requiere una sola empresa registrada. Si la
copia tiene más de una, hace falta un mapa explícito de propiedad y accesos.

Las monedas y el diccionario de transacciones se consideran globales. Las
**unidades de medida** son por empresa (módulo Stock). Los usuarios conservan
su identidad global y los permisos operativos se asignan por empresa. El ensayo
todavía no cambia las restricciones únicas de los códigos comerciales ni activa
políticas de seguridad por fila. La activación necesita el selector de empresa
al ingresar, el contexto obligatorio de empresa en servidor y pruebas con dos
empresas en Compras, Stock, POS, listados y exportaciones. Este comando no
forma parte de la actualización habitual.

El ensayo reconoce `costos_articulos_anterior` como el respaldo histórico
que conserva la migración de costos. La validación de costos operativos usa
`costos_articulos`. Cualquier otra tabla desconocida detiene el ensayo.

## Activación multiempresa en una copia de PostgreSQL 17

1. Detené el servidor de la copia y verificá que `DATABASE_URL` apunta a esa
   copia actualizada. La cuenta de migración necesita ser propietaria del
   esquema. La preparación de los roles se realiza con la cuenta administradora de PostgreSQL.
2. En PostgreSQL, creá un rol web dedicado usando el administrador de roles.
   Ejemplo para psql con una contraseña solicitada de forma interactiva:

   ```sql
   CREATE ROLE pos_nawa_web LOGIN NOINHERIT;
   ```

   Usá `\password pos_nawa_web` en psql y concedé CONNECT a ese rol sobre la
   base de prueba si el acceso público a la base está revocado. Ejecutá
   `preparar_roles_multiempresa.sql` con la cuenta administradora y ajustá
   `pos_nawa` al usuario real de `DATABASE_URL`. Mantené
   `DATABASE_URL` para migraciones y configurá `DATABASE_URL_APP` en
   `pos-nawa.env` con las credenciales de ese rol.
3. En PowerShell, ejecutá:

   ```powershell
   .\.venv\Scripts\python.exe -m flask --app app activar-multiempresa --rol-web pos_nawa_web
   .\.venv\Scripts\python.exe -m flask --app app verificar-multiempresa
   ```

   La activación persiste los cambios. La verificación revierte sus
   registros temporales y puede consumir identificadores de secuencia.
4. Iniciá el servidor y completá empresa, usuario y contraseña en el formulario.
   El acceso principal (`/`) inicia un nuevo ingreso. El panel interno usa
   `/inicio`. Volvé al formulario desde **Cambiar empresa**.

## Actualizar la copia que ya tiene multiempresa activada

Detené el servidor, instalá esta versión y ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app migrar-usuarios-empresa
.\.venv\Scripts\python.exe -m flask --app app verificar-multiempresa
```

La migración conserva IDs, contraseñas y el historial. Si encuentra una cuenta
que no tiene exactamente una empresa asignada o una transacción vinculada a un
usuario de otra empresa, revierte la migración y señala el problema. La
verificación revierte sus registros de ejemplo. Las sesiones anteriores
requieren un nuevo ingreso.

Para configurar otra empresa y crear su primer administrador en una sola
transacción, usá un RUC real distinto y ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app crear-empresa --nombre "Empresa de prueba" --ruc RUC-DE-LA-EMPRESA --direccion "Dirección" --administrador admin --nombre-administrador "Administración"
```

El comando pide la contraseña inicial de forma interactiva. El administrador
configura las sucursales y depósitos, y crea sus cuentas desde
**Configuración → Usuarios**. Cada cuenta pertenece a una empresa. El mismo
nombre de usuario puede repetirse en otra empresa con otra contraseña.

En dos empresas de prueba, validá el ingreso con credenciales distintas y el
acceso a listados, exportaciones, Compras, Stock y POS. Las monedas siguen
siendo catálogo global de solo lectura para el servidor web; las unidades de
medida se administran por empresa en **Stock → Unidades de Medida**.

## Administración general

El enlace del formulario principal abre un ingreso independiente sin empresa.
El panel muestra empresas (incluidas las inactivas), monedas, unidades de
medida (semilla para todas las empresas) y registros transaccionales. El botón
**Nuevo registro** permite crear empresas con su primer administrador, monedas,
unidades (replicadas a cada empresa) y los tipos de transacción que el POS
implementa y que todavía falten en el catálogo.

## Unidades de medida por empresa

En **Stock → Unidades de Medida** cada empresa crea y mantiene sus propias
unidades. Al crear una empresa se copian las unidades de la plantilla (o al
menos `UN`). Ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-unidades-por-empresa
```

1. En el mismo PostgreSQL, creá desde pgAdmin el rol LOGIN `pos_nawa_admin_web`
   con contraseña, sin membresías ni privilegios administrativos. Si CONNECT
   está revocado a PUBLIC, concedelo para la base POS.
2. Agregá `DATABASE_URL_ADMIN` a `pos-nawa.env`, con la misma base y el usuario
   de PostgreSQL `pos_nawa_admin_web`.
3. Desde PowerShell, como cuenta de migración configurada en `DATABASE_URL`:

   ```powershell
   .\.venv\Scripts\python.exe -m flask --app app configurar-administracion-general --rol-web pos_nawa_admin_web --usuario admin_general
   ```

   Ingresá la contraseña de la cuenta del panel cuando el comando la solicite.
   Esta cuenta es independiente del usuario PostgreSQL y de los usuarios POS.
4. Reiniciá Waitress y elegí **Administración general** en el inicio.

Si ya tenés Administración general configurada, habilitá las altas desde
PowerShell antes de reiniciar Waitress. El comando conserva las cuentas y
contraseñas existentes:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-administracion-general --rol-web pos_nawa_admin_web
```

En Monedas, Unidades de medida y Registros transaccionales, **Editar**
permite actualizar los datos del catálogo. El código identifica el registro
y se conserva. PYG sigue activo con cero decimales y UN sigue activo.
El nombre de un tipo transaccional se utiliza al mostrar referencias a su código.

### Clasificación y grupos de artículos, clientes y proveedores

En una instalación multiempresa existente, instalá los nuevos campos y catálogos:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-opciones-articulos
```

En **Configuración → Opciones generales**, seleccioná los tipos de Área,
Rubro y Subrubro de la empresa. En **Artículos**, el rubro depende del
área y el subrubro depende del rubro. Los campos son opcionales.
Los grupos de clientes están en **Ventas** y los de proveedores en **Compras**.

### Monedas habilitadas por empresa

Instalá esta configuración en la base multiempresa:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-monedas-empresa
```

En **Configuración → Opciones generales → General**, desmarcá las monedas
que la empresa no usa y guardá. Las monedas activas del catálogo general
siguen disponibles por defecto. Para deshabilitar la moneda local o la
predeterminada de ventas, primero cambiá esa asignación en Empresas.

### Actualización de venta tradicional (1.20.65)

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-ventas
```

En Configuración → Sucursales, abrí una sucursal existente y seleccioná un
Depósito de venta activo de esa sucursal. Desde Nueva venta, el administrador
puede elegir Nota de crédito y seleccionar una factura disponible del cliente
en la sucursal de la caja. La fecha de emisión de la venta tradicional es
editable. La numeración sigue usando el rango de la caja válido para esa fecha.

### Numeración y aprobación de ventas (1.20.68)

Actualizá la base con Waitress detenido:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-ventas
```

El **Número actual** del rango pasa a representar el próximo número
disponible. La migración conserva los números legales emitidos y reconoce
las ventas y notas de crédito anteriores como vigentes, sin volver a aplicar
sus movimientos ni inventar datos de auditoría. **Guardar** deja la venta
tradicional pendiente. **Aprobar** confirma el número legal y registra stock
y caja en una misma transacción. Si otra venta consumió la propuesta del
borrador, se asigna el número vigente del rango. Para ventas con cobro, el
turno asociado debe seguir abierto al aprobar. El POS rápido y las notas de
crédito conservan la confirmación en un paso.


### Código de barras en facturas (1.20.71)

Con Waitress detenido, actualizá la base de datos y luego iniciá el servicio.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-codigos-barras-facturas
```

Cada línea nueva de factura conserva el código de barras que tenía el artículo al guardarla.
Las líneas de facturas anteriores a la actualización muestran un guion.


### Stock de facturas de venta (1.20.76)

Con Waitress detenido, ejecutá la actualización de base antes de reiniciar el servicio.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-stock-ventas
```

En Opciones generales → Ventas, guardá el valor que se propone para las facturas nuevas.
El estado se puede cambiar en cada borrador. El stock se descuenta al aprobar una factura
marcada y únicamente para los artículos que controlan stock.

### Salidas de Stock desde Ventas

Para actualizar una instalación existente de la versión 1.20.117:

    python -m flask --app app actualizar-salida-ventas

En una Orden de Venta aprobada o una Factura de Venta aprobada sin **Actualiza stock**, usá **Acciones → Generar Salida de Stock** si quedan artículos pendientes. El saldo considera las salidas aprobadas y, en la orden, las facturas que ya descontaron stock. El saldo se valida al guardar y al aprobar. El costo actual se toma por empresa, artículo y unidad en PYG. Si falta el costo de una línea seleccionada, el sistema avisa al guardar.

En la versión 1.20.119, volvé a ejecutar `actualizar-salida-ventas`. Los costos de las Salidas de Stock se redondean según la precisión configurada en PYG, la moneda de los costos de inventario. La opción **Permitir salidas con costo cero** se configura por empresa en **Opciones Generales → Stock** y comienza desactivada. Se aplica también si el costo resulta cero al redondear. Un costo faltante requiere cargar el costo del artículo.

### Costo unitario en Facturas de Venta

Para actualizar una instalación existente a la versión 1.20.120:

    python -m flask --app app actualizar-costo-factura-venta

Cada línea nueva de una Factura de Venta guarda automáticamente el costo actual de inventario en PYG por empresa, artículo y unidad. El costo se guarda al registrar la línea y queda fuera de la ventana y de la impresión. Las facturas ya emitidas conservan su detalle histórico.

En la versión 1.20.123, ejecutá nuevamente `actualizar-salida-ventas`. La migración retira la restricción heredada `documentos_stock_check2` cuando coincide con la regla antigua que solo admite tipos de Entrada, y vuelve a instalar la regla que admite Salida por Ventas.

### Confirmaciones de usuario

Usar `data-confirm` en formularios y botones, o `confirmNawa(mensaje, titulo)` en JavaScript. Ambos usan el diálogo compartido del POS. Evitar los diálogos nativos para acciones de la aplicación.

## Parámetros de Empresa y Opciones Generales

Para actualizar una base multiempresa existente, ejecutá este comando con el
`DATABASE_URL` del propietario de la base antes de iniciar la nueva versión.

```powershell
python -m flask --app app actualizar-parametros-empresa
```

La migración conserva los valores por empresa y se puede volver a ejecutar.
En **Opciones Generales → Ventas** se configuran la moneda y condición de venta
y la lista de precios. En **Opciones Generales → Costos** se elige el método
de costeo. En **Empresa → Parámetros** se configuran las monedas principal y
secundaria, el tipo de contribuyente y las actividades económicas.

## Catálogos de Contabilidad

En una base multiempresa existente, ejecutá con el `DATABASE_URL` del
propietario antes de iniciar la aplicación.

```powershell
python -m flask --app app actualizar-centros-contables
```

El menú **Contabilidad** incluye Centros de costo y Centros de beneficio.
El nivel se calcula a partir del código padre. Las raíces
son de nivel 0 y los registros imputables se usan como hojas del árbol.

En **Opciones Generales → Contabilidad**, cada catálogo tiene su propio
alcance y nivel imputable. El valor inicial es Por empresa con nivel
imputable 1. Las sucursales asignadas se conservan al cambiar el alcance.

## Carga inicial de centros de beneficio para la empresa 1

Con la migración de centros contables ya instalada, ejecutá con el usuario
propietario de PostgreSQL los archivos SQL numerados 01 y 02 en ese orden.
El primero carga el árbol de beneficios. El segundo habilita el campo Centro
de beneficio predeterminado y asigna los vínculos para los costos directos.

## Instalar el plan de cuentas

Una vez instalada la migración de centros contables, abrí PowerShell en la
carpeta donde está `app.py` y ejecutá con el `DATABASE_URL` del propietario.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-plan-cuentas
```

El comando crea las tablas y carga las seis clases contables iniciales.


Volvé a ejecutar `actualizar-plan-cuentas` al instalar la v1.20.186, incluso
si ya lo ejecutaste con la v1.20.185. El comando agrega los campos de edición
que faltan y conserva los registros existentes. Luego ingresá con un usuario
administrador al menú **Contabilidad**.

### Cargar el plan base para la empresa 1

Desde PowerShell, con el usuario propietario configurado, ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-plan-cuentas
.\.venv\Scripts\python.exe -m flask --app app cargar-plan-cuentas
```

El plan se consulta en **Contabilidad → Plan de cuentas**. La carga usa
códigos internos y no crea correspondencias con rubros oficiales.

## Modelos de presentación DNIT de la empresa 1

Con el plan base cargado, ejecutá `cargar-modelos-dnit` desde PowerShell.
El comando importa los rubros con código de los anexos 1 y 2 de la RG 49/2014.
La versión inicial se configura para cierres desde 2026. Las filas reservadas
para nuevas cuentas se omiten. Las líneas de subtotal quedan catalogadas.
El comando carga las correspondencias iniciales y conserva las ya asignadas.

Consultá `revision_correspondencias_dnit_empresa_1.csv` para revisar el
mapeo propuesto y resolver las cuentas pendientes antes de emitir informes.
El PDF de los anexos consultado está publicado en
https://www.oas.org/es/sla/dlc/mesicic/docs/mesicic6_pry_anex36.pdf.

## Preferencia de menú (modo + estilo)

En **Administración General → Menú** podés elegir:

- **Modo:** Desplegable, Menú Módulos o Ambos.
- **Estilo:** Colossus (mosaicos de color) o SAP (cards blancas con ícono y texto).

El estilo SAP aplica al menú de módulos. Si la base aún no tiene la columna
`estilo`, ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-menu
```

## Cuentas a cobrar y a pagar

En **Finanzas → Reportes** (gestión comercial, no fiscal; no usan auxiliares
contables). Mismo estilo del Listado de Facturas de Venta (filtros, Exportar
Excel/PDF/CSV e impresión):

- **Cuentas a Cobrar:** clientes con facturas de venta a crédito/cuotas y saldo.
- **Cuentas a Pagar:** proveedores con facturas de compra y saldo.

Vista **Resumen** (totales por cliente/proveedor y moneda) y **Detalle** (fila
de resumen del cliente/proveedor y debajo cada factura pendiente). Filtros:
período (**por fecha de documento** o **por fecha de vencimiento**), sucursal,
cliente/proveedor, condición, moneda y saldo. Por defecto, **Desde** es el
primer día del mes y **Hasta** la fecha actual.

## Inventarios fiscales por auxiliar

En **Contabilidad → Reportes**:

- **Planilla de Inventario (Artículos):** modelo DNIT RG 23/14 (ejercicio,
  código, descripción, cantidad, costo unitario, alícuota IVA), con datos de
  stock, costos e IVA del artículo.
- **Planilla de Inventario (Clientes / Proveedores):** estilo DNIT con
  auxiliares de Colossus (ejercicio, documento, nombre, debe, haber, saldo del
  período). Clientes: saldo = debe − haber. Proveedores: saldo = haber − debe.

Filtros: período, moneda y auxiliar. Se abren en ventana flotante (maximizar /
cerrar).

## Ajustes del plan de cuentas de NAWA

Luego de cargar los modelos DNIT, correr `ajustar-plan-nawa` en PowerShell.
La carga aplica solo a la empresa 1. Conserva los códigos internos, incorpora
las subcuentas revisadas y bloquea el cambio si encuentra una correspondencia
distinta para una cuenta a vincular. El CSV contiene los casos pendientes.

## Cierre de períodos contables

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-cierre-periodos
```

El administrador puede crear, aprobar y reabrir cierres desde Contabilidad.
La fecha de corte incluye ese día. La primera etapa configura Asiento manual.
La función pública validar_fecha_contable implementa el bloqueo transaccional
para integrarla al aprobar, desaprobar o anular asientos.

En la v1.20.194, para editar el límite mensual se desaprueba el cierre vigente
desde la barra superior. La auditoría registra fecha y usuario sin pedir motivo.
Volvé a ejecutar la migración de cierre para actualizar la validación en la base.

## Asientos manuales

Con Plan de cuentas y Cierre de períodos instalados, ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-asientos-manuales
```

En Empresa configurá ambas monedas. En Contabilidad → Asientos manuales,
seleccioná la moneda del asiento. La pestaña correspondiente habilita la
carga y la otra muestra la conversión. La cotización secundaria se obtiene
de la tasa de venta activa para la fecha contable. La aprobación exige
cuadre en ambas y asigna el número por empresa. Registrar finaliza el
asiento; para corregir un asiento registrado usá Crear contraasiento.

Desde la v1.20.196, Contabilidad → Asientos Contables muestra todos los
asientos en un único listado. Volvé a ejecutar actualizar-asientos-manuales
para completar el origen de los asientos manuales existentes.

Con la v1.20.198, volvé a ejecutar actualizar-asientos-manuales para habilitar
Borrar en los asientos pendientes que todavía no tienen número.

### Redondeo de Asientos Contables

Volvé a ejecutar actualizar-asientos-manuales. En Opciones Generales →
Contabilidad, configurá una cuenta activa e imputable de Gastos para
pérdidas por redondeo y otra de Ingresos para ganancias. Ambas deben
admitir partidas sin tercero ni centros obligatorios.

El asiento debe cuadrar en su moneda de carga. Al aprobar, únicamente
una diferencia comprobada de conversión se ajusta en la otra moneda.
La partida automática muestra el importe en esa moneda y cero en la
moneda de carga. Al desaprobar se quita para recalcularla al aprobar.


Desde la v1.20.207, el número contable se asigna al guardar. Si el asiento
cuadra en su moneda de carga, el guardado compensa únicamente el redondeo
de conversión en la otra moneda, con la cuenta correspondiente configurada
en Opciones Generales → Contabilidad. Al editar se regenerará esa partida.
Los pendientes antiguos sin número lo reciben al guardar o aprobar.

### Confirmaciones en ventanas transaccionales

Usar el diálogo compartido de Facturas para confirmar Aprobar, Desaprobar,
Anular y Borrar. En los botones de envío, identificar la acción con
`name="accion"` y su valor, y definir el mensaje con `data-confirm`.
Para una acción en el formulario, usar `data-confirm-action` junto con
`data-confirm`. Después de confirmar el guardado de una aprobación,
emitir el aviso compartido `Registro aprobado correctamente.` con la
categoría `success`.

### Contabilidad de Compras

Con el plan de cuentas, los centros contables y Asientos Contables instalados,
ejecutá desde PowerShell en la carpeta del proyecto:

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-contabilidad-compras
```

Configurá las cuentas generales de compras, IVA recuperable y redondeo en
Opciones → Contabilidad. Las cuentas específicas siguen la prioridad
artículo o proveedor → su grupo → opciones de la empresa. La cuenta de cada
pago se asigna en Tipos de Pago.

Al aprobar una Factura de Compra, su asiento se guarda en la misma transacción.
El asiento utiliza las dos monedas de Empresa y valida el período de Factura de
Compra. Cuando la factura actualiza stock, la cuenta de inventario se imputa
directamente. Si usa una Entrada de Stock vinculada a la factura, la factura
imputa la cuenta de control de compras y la entrada aprobada transfiere el
costo desde esa cuenta a inventario. La entrada valida su propio período.

La actualización no genera asientos retroactivos para facturas ya aprobadas.

Para cargar las cuentas de anticipos a proveedores locales y del exterior de
la empresa 1, después de cargar el plan base y el modelo DNIT-BG, ejecutá:

```powershell
.\.venv\Scripts\python.exe -m flask --app app cargar-anticipos-proveedores
```

Las cuentas 1.1.02.08 y 1.1.02.09 son imputables, requieren auxiliar y se
vinculan al activo corriente de DNIT-BG. La carga no crea movimientos.
Para validar la selección de la cuenta en una operación futura, configurala
en el proveedor o en su grupo según corresponda.

### Mercaderías para la venta y correspondencias DNIT

Para preparar el escenario de venta de hardware y repuestos gravados al
10 % de la empresa 1, con el plan y los modelos DNIT ya cargados:

```powershell
.\.venv\Scripts\python.exe -m flask --app app cargar-mercaderias-dnit
```

La carga vincula las existencias, los ingresos y el costo de ventas a DNIT-BG y
DNIT-ER. No genera asientos ni cambia la configuración de los artículos.
Los repuestos para equipos propios conservan su tratamiento de uso interno.

### Cuenta de control para compras pendientes de recepción

```powershell
.\.venv\Scripts\python.exe -m flask --app app cargar-compras-a-recibir
```

La carga crea la cuenta imputable 1.1.03.03 Compras facturadas pendientes de
recepción en la empresa 1. Para usarla como predeterminada, seleccionala en
Opciones → Contabilidad → Cuenta de control de compras. La cuenta del artículo
o de su grupo tiene prioridad. Se debita al aprobar una factura de mercaderías
sin actualización de stock y se acredita por la cantidad recibida al aprobar
la entrada de stock vinculada.

### Tasas de cambio de Facturas de Compra y Venta

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-tasas-facturas
```

Configurá las monedas principal y secundaria en Empresa y cargá las tasas
activas. Para las facturas nuevas, el sistema toma la última tasa activa por
fecha del par correspondiente. Utiliza la columna Venta en Compras y la
columna Compra en Ventas. La moneda principal tiene tasa 1. Ambas tasas se
conservan al guardar. Una factura histórica sin cotización secundaria
registrada muestra el campo vacío al consultarla.

### Notas de crédito de proveedor

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-nc-proveedor
```

Generá la nota desde una Factura de Compra aprobada que tenga asiento. En
Fiscal queda enlazado el renglón de origen. La nota toma su IVA, centro de
costo y cuentas aplicadas. La devolución de stock usa el depósito original y
requiere que la factura haya actualizado stock. En Pagos podés declarar
reintegros. El saldo a favor se puede aplicar a otra factura del mismo
proveedor y moneda, seleccionando la nota y el importe en Pagos.
La cuenta «Saldos a favor con proveedores» está en Opciones → Contabilidad.
Para la empresa 1, la migración propone 1.1.02.10 si está disponible en el
plan base y todavía no hay una cuenta configurada.

En las NC por descuento comercial, agregá un artículo sin control de stock,
seleccioná «Descuento comercial» en Fiscal y elegí el renglón de la factura
al que corresponde el descuento. Si hay distintas tasas, cargá los importes
en renglones separados y referenciá cada renglón de origen. La cuenta de
notas de crédito se toma del artículo, su grupo o las opciones de empresa.
El mismo comando actualizar-nc-proveedor instala ambos cambios.

### Orden de las opciones en Acciones

En las ventanas que tengan ambas opciones, mostrar «Copiar» primero y
«Ver Asiento Contable» inmediatamente después, antes de las demás acciones.
Mostrar cada opción según su disponibilidad en el registro.

### Solicitudes de notas de crédito y devolución a proveedores

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-devoluciones-proveedor
```

Configurá las cuentas de control y diferencias en Opciones → Contabilidad.
Creá el reclamo en Compras → Solicitudes de Notas de Crédito. Generá la
nota desde la factura referenciada, seleccioná la solicitud y marcá los
renglones físicos como Devolución física en Fiscal. Después de aprobar la
nota, generá la salida desde Acciones. La salida debe incluir todas las
cantidades físicas de esa nota. Para un reconocimiento parcial emitido por
el proveedor, vinculá cada NC a la misma solicitud.

En esta versión, la solicitud tiene un detalle libre. El saldo por aplicar
y el estado de la devolución se calculan desde los comprobantes vinculados.
Para compras con recepción separada, la versión exige que las cantidades
facturadas del artículo hayan ingresado en una recepción contabilizada.

## Registro de migraciones

Cada comando `actualizar-*`, `cargar-*`, `ajustar-*`, `migrar-*` y `activar-*` anota su nombre en la tabla
`esquema_migraciones` cuando termina sin errores. Para consultar el estado de una base:

```powershell
.\.venv\Scripts\python.exe -m flask --app app estado-migraciones
.\.venv\Scripts\python.exe -m flask --app app estado-migraciones --pendientes
```

En una base que ya estaba al día antes de este registro, marcá como aplicadas las migraciones existentes.
Primero ejecutá el simulacro, que no guarda nada. Excluí con `--excepto` las que sabés que todavía no aplicaste:

```powershell
.\.venv\Scripts\python.exe -m flask --app app registrar-linea-base --excepto cargar-plan-cuentas
.\.venv\Scripts\python.exe -m flask --app app registrar-linea-base --excepto cargar-plan-cuentas --confirmar
```

Las migraciones que se ejecuten después quedan registradas solas. Si una migración se vuelve a ejecutar, el registro
suma una ejecución.

## Pruebas automáticas

Las pruebas usan una copia de la base de pruebas en PostgreSQL 17. Configurá `DATABASE_URL` y `DATABASE_URL_APP`
hacia esa copia y ejecutá:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -t . -v
```

No las ejecutes contra la base de producción: crean usuarios y perfiles temporales.

## Historia de registros ampliada

Seguridad > Opciones de Historia lista todos los registros del sistema, agrupados por módulo: ventas, stock, compras,
finanzas, contabilidad y configuración, incluidos los catálogos (clientes, artículos, proveedores, bancos, plan de
cuentas, usuarios, empresas, etc.). Quedan fuera los registros que el sistema calcula solo, como Mi Caja, Existencias,
Costo de Artículos, Movimientos de Stock, Historial de Turnos y el Cierre logístico mensual.

En una base que ya tenía la historia instalada, ejecutá de nuevo (es seguro repetirlo):

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-historia
```

Después activá cada registro en **Seguridad > Opciones de Historia**: "Solo eventos" guarda quién hizo cada acción y
"Con versiones" guarda además los valores anteriores y nuevos. Un registro que aparece como "No instalado" pertenece a un
módulo que esa base todavía no tiene. Cada pantalla tiene **Historia del registro** en el menú Acciones, para quien
tiene el permiso especial "Consultar historia de registros". La historia incluye los renglones (artículos, pagos,
vencimientos, partidas contables, cheques, etc.) en la historia del documento. Como el sistema guarda un documento
borrando y recreando todos sus renglones, la pantalla muestra solo los que realmente cambiaron: agregados, eliminados o
con un valor distinto. Las claves de los usuarios nunca se guardan. Los renglones siguen el modo de su documento:
"Solo eventos" indica que hubo cambios en renglones y "Con versiones" muestra cada valor anterior y nuevo.

## Depósitos bancarios

Finanzas > Depósitos Bancarios registra el depósito de efectivo y cheques de clientes a una cuenta bancaria. Un mismo
depósito puede incluir varias líneas de efectivo y de cheques, pero todas deben estar en la moneda de la cuenta
bancaria elegida. Para depositar en otra moneda, creá otro depósito. Los cheques deben estar **En Cartera** y no
pueden estar en otro depósito activo. En Pagos, **Pegar cheques** agrega todos los que están en cartera, en la moneda de la cuenta y con vencimiento igual o anterior a la fecha del depósito.

En una base que ya tiene finanzas instalada, ejecutá en este orden (es seguro repetirlo):

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-depositos-bancarios
.\.venv\Scripts\python.exe -m flask --app app actualizar-historia
```

El encabezado tiene el **N.º de boleta** del banco (obligatorio, hasta 40 caracteres). No puede repetirse en otro depósito
no anulado de la misma cuenta bancaria. El detalle está en la pestaña **Pagos**, junto a **Auditoría**. La pestaña
**Términos** muestra, solo lectura, la tasa de cambio de la moneda local (con los decimales de la moneda del depósito) y la
tasa de la moneda secundaria (con los decimales de la moneda configurada como secundaria); el servidor las toma de la
cotización vigente a la fecha del depósito y las guarda con el registro. Los importes se editan con separador de miles y
los decimales de la moneda de la cuenta. Si un dato no
pasa los controles al guardar, el aviso aparece en una ventana y el formulario conserva todo lo cargado.

Al **aprobar**, aparece el aviso «Registro aprobado correctamente.» y el depósito genera el asiento: debita la cuenta contable de la cuenta bancaria por el total y acredita
la cuenta de cada tipo de pago (`cuenta_forma_pago`), y los cheques pasan a **Depositado**. **Desaprobar** o **Anular**
revierten el asiento y devuelven los cheques a **En Cartera**. Un cheque en un depósito no puede cambiar su monto o
moneda desde el catálogo de cheques.

## Anulación de registros transaccionales

Todo registro con botón **Aprobar** solo se puede **anular** si está aprobado: un registro pendiente, desaprobado o ya
anulado no muestra **Anular** y el servidor rechaza la acción. Tampoco se anula un registro del que ya se generaron otras
transacciones vigentes (recibos, pagos, salidas o entradas de stock, notas de crédito), ni uno cuyos cheques ya cambiaron de
estado (por ejemplo, cheques de clientes Depositados en un depósito bancario). La directiva completa está en `AGENTS.md`.

## Cheques en movimientos financieros

En la pestaña Pagos del movimiento financiero, una forma de pago con medio Cheque exige seleccionar el cheque, igual que la factura de venta y el pago a proveedores:

- **Entrada** (como la factura de venta): se eligen cheques de clientes en estado Registrado de la moneda del movimiento, que no estén vinculados a una factura, un recibo ni otro movimiento. El importe de la línea es el del cheque. Al aprobar pasan a En Cartera; al desaprobar o anular vuelven a Registrado.
- **Salida** (como el pago a proveedores): se eligen cheques propios En Chequera de la moneda del movimiento, con importe cargado, sin proveedor asignado y con emisión no posterior a la fecha. Al aprobar pasan a Emitido; al desaprobar o anular vuelven a En Chequera.
- Si un cheque ya cambió de estado (por ejemplo, Depositado o Acreditado), el movimiento no se desaprueba ni se anula. Al anular se liberan los cheques para otros usos.

Bases existentes: ejecutá `actualizar-cheques-movimientos` una vez.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-cheques-movimientos
.\.venv\Scripts\python.exe -m flask --app app actualizar-historia
```

## Conciliaciones Bancarias

Se concilia por saldos, una cuenta bancaria por mes. El código es `CB-MMAAAA` según el mes conciliado (por ejemplo `CB-022026`) y solo puede existir una conciliación no anulada por cuenta y mes.

- El borrador muestra las partidas pendientes de la cuenta contable del banco hasta el fin del mes. Se marcan las que figuran en el extracto, con su fecha de extracto.
- Al aprobar, el saldo según extracto debe igualar el saldo conciliado anterior más las partidas marcadas (diferencia cero). Se escribe el código en `codigo_conciliacion` de cada partida y los cheques vinculados pasan a Acreditado.
- Se permite conciliar períodos cerrados. No se aprueba si hay una conciliación anterior pendiente ni si existe una posterior aprobada.
- Mientras una partida esté conciliada, su asiento y su documento de origen no se desaprueban ni se anulan. Primero hay que desaprobar o anular la conciliación, lo que restituye el estado anterior de los cheques.
- Solo se anulan conciliaciones aprobadas.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-conciliaciones-bancarias
.\.venv\Scripts\python.exe -m flask --app app actualizar-historia
```

## Modelo de impresión por computadora

En **Catálogo → Computadoras** configurá:

- **Impresora:** opcional. Nombre exacto de la cola (`POS-58`) o vacío para usar **siempre la predeterminada de Windows**.
- **Modelo documento:** ticket 58 mm, ticket 80 mm u hoja A4.
- **Modo impresión:** *Previsualizar y luego imprimir* (diálogo de Chrome) u *Imprimir al abrir* (Colossus envía el ticket a Windows **sin diálogo**).

**Impresión directa (definitiva, sin .bat de impresión)**  
Con modo *Imprimir al abrir*, el servidor Waitress manda el ticket a la impresora predeterminada (o a la del campo Impresora). Chrome no interviene.

1. POS-58 como predeterminada en Windows (y “Permitir que Windows administre…” desactivado).
2. En *Computadoras*: Ticket 58 mm, modo *Imprimir al abrir*; Impresora vacío o `POS-58`.
3. **Mostrar comprobante:** *No* si no querés la pantalla de confirmación tras imprimir; *Sí* para verla.
4. **Página código ticket:** elegí la de tu ticketera (p. ej. CP850 para acentos; *Sin acentos* si otra marca imprime mal). No hace falta tocar código.
5. Iniciá Waitress en tu sesión de usuario (como con PowerShell/`waitress-serve`), no como servicio SYSTEM.
6. Al confirmar la venta o pulsar Imprimir, el ticket sale en la térmica sin diálogo de Chrome.

**Factura de venta y POS** toman ese modo del puesto. A4 sigue usando el diálogo del navegador.

Al imprimir, Colossus usa el modelo/modo/impresora de la computadora del puesto; si no hay puesto, el de la caja de emisión; si tampoco, el valor por defecto de la empresa (Opciones → Impresión).

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-modelo-impresion-computadoras
```

## Impresión A4 de recibos y pagos

Los **recibos de venta** y los **pagos a proveedores** se imprimen en hoja **A4** desde **Acciones → Imprimir A4**. El comprobante muestra empresa/sucursal, cliente o proveedor, facturas aplicadas, formas de pago, total e importe en letras. Se abre dentro de Colossus (sin pestaña nueva). Los estados pendiente y anulado aparecen con marca de agua.

## Plantillas de impresión de cheques

Cada chequera tiene una plantilla de impresión. En **Acciones → Diseñar impresión** hay dos modelos según la Resolución BCP 3/2017 (cuerpo **175 × 76 mm**) más un **talón izquierdo** configurable (el BCP no fija el talón; cada banco lo define):

- **Modelo al día** (CHEQUE VISTA): importe, fecha de emisión, beneficiario, importe en letras; en el talón: número, fecha, beneficiario, importe y concepto.
- **Modelo diferido**: emisión y **fecha de pago**, beneficiario e importe en letras; en el talón también la fecha de pago.

Los campos del talón y del cheque se arrastran para el ajuste fino. Desde un cheque propio, **Acciones → Imprimir cheque** imprime talón + cuerpo. El importe va como `**1.500.000.-`; beneficiario e importe en letras, en mayúsculas.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-plantillas-impresion-cheques
.\.venv\Scripts\python.exe -m flask --app app actualizar-historia
```

## Actualizar a v1.26 · POS tarjeta (Bancard / Dinelco / Manual)

Detené Waitress. Extraé el ZIP sobre `POS_NAWA` y ejecutá:

```powershell
Set-Location C:\NAWA_PRUEBAS\POS_NAWA
.\.venv\Scripts\python.exe -m flask --app app actualizar-pos-tarjeta
```

Agrega en **Computadoras** (solo ficha): Utiliza POS, Bancard/Dinelco y sus URLs.
En el POS, el cobro con **Tarjeta de crédito** usa Saldo/Monto, método Bancard·Dinelco·Manual,
cuotas, últimos 4 y cupón; el detalle queda visible en la pestaña Pagos de la factura.

## Actualizar a v1.25 · POS UX (tipos de pago, asientos y stock)

Detené Waitress con Ctrl+C. Extraé el ZIP: los archivos de la app están dentro de la
carpeta `POS_NAWA\` (no hay un segundo `.zip` adentro). Copiá/reemplazá sobre
`C:\NAWA\POS_NAWA` o `C:\NAWA_PRUEBAS\POS_NAWA`, conservando `.venv` y `pos-nawa.env`.

Si solo necesitás las migraciones de esta versión, usá el paquete chico
`POS_NAWA_migraciones_v125.zip` y copiá sus 4 archivos en la raíz de `POS_NAWA`.

Ejecutá:

```powershell
Set-Location C:\NAWA_PRUEBAS\POS_NAWA
# Verificá que el ZIP nuevo esté en esta carpeta:
Select-String -Path .\app.py -Pattern "actualizar-pos-ux"
# Preferido (no depende del listado de comandos Flask):
.\.venv\Scripts\python.exe .\actualizar_pos_ux.py
# Alternativa:
.\.venv\Scripts\python.exe -m flask --app app actualizar-pos-ux
.\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8080 app:app
```

Si `Select-String` no encuentra `actualizar-pos-ux`, el `app.py` de esa carpeta
sigue siendo el anterior: volvé a extraer el ZIP completo sobre `POS_NAWA`.

`actualizar-pos-ux` / `actualizar_pos_ux.py` aplican, en orden e idempotente:

1. `actualizar-tipos-pago-pos` — casilla **Mostrar en factura POS** en Tipos de Pago
2. `actualizar-pos-diferir-asientos` — diferir asientos del POS + marca **Asiento generado**
3. `actualizar-causa-salida-venta` — causa **Salida por venta** en Opciones → Stock

Si alguna ya estaba aplicada, se puede repetir sin problema. También podés correr cada
comando por separado.

### Tipos de pago en factura POS

En **Configuración → Tipos de Pago** cada tipo tiene la casilla **Mostrar en factura POS**.
Si está desmarcada, ese tipo (y su medio, si no quedan otros visibles) no aparece en
la ventana de pagos del POS. La factura de venta completa sigue mostrando todos los
tipos activos. Por defecto los tipos existentes quedan visibles en el POS.

### Diferir asientos contables del POS

En **Opciones Generales → Contabilidad** podés marcar **No generar asiento al aprobar
ventas del POS**. Con esa opción activa, al confirmar una venta en la ventana POS la
factura se aprueba sin crear el asiento; queda con **Asiento generado** desmarcado
para reprocesarlo al cierre de caja. Las facturas aprobadas fuera del POS siguen
generando el asiento al aprobar. Al desaprobar o anular, la marca se limpia.

### POS con faltante de stock

En **Opciones Generales → Stock** configurá **Causa salida por venta** (por defecto
queda *Salida por Venta* si existe en el catálogo).

Si en una venta del POS al menos un artículo con control de stock no tiene existencias
suficientes en el depósito usado, la factura se guarda con **Actualiza stock**
desmarcado y el sistema genera automáticamente, con origen Factura de Venta:

1. una **Salida de Stock** aprobada por las cantidades con existencia confirmada;
2. una **Salida de Stock** pendiente (sin aprobar) por las cantidades faltantes.

Ambas usan la causa configurada y el tipo *Salida por Ventas*. Si todo el stock alcanza,
el POS sigue descontando en la factura como hasta ahora.

## Configuración de balanza (Empresa / Sucursal)

Hay dos tipos de código de barras de balanza:

- **Por Peso** — prefijos `20`/`21`/`24`–`29` (p. ej. `25`); el dato variable es
  el peso y el POS calcula el importe con el precio del artículo
  (ejemplo `2511698013008` → PLU `11698`, peso `1,300`).
- **Por Importe** — prefijos habituales `22`/`23`/`2`; el dato variable ya es el
  total (ejemplo Kretz `2200123155009` → PLU `00123`, importe `15500`).

En **Opciones Generales → Ventas → Legales**:

1. **Configuración de balanza**: **Por Empresa** si todas las sucursales usan el
   mismo tipo; **Por Sucursal** si cada una puede diferir.
2. **Tipo de código de balanza**: Por Peso o Por Importe (valor de empresa).

Si el alcance es Por Sucursal, definí el tipo también en **Catálogos → Sucursales**.

En el **POS**, al escanear un EAN-13 de balanza (13 dígitos que empiezan con `2`):

- **Por Peso**: busca el artículo por PLU y carga la **cantidad** leída.
- **Por Importe**: busca por PLU y calcula la cantidad como importe ÷ precio de lista.

El PLU extraído se busca como **código interno** (`codigo`) o como **código de
barras** (`barras`) del artículo.

También podés fijar la cantidad antes del artículo con `*`:

1. Ingresá `0,310*` o `0.310*` y Enter → queda la cantidad pendiente.
2. Ingresá o escaneá el código del artículo → se inserta con esa cantidad.
3. Si la **unidad de medida** del artículo no admite decimales (p. ej. solo enteros)
   y la cantidad pendiente es decimal, se alerta y se limpia la cantidad.
4. Para unidades enteras usá `7*` y luego el código del artículo.

```powershell
.\.venv\Scripts\python.exe -m flask --app app actualizar-config-balanza
```

## Vales de compras propios

Primera versión: emisión de **vales de compras propios** al aprobar una factura
con artículos del grupo configurado.

1. Creá un **grupo de artículos** para las tarjetas/vales (Catálogos → Grupos de artículos).
2. En **Opciones Generales → Ventas** elegí:
   - **Grupo de artículos · Vales de compras**
   - **Grupo de clientes · Emisores de vales** (para vales de terceros, a futuro)
3. Asigná ese grupo a los artículos-vale.
4. En el **POS**, al cargar un artículo de ese grupo:
   - no se permite **Consumidor final**
   - se pide el **beneficiario** (por defecto `Innominado (Confirma antes de usar)`)
5. Al **aprobar** la factura se emite **1 vale por cada unidad**, con monto = precio unitario.
6. Al imprimir el ticket POS se imprime **un ticket por vale** (beneficiario, fechas, monto y
   código de barras del número interno **sin** mostrar el número en texto).

En el menú **Ventas → Vales** está el listado de registros emitidos (consulta:
número, tipo, estado, beneficiario, monto, vigencia, factura origen y canje).

**Canje en POS:** con un tipo de pago del medio **Vale**, escaneá/ingresá el
número del vale (código de barras). Solo se aceptan vales de **compras propios**
en estado **Emitido**, vigentes y de la misma moneda; el importe del cobro es el
monto exacto del vale. Al aprobar la factura el vale pasa a **Canjeado**.

La migración altera tablas existentes (`opciones`, `documento_pagos`, etc.):
hay que ejecutarla **una sola vez** con el usuario **dueño** de la base
(`DATABASE_URL` de administración), no con el rol de la app web
(`DATABASE_URL_APP`). El servidor Waitress no aplica DDL; si falta el esquema,
`/vales` responde 503 hasta que corras el comando.

```powershell
# Con DATABASE_URL = usuario dueño (no el rol de la app):
.\.venv\Scripts\python.exe -m flask --app app actualizar-vales-compras
# Luego reiniciá Waitress
```
