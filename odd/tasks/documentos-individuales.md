# Generar un documento individual desde la ficha del cliente

Estado: blocked
Rama: main · Runner de tests: `cargo test --manifest-path services/api/Cargo.toml --test api_generated_documents` con Postgres de pruebas, `node --test apps/portal/tests/*.test.mjs` y `pnpm typecheck` · Delivery: deploy por GitHub Actions
Líneas autoradas estimadas: ~480

## Specs

### S1 — Entrada desde la ficha del cliente

Pedido (literal): "la primera version que hiciste, esa es"

Criterios de aceptación:
- En el directorio, la ficha del cliente ofrece **Generar documento** junto a **Nuevo expediente**. El enlace conserva el cliente en la ruta `/directorio-clientes/[id]/generar`. El portal comprueba acceso y carga los datos de la ficha por la API existente.
- En la ruta, se identifica al cliente, se muestra la empresa emisora activa o se pide elegir una empresa autorizada y se elige el documento. Carta de saldo es el tipo habilitado en esta entrega. Se aprovecha el resolver de plantillas Word compatibles y de empresas disponibles. Si la empresa o plantilla falta o hay una elección ambigua, se explica cómo seguir de forma accesible.
- Se mantienen los componentes Arc, el retorno a la ficha, el comportamiento de cambios sin guardar, `PortalLoading` para la ruta y `LoadingContent` para bloques asíncronos con texto para lectores de pantalla.

Checks: Desde una ficha sintética sin expedientes, abrir Generar documento, comprobar el cliente preseleccionado y que la navegación de regreso y de Nuevo expediente siguen disponibles. Ejecutar `pnpm typecheck` y el lint del portal.
Riesgo: bajo.

### S2 — Carta de saldo con los datos que faltan

Pedido (literal): "por ejemplo, si es la carta de saldo, debe salirme un formulario con los datos que faltan para eso solamente"

Criterios de aceptación:
- Si el cliente ya tiene nombre y cédula válidos, se muestran en un resumen y se precargan en el Word. Si falta la cédula, aparece un control en el formulario. Se solicita la información propia de la carta: referencia del préstamo, fecha de contrato, vehículo, fecha de firma, saldo confirmado y fecha del saldo. Se solicita cualquier dato obligatorio adicional solo si lo requiere la plantilla Word elegida y falta un valor resoluble en los perfiles.
- Se reutilizan el catálogo actual y las funciones de normalización, valores derivados, empresa y preparación Word/PDF que aplican a Carta de saldo. Los controles se fijan para la sesión del formulario para que completar un campo nunca lo quite mientras el operador escribe. No se crea una operación ni se modifican los perfiles del cliente o la empresa con valores ingresados para una carta.
- Los datos requeridos ausentes o inválidos muestran el error junto al campo. El saldo confirmado acepta cero y hasta dos decimales según las reglas actuales. El operador puede abrir una vista previa e iniciar la descarga en Word o PDF. Solo una generación guardada produce una entrada en el historial.

Checks: Con un cliente sintético con cédula, verificar los seis grupos de datos de la carta y la ausencia del control de cédula. Repetir sin cédula, comprobar validación y generar con saldo cero. Comparar el archivo con los valores y el emisor en la vista previa. Ejecutar las pruebas del portal para Carta de saldo y formato de documentos.
Riesgo: alto por la fidelidad del documento contractual y la validación de los datos.

### S3 — Archivo histórico asociado al cliente

Pedido (literal): "osea la idea es seleccionar un cliente y poder generarle un documento especifico"

Criterios de aceptación:
- El historial conserva el archivo, contrato, tipo, empresa emisora y cliente. Se ve en **Documentos individuales** de la ficha y en **Documentos generados** y se puede volver a descargar. Los documentos de expediente conservan su relación con la operación y quedan fuera del filtro de documentos individuales del cliente.
- El contrato amplía el `PUT /api/v1/generated-documents/{id}/artifact` con `client_id` UUID opcional en la metadata multipart, y expone ese dato en las respuestas de historial. Cuando está presente, requiere un cliente existente, empresa emisora autorizada, tipo `carta_saldo`, formato DOCX/PDF y `operation_id` vacío. Se rechaza en el PUT legado sin binario. Usa el ID canónico del cliente de la ficha. `GET /api/v1/generated-documents?client_id={id}` devuelve las entradas individuales del cliente y conserva la paginación y los demás filtros existentes.
- La API conserva las comprobaciones de acceso a contrato, empresa y generación, valida la asociación al insertar y respeta la visibilidad existente del historial. El cliente forma parte de la comparación idempotente. Reintentar la misma petición con el mismo UUID conserva un único documento. Cambiar el cliente con ese UUID devuelve conflicto. Generar de nuevo con un UUID diferente conserva cada carta en el historial.
- La migración agrega la referencia opcional al cliente y un índice para filtrar el historial. Se aplica integridad referencial sin eliminar documentos generados en cascada. Con referencia restrictiva, al intentar eliminar un cliente con documentos individuales, el portal explica que tiene documentos asociados. Las entradas legadas y las de expediente siguen accesibles. El contrato OpenAPI se regenera desde Rust.

Checks: `cargo test --manifest-path services/api/Cargo.toml --test api_generated_documents`. Con cliente sintético sin expedientes, guardar un documento, listar por cliente, consultar detalle y descargar el archivo. Verificar el reintento, el conflicto al cambiar el cliente, el rechazo de asociación inválida, la lista global y la ausencia de operaciones creadas.
Riesgo: alto por la integridad histórica, permisos y concurrencia del guardado.

## Tasks

- [ ] T1 | S3 | Migración, metadata y persistencia, filtro de historial, API OpenAPI y prueba de integración; `services/api/src/modules/generated_documents/`, `services/api/tests/api_generated_documents.rs`, `supabase/migrations/`, `specs/openapi/portal-api.yaml` | gates: pendiente | commit: pendiente | ruta: Implementer/API
- [ ] T2 | S1,S2,S3 | Ficha de cliente, ruta de generación con formulario dinámico, Word/PDF, vista previa e historial filtrado; `apps/portal/app/directorio-clientes/`, `apps/portal/app/contratos/`, cliente HTTP del portal y pruebas focalizadas | gates: pendiente | commit: pendiente | ruta: Implementer/portal. Puede iniciar con el contrato definido en S3 y valida el recorrido integrado después de T1.
- [ ] T3 | S1,S2,S3 | Verificación de aceptación y regresión, y despliegue de los servicios afectados por GitHub Actions con verificación de la URL pública según AGENTS.md | gates: pendiente | commit: pendiente | ruta: Verifier y entrega. Depende de T1 y T2.

## Log

- L1 (pedido verbatim): "dale aplica eso, utiliza subagentes y todas mis subscripciones si hace falta"
- L2 (pedido original): "necesito agregarle una nueva funcionalidad, el cliente me pidio que ahora necesito poder generar un documento particular, por ejemplo ya tenemos todos los clientes cargados, pero no quiero hacer un expediente completo osea no es un expediente nuevo pero tampoco hay un expediente creado, quiero poder generar uno de los documentos, por ejemplo una de las cartas"
- L3 (diseño ratificado): El punto de entrada es la ficha de Clientes. El flujo se apoya en el diseño Arc elegido y entrega Carta de saldo como primer tipo.
- L4 (decisión técnica): Graphify permitió localizar la ficha y el generador. El portal ya genera Word/PDF por plantilla y almacena el binario, pero el tipo de documento está condicionado a una operación. La nueva asociación amplía el mismo historial y permite reusar el motor sin introducir expedientes auxiliares. El contrato HTTP es interno entre el portal y la API, sin una integración bancaria externa que requiera mapeo BIAN.
- L5 (API): La prueba de integración dio RED con 422 al enviar `client_id` antes del cambio. Después pasaron 50 pruebas de clientes, expedientes, historial y contrato OpenAPI en Postgres aislado. La prueba nueva cubre guardado, reintento, descarga, filtro, validaciones, historial y ausencia de expedientes.
- L6 (portal): Pasaron 84 pruebas, la compilación de producción y el lint sin errores. Chrome recorrió la generación y la descarga con datos sintéticos, clientes con y sin cédula, saldo cero, ambas fechas distintas y una plantilla con dirección, notario y testigo. Se comprobaron los valores del DOCX y el PDF real de dos páginas generado con el renderizador local. Se verificó el aviso al salir con cambios. AccessLint no encontró infracciones en el HTML renderizado del formulario.
- L7 (publicación pendiente): `ub-gates --changed` reportó `crapper FAIL` y `dryer FAIL`. El duplicado nuevo entre esqueletos se eliminó, quedan duplicados del repositorio Rust. La ejecución larga de `mutator` se interrumpió después de detectar código sin cobertura (`ERROR`). Una ejecución enfocada de `mutator --use-existing-coverage` confirmó 111 sitios sin cobertura en los componentes nuevos. No se publicó en DEV ni en producción.
- L8 (Open Graph antes de publicar): Los dominios `yzycontracts.yzylabs.dev` y `yzycontracts.yzylabs.com` obtuvieron 92/100 en OpenGraph.to. Las observaciones vigentes son de tipo TIP.

- L9 (alcance de publicación): Randy pidió publicar en DEV. Se usa el pipeline de main y la aprobación de producción queda pendiente.

- L10 (ampliación solicitada): «deben salirme todos los documentos no solo la carta de saldo». La pantalla usa las categorías de Expedientes y ofrece los 18 tipos del catálogo Word. La Solicitud de préstamo aparece con un acceso a Expedientes porque su plantilla oficial depende de la solicitud registrada. El formulario individual se basa en los campos de la plantilla seleccionada; los datos de saldo se piden exclusivamente en Carta de saldo. La migración amplía el historial de documentos individuales sin modificar la migración que ya corrió.
- L11 (verificación de la ampliación): Pasaron la comprobación de tipos, 84 pruebas del portal y 26 pruebas de integración Rust. La prueba de historial cubre Carta de saldo, Entrega de documentos, exclusión de operación y rechazo de un tipo desconocido.
