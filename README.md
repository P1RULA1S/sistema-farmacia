# Sistema de Farmacia MSP

Aplicación web de gestión de farmacia y bodega con React, Vite, Tailwind CSS, Express y SQLite mediante Prisma. Incluye acceso JWT por perfiles, catálogo con saldos por ubicación, registro auditado de movimientos, kardex, conteo físico, administración de usuarios e importación/exportación `.xlsx`.

## Requisitos

- Node.js 20.19+ o 22.12+
- npm

## Inicio local

Desde esta carpeta:

```powershell
Copy-Item .env.example .env
npm install
npm run db:setup
npm run dev
```

La aplicación web estará en `http://localhost:5173` y la API en `http://localhost:3001`. `db:setup` crea el esquema SQLite local y carga los usuarios de prueba y el catálogo inicial.

### Cuentas de prueba

| Usuario | Perfil | Contraseña |
| --- | --- | --- |
| `admin` | Administrador | `Msp2026!` |
| `jefe` | Jefe de Farmacia | `Msp2026!` |
| `ventanilla` | Ventanilla | `Msp2026!` |
| `medico` | Médico emisor de recetas | `Msp2026!` |

Las cuentas son únicamente para desarrollo. Antes de publicar el sistema, cambia las contraseñas, sustituye `JWT_SECRET` por un secreto aleatorio largo y configura la base de datos, CORS y HTTPS de acuerdo con la infraestructura institucional.

## Importar y exportar

La primera hoja del `.xlsx` de importación debe incluir `descripcion`, `forma_farmaceutica`, `concentracion`, `presentacion`, `lote`, `fecha_caducidad`, `stock_minimo`, `Saldo farmacia` y `Saldo bodega`. También se aceptan nombres de encabezado equivalentes en español mostrados por la interfaz. La exportación genera una hoja `Kardex y GPR` con saldos consolidados y consumos del mes seleccionado.

## Perfiles

- **ADMIN:** inventario, kardex, movimientos, conteos, usuarios, auditoría de movimientos y reportes.
- **JEFE_FARMACIA:** supervisión de inventario, kardex, movimientos, conteos e informes.
- **VENTANILLA:** bandeja de recetas médicas pendientes, consulta de PDF, despacho con descuento automático de stock, ingresos y conteos. No puede emitir recetas ni registrar egresos directos.
- **MEDICO:** emisión y consulta de sus propias recetas pendientes, vinculadas a su establecimiento y perfil profesional. El PDF generado incluye el registro profesional y espacios de firma y sello, sin membrete ni logotipo institucional.

Las recetas se guardan como `PENDING` al ser emitidas y no afectan las existencias hasta que Farmacia las despacha; entonces cambian a `DISPATCHED`, se registran los movimientos auditables y se descuenta el stock en una transacción. Cada usuario, medicamento y receta queda asociado a la unidad de salud mediante la relación `Facility`.

Las contraseñas se almacenan con bcrypt; los endpoints requieren un JWT vigente y autorizan acciones según el rol. Cada movimiento de existencias, despacho de receta y alta de usuario genera una entrada de auditoría. La información de pacientes debe manejarse conforme a las políticas institucionales de privacidad y protección de datos.
