# Agregar y habilitar usuarios desde Administración

Estado: in-progress
Rama: codex/admin-user-registration
Runner de tests: `cargo test --manifest-path services/api/Cargo.toml --test api_access`, `pnpm typecheck`
Delivery: pipeline de main

## Specs

### S1 — Agregar desde Usuarios

Pedido: “necesito poder agregar usuario y habilitarlos”

- Administración → Usuarios incluye **Agregar usuario** con correo requerido, nombre opcional y acceso habilitable al guardar. Usa los componentes Arc y el diseño del panel actual.
- El listado muestra el registro de inmediato, permite habilitarlo o deshabilitarlo y distingue a la persona que aún debe iniciar sesión. La administración de facturación sigue disponible para usuarios con cuenta vinculada.
- La API existente valida que quien agrega o cambia el acceso es superadministrador. El alta por correo exacto, normalizado con espacios externos y mayúsculas, no duplica usuarios y no puede agregar al superadministrador.

Riesgo alto por cambio del contrato administrativo. Checks del alta, listado, duplicados y cambios de acceso.

### S2 — Aplicar el permiso en el primer acceso

Pedido: “necesito poder agregar usuario y habilitarlos”

- El permiso inicial se guarda en YZY Contracts. Se vincula a la cuenta local solo cuando inicia sesión con el mismo correo confirmado por Supabase y firmado en el token.
- La vinculación y el alta simultáneas mantienen un solo registro. El permiso inicial no altera una suspensión posterior, los permisos de facturación, la inscripción normal de una persona no registrada, ni la política de acceso a DEV.
- La migración funciona en ambos esquemas y mantiene el acceso de la tabla limitado al rol de la API.

Riesgo alto por acceso y concurrencia. Checks de primer inicio, correo sin verificar y deshabilitación.

## Tasks

- [ ] T1 | S1,S2 | API, migración, OpenAPI y tests de acceso | gates ejecutados, ver L4 | Luffy
- [ ] T2 | S1 | Panel de Usuarios | gates ejecutados, ver L4 | Luffy
- [ ] T3 | S1,S2 | Verificación independiente y publicación | gates pendientes | Lucci y Oda

## Log

- L1 “necesito poder agregar usuario y habilitarlos”
- L2 El registro local evita instalar una credencial con acceso al proveedor de identidad compartido. El portal lo vincula al comprobar el correo confirmado.
- L3 T2 portal: botón Agregar usuario + diálogo (`createAdminUser`, `setRegistrationAccess`), listado con overlay, `LoadingContent`/skeleton, preregistrado vs invitado legacy; `pnpm typecheck` + `pnpm lint` OK; `node --test tests/admin-users.test.mjs` 16/16; ub-gates PASS en módulos extraídos. Depende de T1 para API en vivo.
- L4 Se simplificó el listado para consultar el correo creado con la paginación normal. La API conserva el flujo de cuentas existentes y resuelve el alta y la vinculación con un bloqueo por correo y esquema. Pasaron 32 pruebas de API, OpenAPI y DEV, además de compilación y comprobación TypeScript del portal. La revisión independiente confirmó los permisos de la migración y la vinculación concurrente en ambos esquemas. En la corrida global de ub-gates, dryer pasó y crapper y mutator reportaron funciones y sitios sin cobertura.
