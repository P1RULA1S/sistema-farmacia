export const PERMISSIONS_CATALOG = [
  {
    module: 'Dashboard',
    items: [
      { key: 'dashboard:view', label: 'Ver resumen y alertas en tiempo real' },
    ],
  },
  {
    module: 'Inventario y Lotes',
    items: [
      { key: 'inventory:view', label: 'Consultar inventario y lotes por orden de llegada' },
      { key: 'inventory:create', label: 'Registrar ingresos a farmacia' },
      { key: 'inventory:edit', label: 'Editar datos de medicamentos' },
      { key: 'inventory:import', label: 'Carga masiva desde Excel / CSV' },
      { key: 'inventory:export', label: 'Exportar matriz Excel de inventario' },
    ],
  },
  {
    module: 'Kardex y GPR',
    items: [
      { key: 'kardex:view', label: 'Consultar Kardex mensual' },
      { key: 'kardex:export', label: 'Exportar matriz Kardex / GPR' },
    ],
  },
  {
    module: 'Recetas y Prescripción',
    items: [
      { key: 'prescriptions:view', label: 'Ver bandeja o historial de recetas' },
      { key: 'prescriptions:create', label: 'Crear recetas médicas' },
      { key: 'prescriptions:validate', label: 'Verificar disponibilidad física en farmacia' },
      { key: 'prescriptions:dispatch', label: 'Entregar recetas por orden de llegada' },
      { key: 'prescriptions:pdf', label: 'Ver y descargar PDF oficial de receta' },
    ],
  },
  {
    module: 'Ventanilla y Cierre',
    items: [
      { key: 'dispense:view', label: 'Ver cierres y egresos del día' },
      { key: 'dispense:close', label: 'Imprimir acta de cierre diario' },
    ],
  },
  {
    module: 'Conteo Físico',
    items: [
      { key: 'count:view', label: 'Consultar conteos físicos' },
      { key: 'count:create', label: 'Registrar ajustes por conteo físico' },
    ],
  },
  {
    module: 'Bodega',
    items: [
      { key: 'warehouse:receive', label: 'Recibir ingresos en bodega' },
      { key: 'warehouse:transfer', label: 'Trasladar stock de bodega a farmacia' },
      { key: 'warehouse:issue', label: 'Registrar egresos desde bodega' },
    ],
  },
  {
    module: 'Auditoría y Administración',
    items: [
      { key: 'audit:view', label: 'Consultar registro de auditoría' },
      { key: 'users:view', label: 'Listar usuarios del establecimiento' },
      { key: 'users:manage', label: 'Crear y editar usuarios' },
      { key: 'roles:view', label: 'Consultar roles y permisos' },
      { key: 'roles:manage', label: 'Crear y modificar roles y permisos' },
    ],
  },
];

export const ALL_PERMISSION_KEYS = PERMISSIONS_CATALOG.flatMap((group) => group.items.map((item) => item.key));

export const DEFAULT_ROLES = [
  {
    code: 'ADMIN',
    name: 'Administrador',
    description: 'Control total del sistema, usuarios, roles, farmacia, bodega y reportes globales',
    isSystem: true,
    permissions: [...ALL_PERMISSION_KEYS],
  },
  {
    code: 'JEFE_FARMACIA',
    name: 'Jefe de Farmacia',
    description: 'Supervisión integral de farmacia, bodega, importaciones, Kardex, recetas y auditoría',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'inventory:view', 'inventory:create', 'inventory:edit', 'inventory:import', 'inventory:export',
      'kardex:view', 'kardex:export',
      'prescriptions:view', 'prescriptions:validate', 'prescriptions:dispatch', 'prescriptions:pdf',
      'dispense:view', 'dispense:close',
      'count:view', 'count:create',
      'warehouse:receive', 'warehouse:transfer', 'warehouse:issue',
      'audit:view',
    ],
  },
  {
    code: 'MEDICO',
    name: 'Médico / Prescriptor',
    description: 'Creación de recetas médicas ambulatorias y consulta de sus recetas emitidas',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'prescriptions:view', 'prescriptions:create', 'prescriptions:pdf',
    ],
  },
  {
    code: 'VENTANILLA',
    name: 'Ventanilla / Farmacia',
    description: 'Verificación física en farmacia, despacho por orden de llegada, ingresos, importación Excel y conteo físico',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'inventory:view', 'inventory:create', 'inventory:import',
      'prescriptions:view', 'prescriptions:validate', 'prescriptions:dispatch', 'prescriptions:pdf',
      'dispense:view', 'dispense:close',
      'count:view', 'count:create',
      'warehouse:transfer',
    ],
  },
  {
    code: 'BODEGA',
    name: 'Bodega',
    description: 'Recepción en bodega, traslados hacia farmacia, egresos de bodega e inventario',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'inventory:view', 'inventory:create', 'inventory:import', 'inventory:export',
      'kardex:view', 'kardex:export',
      'warehouse:receive', 'warehouse:transfer', 'warehouse:issue',
      'count:view',
    ],
  },
];

export function parsePermissions(jsonStr) {
  if (Array.isArray(jsonStr)) return jsonStr;
  try {
    const parsed = JSON.parse(String(jsonStr || '[]'));
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}
