import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Boxes,
  Building2, CalendarDays, Check, ChevronDown, ClipboardCheck, ClipboardList, Edit3, FileDown,
  FileSpreadsheet, FileText, HeartPulse, LayoutDashboard, Layers, LogOut, Menu, Package, Plus, Printer,
  RefreshCw, Search, ShieldCheck, Stethoscope, Upload, Users, X,
} from 'lucide-react';
import { calculateAgeYearsMonths, numberToSpanishWords } from './utils/prescriptionHelpers.js';
import { extractSheetPreview, loadSpreadsheetFile } from './utils/excelImport.js';

const quickRoles = [
  { id: 'ADMIN', title: 'Administrador', description: 'Control total, roles y reportes', icon: ShieldCheck, username: 'admin' },
  { id: 'JEFE_FARMACIA', title: 'Jefe de Farmacia', description: 'Supervisión de farmacia y bodega', icon: ClipboardCheck, username: 'jefe' },
  { id: 'VENTANILLA', title: 'Ventanilla', description: 'Verificación física, despacho y conteo', icon: Stethoscope, username: 'ventanilla' },
  { id: 'MEDICO', title: 'Médico', description: 'Crear recetas para sus pacientes', icon: FileText, username: 'medico' },
  { id: 'BODEGA', title: 'Bodega', description: 'Ingresos y traslados a farmacia', icon: Boxes, username: 'bodega' },
];

const navItems = [
  { id: 'dashboard', label: 'Resumen', icon: LayoutDashboard, perms: ['dashboard:view'] },
  { id: 'inventory', label: 'Inventario', icon: Package, perms: ['inventory:view'] },
  { id: 'kardex', label: 'Kardex mensual', icon: ClipboardList, perms: ['kardex:view'] },
  { id: 'prescriptions', label: 'Recetas', icon: FileText, perms: ['prescriptions:view', 'prescriptions:create', 'prescriptions:validate'] },
  { id: 'dispense', label: 'Ventanilla', icon: ArrowUpFromLine, perms: ['dispense:view'] },
  { id: 'count', label: 'Conteo físico', icon: ClipboardCheck, perms: ['count:view'] },
  { id: 'audit', label: 'Auditoría', icon: Activity, perms: ['audit:view'] },
  { id: 'users', label: 'Usuarios y roles', icon: Users, perms: ['users:view', 'users:manage', 'roles:view', 'roles:manage'] },
];

const SCHEDULE_OPTIONS = ['Mañana', 'Medio día', 'Tarde', 'Noche'];

const dateOnly = (value) => (value ? new Date(value).toLocaleDateString('es-EC', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Sin fecha');
const dateTimeShort = (value) => (value ? new Date(value).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const number = (value) => new Intl.NumberFormat('es-EC').format(value || 0);
const normalizeSearch = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const greetingByHour = () => {
  const h = new Date().getHours();
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
};
const localDateInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const localDateTimeInput = () => {
  const d = new Date();
  return `${localDateInput()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const emptyPrescription = () => ({
  establishment: 'Centro de Salud',
  prescribedAt: localDateInput(),
  recipeNo: '',
  validityDays: 3,
  patientName: '',
  documentId: '',
  sex: 'F',
  medicalRecord: '',
  diseaseState: 'Agudo',
  birthDate: '',
  age: '',
  cie10: '',
  weightKg: '',
  heightCm: '',
  hasAllergies: 'NO',
  allergies: '',
  warnings: '',
  shift: 'CE',
  items: [{ medicineId: '', dose: '', frequencyHours: '8', durationDays: 1, route: 'Oral', quantity: 1, quantityWords: 'uno', schedule: 'Mañana' }],
});

async function api(path, token, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.error || 'No se pudo completar la operación.');
  return body;
}

function userHasAnyPerm(user, perms = []) {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  if (!perms.length) return true;
  const set = new Set(user.permissions || []);
  return perms.some((p) => set.has(p));
}

function HealthSystemLogo({ className = '' }) {
  return (
    <div className={`health-system-logo ${className}`} role="img" aria-label="Logo institucional">
      <span className="health-system-mark"><HeartPulse size={34} strokeWidth={2.3} /></span>
    </div>
  );
}

function MedicineCombobox({
  medicines,
  value,
  onChange,
  label = 'Medicamento',
  placeholder = 'Escribe para buscar medicamento…',
  showWarehouse = false,
  required = true,
}) {
  const selected = useMemo(
    () => medicines.find((m) => String(m.id) === String(value)) || null,
    [medicines, value],
  );
  const formatMed = (m) => (m ? [m.descripcion, m.forma_farmaceutica, m.concentracion].filter(Boolean).join(' · ') : '');

  const [open, setOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [inputText, setInputText] = useState(() => formatMed(selected));

  useEffect(() => {
    if (!open) {
      setInputText(formatMed(selected));
    }
  }, [selected, open]);

  const filtered = useMemo(() => {
    const term = isFiltering ? normalizeSearch(inputText.trim()) : '';
    if (!term) return medicines.slice(0, 40);
    const starts = [];
    const contains = [];
    for (const m of medicines) {
      const desc = normalizeSearch(m.descripcion);
      const haystack = normalizeSearch(`${m.descripcion} ${m.forma_farmaceutica} ${m.concentracion} ${m.lote}`);
      if (desc.startsWith(term)) starts.push(m);
      else if (haystack.includes(term)) contains.push(m);
      if (starts.length + contains.length >= 40) break;
    }
    return [...starts, ...contains].slice(0, 40);
  }, [medicines, inputText, isFiltering]);

  const stockLabel = (m) => {
    if (showWarehouse) return `Farm: ${number(m.pharmacyStock)} / Bod: ${number(m.warehouseStock)}`;
    if (m.pharmacyStock !== undefined) return `Saldo: ${number(m.pharmacyStock)}`;
    return m.inStock === false ? 'Sin stock' : 'Disponible';
  };

  return (
    <div className="cie-picker-wrap">
      <label>{label}
        <input
          required={required}
          value={inputText}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={(e) => {
            setOpen(true);
            setIsFiltering(false);
            e.target.select();
          }}
          onBlur={() => {
            setOpen(false);
            setIsFiltering(false);
            setInputText(formatMed(selected));
          }}
          onChange={(e) => {
            const val = e.target.value;
            setInputText(val);
            setIsFiltering(true);
            setOpen(true);
            if (!val.trim()) onChange('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter' && open && filtered.length > 0) {
              e.preventDefault();
              const first = filtered[0];
              onChange(String(first.id));
              setInputText(formatMed(first));
              setIsFiltering(false);
              setOpen(false);
            }
          }}
        />
      </label>
      {open && (
        <div className="cie-dropdown" role="listbox">
          {filtered.length > 0 ? filtered.map((m) => (
            <button
              type="button"
              key={m.id}
              className="cie-option med-option"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(String(m.id));
                setInputText(formatMed(m));
                setIsFiltering(false);
                setOpen(false);
              }}
            >
              <span className="med-option-main">
                <b>{m.descripcion}</b>
                <small>{[m.forma_farmaceutica, m.concentracion].filter(Boolean).join(' · ') || 'Sin detalle'}</small>
              </span>
              <span className={`med-option-stock ${m.inStock === false || m.pharmacyStock === 0 ? 'out' : ''}`}>
                {stockLabel(m)}
              </span>
            </button>
          )) : (
            <div className="med-empty">No se encontraron medicamentos con ese criterio</div>
          )}
        </div>
      )}
    </div>
  );
}

function Login({ onLogin }) {
  const [selected, setSelected] = useState('ADMIN');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('Msp2026!');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectRole = (role) => {
    setSelected(role.id);
    setUsername(role.username);
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await api('/auth/login', null, { method: 'POST', body: JSON.stringify({ username, password }) });
      onLogin(result);
    } catch (reason) {
      setError(reason.message === 'Failed to fetch' ? 'No se pudo conectar con el servidor del centro de salud. Verifica que el sistema esté encendido.' : reason.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-side">
        <div className="login-identity">
          <HealthSystemLogo className="login-health-system-logo" />
        </div>
        <div className="login-message">
          <span className="eyebrow light-eyebrow">PLATAFORMA DE GESTIÓN CLÍNICA</span>
          <h1>Un sistema.<br /><em>Un mejor cuidado.</em></h1>
          <p>Gestión confiable de medicamentos, farmacia y bodega para cada establecimiento de salud.</p>
          <div className="identity-placeholders">
            <div className="identity-placeholder">
              <Building2 size={20} />
              <span><b>Establecimiento de salud</b><small>Configurable por unidad médica</small></span>
            </div>
          </div>
        </div>
        <div className="login-side-foot"><span>PLATAFORMA DE GESTIÓN FARMACÉUTICA</span><span>VERSIÓN 2.0</span></div>
      </div>
      <section className="login-form-wrap">
        <div className="login-form">
          <div className="mobile-login-brand"><HealthSystemLogo className="mobile-health-system-logo" /></div>
          <span className="eyebrow">ACCESO INSTITUCIONAL</span>
          <h2>Sistema de Farmacia</h2>
          <p className="login-intro">Selecciona tu perfil o ingresa tus credenciales.</p>
          <div className="role-picker" aria-label="Selecciona tu perfil">
            {quickRoles.map((role) => {
              const Icon = role.icon;
              return (
                <button type="button" className={`role-option ${selected === role.id ? 'selected' : ''}`} key={role.id} onClick={() => selectRole(role)}>
                  <span className="role-icon"><Icon size={18} /></span>
                  <span className="role-copy"><b>{role.title}</b><small>{role.description}</small></span>
                  <span className="role-radio">{selected === role.id && <Check size={12} />}</span>
                </button>
              );
            })}
          </div>
          <form onSubmit={submit} className="login-fields">
            <label>Usuario institucional<input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
            <label>Contraseña<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <button type="submit" className="primary-button login-submit" disabled={busy}>{busy ? 'Validando acceso…' : 'Ingresar al sistema'}<ArrowUpFromLine size={16} /></button>
          </form>
          <div className="demo-access"><ShieldCheck size={15} /><span>Acceso de demostración</span><b>Contraseña: Msp2026!</b></div>
          <p className="login-legal">Los accesos son de prueba. Cambia las credenciales antes de desplegar en producción.</p>
        </div>
      </section>
    </main>
  );
}

function StatCard({ title, value, note, icon: Icon, tone, onClick }) {
  return (
    <article className={`stat-card stat-${tone} ${onClick ? 'stat-clickable' : ''}`} onClick={onClick}>
      <div className="stat-top"><span>{title}</span><span className="stat-icon"><Icon size={18} /></span></div>
      <strong>{value}</strong><small>{note}</small>
    </article>
  );
}

function App() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('msp-session') || 'null'); } catch { return null; }
  });
  const [page, setPage] = useState('dashboard');
  const [medicines, setMedicines] = useState([]);
  const [movements, setMovements] = useState([]);
  const [prescriptions, setPrescriptions] = useState([]);
  const [audits, setAudits] = useState([]);
  const [dashboard, setDashboard] = useState({
    lowStock: 0, expiring: 0, recipesToday: 0, discrepancies: 0,
    pendingPrescriptionsCount: 0, verifiedPrescriptionsCount: 0, dispatchedTodayCount: 0,
    totalMedicines: 0, totalPharmacyStock: 0, totalWarehouseStock: 0,
    receiptsToday: 0, dispensedToday: 0, byShift: [], activePrescriptions: [], recentMovements: [],
  });
  const [users, setUsers] = useState([]);
  const [rolesList, setRolesList] = useState([]);
  const [permissionsCatalog, setPermissionsCatalog] = useState([]);
  const [query, setQuery] = useState('');
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [modal, setModal] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [mobileNav, setMobileNav] = useState(false);

  // Movimientos & FIFO
  const [movementForm, setMovementForm] = useState({
    medicineId: '', type: 'RECEIPT', quantity: '1', shift: 'CE', notes: '', recipeNo: '',
    lotNumber: '', expiryDate: '', receivedAt: localDateTimeInput(),
  });
  const [batchesModalData, setBatchesModalData] = useState(null);

  // Usuarios & Roles
  const [userForm, setUserForm] = useState({
    id: null, name: '', username: '', password: '', role: 'VENTANILLA', professionalRegistry: '', active: true,
  });
  const [roleForm, setRoleForm] = useState({
    id: null, code: '', name: '', description: '', permissions: [], active: true, isSystem: false,
  });

  // Receta (Doctor) + CIE-10 + Autocompletado
  const [prescriptionForm, setPrescriptionForm] = useState(emptyPrescription);
  const [medicalRecordManual, setMedicalRecordManual] = useState(false);
  const [cieQuery, setCieQuery] = useState('');
  const [cieResults, setCieResults] = useState([]);
  const [cieOpen, setCieOpen] = useState(false);

  // Ventanilla (verificación física + entrega FIFO)
  const [activePrescriptionDetail, setActivePrescriptionDetail] = useState(null);
  const [verifyChecks, setVerifyChecks] = useState({});
  const [verifyNotes, setVerifyNotes] = useState('');

  // Importación Excel
  const [importState, setImportState] = useState(null);

  // PDF
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfMeta, setPdfMeta] = useState({
    title: 'Receta para Atención Ambulatoria (PDF)',
    subtitle: 'Formato oficial generado desde los datos validados de la receta.',
    downloadName: 'receta-ambulatoria.pdf',
  });

  const token = session?.token;
  const user = session?.user;

  const handleLogout = useCallback(() => {
    localStorage.removeItem('msp-session');
    setSession(null);
    setMedicines([]);
    setMovements([]);
    setPrescriptions([]);
  }, []);

  const loadData = useCallback(async () => {
    if (!token || !user) return;
    setError('');
    try {
      const canMoves = userHasAnyPerm(user, ['inventory:view', 'kardex:view', 'dispense:view']);
      const canMed = userHasAnyPerm(user, ['inventory:view', 'prescriptions:create', 'prescriptions:view']);
      const canPresc = userHasAnyPerm(user, ['prescriptions:view', 'prescriptions:create', 'prescriptions:validate']);
      const [medList, moveList, summary, prescList] = await Promise.all([
        canMed ? api('/medicines', token) : Promise.resolve([]),
        canMoves ? api('/movements?since=' + new Date(`${month}-01T00:00:00`).toISOString(), token) : Promise.resolve([]),
        api('/dashboard', token),
        canPresc ? api('/prescriptions', token) : Promise.resolve([]),
      ]);
      setMedicines(medList);
      setMovements(moveList);
      setDashboard(summary);
      setPrescriptions(prescList);

      if (userHasAnyPerm(user, ['users:view', 'users:manage'])) {
        setUsers(await api('/users', token));
      }
      if (userHasAnyPerm(user, ['roles:view', 'roles:manage', 'users:manage'])) {
        const rolesData = await api('/roles', token);
        setRolesList(rolesData.roles || []);
        setPermissionsCatalog(rolesData.permissionsCatalog || []);
      }
      if (userHasAnyPerm(user, ['audit:view'])) {
        setAudits(await api('/audit', token));
      }
    } catch (reason) {
      setError(reason.message);
      if (reason.message.includes('Sesión')) handleLogout();
    }
  }, [token, user, month, handleLogout]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => {
    if (!token) return undefined;
    const timer = window.setInterval(loadData, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') loadData(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadData, token]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Búsqueda CIE-10 en vivo contra tb_cie10.csv
  useEffect(() => {
    if (!token || modal !== 'prescription') return undefined;
    const term = cieQuery.trim();
    const timer = window.setTimeout(async () => {
      try {
        const data = await api(`/cie10?q=${encodeURIComponent(term)}&limit=40`, token);
        setCieResults(data.results || []);
      } catch {
        setCieResults([]);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [cieQuery, token, modal]);

  const handleLogin = (result) => {
    localStorage.setItem('msp-session', JSON.stringify(result));
    setSession(result);
    setPage('dashboard');
  };

  const visibleNav = navItems.filter((item) => userHasAnyPerm(user, item.perms));
  const activeNav = visibleNav.find((item) => item.id === page) || visibleNav[0];
  const canCreatePrescription = userHasAnyPerm(user, ['prescriptions:create']);
  const canValidatePrescription = userHasAnyPerm(user, ['prescriptions:validate', 'prescriptions:dispatch']);
  const activeNavLabel = activeNav?.id === 'prescriptions'
    ? (canCreatePrescription && !canValidatePrescription ? 'Crear receta' : 'Bandeja de recetas')
    : activeNav?.label || 'Resumen';

  const filteredMedicines = useMemo(() => {
    const term = normalizeSearch(query.trim());
    if (!term) return medicines;
    return medicines.filter((item) =>
      normalizeSearch(`${item.descripcion} ${item.forma_farmaceutica} ${item.concentracion} ${item.lote}`).includes(term));
  }, [medicines, query]);

  const currentMonthMovements = useMemo(() => movements.filter((item) => {
    const date = new Date(item.createdAt);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` === month;
  }), [movements, month]);

  const movementTotals = useMemo(() => {
    const totals = new Map();
    for (const medicine of medicines) {
      totals.set(medicine.id, { ce: 0, e: 0, night: 0, receipts: 0, other: 0 });
    }
    for (const item of currentMonthMovements) {
      const values = totals.get(item.medicineId);
      if (!values) continue;
      if (item.type === 'DISPENSING') {
        if (item.shift === 'CE') values.ce += item.quantity;
        else if (item.shift === 'E') values.e += item.quantity;
        else if (item.shift === 'NOCHE') values.night += item.quantity;
        else values.other += item.quantity;
      }
      if (item.type === 'RECEIPT' || item.type === 'WAREHOUSE_TO_PHARMACY') values.receipts += item.quantity;
    }
    return totals;
  }, [currentMonthMovements, medicines]);

  const todayStr = new Date().toDateString();
  const todayMovements = movements.filter((item) => new Date(item.createdAt).toDateString() === todayStr);
  const shiftData = ['CE', 'E', 'NOCHE'].map((shift) => ({
    shift,
    amount: todayMovements.filter((item) => item.type === 'DISPENSING' && item.shift === shift).reduce((sum, item) => sum + item.quantity, 0),
  }));
  const dayMax = Math.max(1, ...shiftData.map((item) => item.amount));

  // Movimientos & Lotes FIFO
  const openMovement = (type = 'RECEIPT', medicineId = '') => {
    setError('');
    const chosenId = medicineId || medicines[0]?.id || '';
    const med = medicines.find((m) => m.id === Number(chosenId));
    setMovementForm({
      medicineId: chosenId,
      type,
      quantity: '1',
      shift: 'CE',
      notes: '',
      recipeNo: '',
      lotNumber: med?.lote || `LOT-${Date.now().toString().slice(-5)}`,
      expiryDate: med?.fecha_caducidad ? String(med.fecha_caducidad).slice(0, 10) : '',
      receivedAt: localDateTimeInput(),
    });
    setModal('movement');
  };

  const createMovement = async (event) => {
    event.preventDefault();
    if (!Number(movementForm.medicineId)) {
      setError('Selecciona un medicamento válido de la lista.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/movements', token, {
        method: 'POST',
        body: JSON.stringify({
          ...movementForm,
          medicineId: Number(movementForm.medicineId),
          quantity: Number(movementForm.quantity),
          receivedAt: movementForm.receivedAt ? new Date(movementForm.receivedAt).toISOString() : undefined,
          expiryDate: movementForm.expiryDate ? `${movementForm.expiryDate}T00:00:00.000Z` : null,
        }),
      });
      setModal('');
      setNotice('Ingreso registrado correctamente por orden de llegada.');
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const openBatchesModal = async (medicine) => {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/medicines/${medicine.id}/batches`, token);
      setBatchesModalData(data);
      setModal('batches');
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  // Doctor: Crear receta
  const openNewPrescriptionModal = async () => {
    const form = emptyPrescription();
    form.establishment = user.establishment || 'Centro de Salud';
    form.prescriberName = user.name;
    form.professionalRegistry = user.professionalRegistry || '';
    form.items[0].medicineId = medicines[0]?.id || '';
    setPrescriptionForm(form);
    setMedicalRecordManual(false);
    setCieQuery('');
    setCieOpen(false);
    setError('');
    setModal('prescription');
    try {
      const next = await api('/prescriptions/next-number', token);
      if (next?.nextRecipeNo) {
        setPrescriptionForm((current) => ({ ...current, recipeNo: current.recipeNo || next.nextRecipeNo }));
      }
    } catch {
      // Si falla la consulta previa, el servidor asignará el correlativo al guardar
    }
  };

  const handleDocumentIdChange = (value) => {
    setPrescriptionForm((current) => ({
      ...current,
      documentId: value,
      medicalRecord: medicalRecordManual ? current.medicalRecord : value,
    }));
  };

  const handleBirthDateChange = (value) => {
    const ageInfo = calculateAgeYearsMonths(value);
    setPrescriptionForm((current) => ({
      ...current,
      birthDate: value,
      age: ageInfo ? ageInfo.label : current.age,
    }));
  };

  const updatePrescriptionItem = (index, field, value) => {
    setPrescriptionForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const next = { ...item, [field]: value };
        if (field === 'quantity') {
          const words = numberToSpanishWords(value);
          if (words) next.quantityWords = words;
        }
        return next;
      }),
    }));
  };

  const toggleItemSchedule = (index, slot) => {
    setPrescriptionForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const activeSlots = String(item.schedule || '').split(',').map((s) => s.trim()).filter(Boolean);
        const exists = activeSlots.includes(slot);
        const updatedSlots = exists ? activeSlots.filter((s) => s !== slot) : [...activeSlots, slot];
        return { ...item, schedule: updatedSlots.join(', ') };
      }),
    }));
  };

  const createPrescription = async (event) => {
    event.preventDefault();
    if (prescriptionForm.items.some((it) => !Number(it.medicineId))) {
      setError('Selecciona un medicamento válido de la lista en cada ítem.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const created = await api('/prescriptions', token, {
        method: 'POST',
        body: JSON.stringify({
          ...prescriptionForm,
          validityDays: Number(prescriptionForm.validityDays || 3),
          weightKg: prescriptionForm.weightKg === '' ? null : Number(prescriptionForm.weightKg),
          heightCm: prescriptionForm.heightCm === '' ? null : Number(prescriptionForm.heightCm),
          items: prescriptionForm.items.map((item) => ({
            ...item,
            medicineId: Number(item.medicineId),
            durationDays: Number(item.durationDays),
            quantity: Number(item.quantity),
          })),
        }),
      });
      setModal('');
      setNotice(`Receta Nro. ${created.recipeNo} creada; enviada a Farmacia para verificación física.`);
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  // Ventanilla: Verificación física + Despacho FIFO
  const openVentanillaModal = async (prescription) => {
    setBusy(true);
    setError('');
    try {
      const detail = await api(`/prescriptions/${prescription.id}`, token);
      setActivePrescriptionDetail(detail);
      const initialChecks = {};
      for (const item of detail.items) {
        initialChecks[item.id] = {
          physicalVerified: Boolean(item.physicalVerified),
          verifiedQuantity: item.verifiedQuantity ?? item.quantity,
        };
      }
      setVerifyChecks(initialChecks);
      setVerifyNotes(detail.verificationNotes || '');
      setModal('ventanilla');
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const confirmPhysicalVerification = async (event) => {
    event.preventDefault();
    if (!activePrescriptionDetail) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        notes: verifyNotes,
        items: activePrescriptionDetail.items.map((item) => ({
          itemId: item.id,
          physicalVerified: Boolean(verifyChecks[item.id]?.physicalVerified),
          verifiedQuantity: Number(verifyChecks[item.id]?.verifiedQuantity ?? item.quantity),
        })),
      };
      const updated = await api(`/prescriptions/${activePrescriptionDetail.id}/verify`, token, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const refreshed = await api(`/prescriptions/${updated.id}`, token);
      setActivePrescriptionDetail(refreshed);
      setNotice(`Verificación física confirmada para ${updated.recipeNo}. Ya puedes proceder con la entrega.`);
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const dispatchVerifiedPrescription = async () => {
    if (!activePrescriptionDetail) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api(`/prescriptions/${activePrescriptionDetail.id}/dispatch`, token, { method: 'POST' });
      setModal('');
      setActivePrescriptionDetail(null);
      setNotice(`Receta ${updated.recipeNo} entregada y descontada del inventario por orden de llegada.`);
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const openPrescriptionDirectFromDashboard = async (prescription) => {
    setPage('prescriptions');
    if (canValidatePrescription && prescription.status !== 'DISPATCHED') {
      await openVentanillaModal(prescription);
    } else {
      await openPrescriptionPdf(prescription);
    }
  };

  const openPrescriptionPdf = async (prescription) => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/prescriptions/${prescription.id}/pdf`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || 'No se pudo obtener el PDF.');
      }
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(URL.createObjectURL(await response.blob()));
      setPdfMeta({
        title: `Receta Nro. ${prescription.recipeNo} (PDF)`,
        subtitle: 'Formato oficial para atención ambulatoria.',
        downloadName: `receta-${prescription.recipeNo}.pdf`,
      });
      setModal('pdf');
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const openClosurePdf = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/closure/pdf', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || 'No se pudo generar el acta de cierre diario.');
      }
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(URL.createObjectURL(await response.blob()));
      setPdfMeta({
        title: 'Acta de Cierre Diario de Farmacia (PDF)',
        subtitle: 'Documento oficial con ingresos, despachos por turno y firmas de conformidad.',
        downloadName: `acta-cierre-diario-${localDateInput()}.pdf`,
      });
      setModal('pdf');
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const closePrescriptionPdf = () => {
    setModal('');
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    setPdfUrl('');
  };

  // Excel Export & Import con vista previa
  const exportWorkbook = async () => {
    try {
      const ExcelJS = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Kardex y GPR', { views: [{ state: 'frozen', ySplit: 2, xSplit: 4 }] });
      const columns = [
        ['Descripción', 30], ['Forma farmacéutica', 22], ['Concentración', 18], ['Presentación', 24],
        ['Ingresos', 12], ['CE', 10], ['E', 10], ['NOCHE', 12], ['Saldo inicial', 14],
        ['Ingreso bodega → farmacia', 20], ['Consumo en recetas', 18], ['Otras unidades', 16],
        ['Egresos totales', 15], ['Saldo final farmacia', 19], ['Saldo bodega', 15], ['Saldo total', 15],
        ['Stock mínimo', 14], ['Lote', 14], ['Caducidad', 16],
      ];
      sheet.columns = columns.map(([header, width]) => ({ key: header, width }));
      sheet.addRow(['SISTEMA DE FARMACIA · MINISTERIO DE SALUD PÚBLICA']);
      sheet.mergeCells(1, 1, 1, columns.length);
      sheet.addRow([`KARDEX MENSUAL / INFORME GPR · ${month}`]);
      sheet.mergeCells(2, 1, 2, columns.length);
      sheet.addRow(columns.map(([header]) => header));
      [sheet.getRow(1), sheet.getRow(2)].forEach((row) => {
        row.height = 25;
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
        row.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' }, size: row.number === 1 ? 14 : 10 };
        row.alignment = { vertical: 'middle' };
      });
      const header = sheet.getRow(3);
      header.height = 30;
      header.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF3FB' } };
        cell.font = { name: 'Arial', bold: true, color: { argb: 'FF254B68' }, size: 9 };
        cell.alignment = { vertical: 'middle', wrapText: true };
        cell.border = { bottom: { style: 'thin', color: { argb: 'FFB9CDDC' } } };
      });
      filteredMedicines.forEach((item, index) => {
        const totals = movementTotals.get(item.id) || {};
        const transfers = currentMonthMovements.filter((movement) => movement.medicineId === item.id && movement.type === 'WAREHOUSE_TO_PHARMACY').reduce((sum, movement) => sum + movement.quantity, 0);
        const recipeUse = currentMonthMovements.filter((movement) => movement.medicineId === item.id && movement.type === 'DISPENSING' && movement.recipeNo).reduce((sum, movement) => sum + movement.quantity, 0);
        const rowNumber = index + 4;
        const row = sheet.addRow({
          'Descripción': item.descripcion, 'Forma farmacéutica': item.forma_farmaceutica,
          'Concentración': item.concentracion, 'Presentación': item.presentacion,
          'Ingresos': totals.receipts || 0, 'CE': totals.ce || 0, 'E': totals.e || 0, 'NOCHE': totals.night || 0,
          'Saldo inicial': { formula: `N${rowNumber}-E${rowNumber}+M${rowNumber}` },
          'Ingreso bodega → farmacia': transfers, 'Consumo en recetas': recipeUse, 'Otras unidades': totals.other || 0,
          'Egresos totales': { formula: `SUM(F${rowNumber}:H${rowNumber},L${rowNumber})` },
          'Saldo final farmacia': item.pharmacyStock, 'Saldo bodega': item.warehouseStock,
          'Saldo total': { formula: `SUM(N${rowNumber}:O${rowNumber})` },
          'Stock mínimo': item.stock_minimo, 'Lote': item.lote,
          'Caducidad': item.fecha_caducidad ? new Date(item.fecha_caducidad) : '',
        });
        row.height = 22;
        row.eachCell((cell, columnNumber) => {
          cell.font = { name: 'Arial', size: 9, color: { argb: columnNumber === 14 || columnNumber === 16 ? 'FF0D7D72' : 'FF42596D' } };
          cell.alignment = { vertical: 'middle' };
          cell.border = { bottom: { style: 'hair', color: { argb: 'FFE5EBF0' } } };
          if (index % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        });
      });
      sheet.autoFilter = { from: 'A3', to: `${String.fromCharCode(64 + columns.length)}${filteredMedicines.length + 3}` };
      sheet.getColumn(19).numFmt = 'dd/mm/yyyy';
      const buffer = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `MSP-Kardex-${month}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) { setError(`No se pudo exportar la matriz: ${reason.message}`); }
  };

  const handleSelectImportFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const loaded = await loadSpreadsheetFile(file);
      const preferredSheet = loaded.sheetNames.find((s) => /noviembre|enero|kardex|inventario|medicamentos/i.test(s)) || loaded.sheetNames[0];
      const preview = extractSheetPreview(loaded.sheets[preferredSheet]);
      setImportState({
        fileName: file.name,
        ...loaded,
        selectedSheet: preferredSheet,
        ...preview,
      });
      setModal('import');
    } catch (reason) {
      setError(`Error al leer archivo: ${reason.message}`);
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const changeImportSheet = (sheetName) => {
    if (!importState) return;
    const preview = extractSheetPreview(importState.sheets[sheetName]);
    setImportState({ ...importState, selectedSheet: sheetName, ...preview });
  };

  const changeImportMapping = (field, headerName) => {
    if (!importState) return;
    const nextMapping = { ...importState.mapping, [field]: headerName };
    const preview = extractSheetPreview(importState.sheets[importState.selectedSheet], nextMapping);
    setImportState({ ...importState, ...preview });
  };

  const confirmImport = async () => {
    if (!importState?.validRecords?.length) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('/medicines/import', token, {
        method: 'POST',
        body: JSON.stringify({ medicines: importState.validRecords }),
      });
      setModal('');
      setImportState(null);
      setNotice(`Importación completa: ${result.imported} medicamentos (${result.created} nuevos, ${result.updated} actualizados).`);
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  // Usuarios & Roles
  const openUserModal = (target = null) => {
    setError('');
    if (target) {
      setUserForm({
        id: target.id,
        name: target.name,
        username: target.username,
        password: '',
        role: target.role,
        professionalRegistry: target.professionalRegistry || '',
        active: target.active,
      });
    } else {
      setUserForm({
        id: null,
        name: '',
        username: '',
        password: '',
        role: rolesList[0]?.code || 'VENTANILLA',
        professionalRegistry: '',
        active: true,
      });
    }
    setModal('user');
  };

  const saveUser = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (userForm.id) {
        await api(`/users/${userForm.id}`, token, { method: 'PUT', body: JSON.stringify(userForm) });
        setNotice('Usuario actualizado correctamente.');
      } else {
        await api('/users', token, { method: 'POST', body: JSON.stringify(userForm) });
        setNotice('Usuario creado correctamente.');
      }
      setModal('');
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  const openRoleModal = (target = null) => {
    setError('');
    if (target) {
      setRoleForm({
        id: target.id,
        code: target.code,
        name: target.name,
        description: target.description || '',
        permissions: [...(target.permissions || [])],
        active: target.active,
        isSystem: target.isSystem,
      });
    } else {
      setRoleForm({
        id: null,
        code: '',
        name: '',
        description: '',
        permissions: ['dashboard:view'],
        active: true,
        isSystem: false,
      });
    }
    setModal('role');
  };

  const toggleRolePermission = (permKey) => {
    setRoleForm((current) => {
      const exists = current.permissions.includes(permKey);
      return {
        ...current,
        permissions: exists ? current.permissions.filter((p) => p !== permKey) : [...current.permissions, permKey],
      };
    });
  };

  const saveRole = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (roleForm.id) {
        await api(`/roles/${roleForm.id}`, token, { method: 'PUT', body: JSON.stringify(roleForm) });
        setNotice(`Rol ${roleForm.name} actualizado.`);
      } else {
        await api('/roles', token, { method: 'POST', body: JSON.stringify(roleForm) });
        setNotice(`Rol ${roleForm.name} creado.`);
      }
      setModal('');
      await loadData();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };

  if (!session) return <Login onLogin={handleLogin} />;

  const selectedUserRoleObj = rolesList.find((r) => r.code === userForm.role);
  const userNeedsRegistry = userForm.role === 'MEDICO' || (selectedUserRoleObj?.permissions || []).includes('prescriptions:create');

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <HealthSystemLogo className="sidebar-health-system-logo" />
          <button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Cerrar navegación"><X size={18} /></button>
        </div>
        <div className="sidebar-product-title">Gestión de Farmacia</div>
        <div className="facility-card">
          <span className="facility-symbol"><Building2 size={16} /></span>
          <span><b>{user.establishment || 'Centro de Salud'}</b><small>Establecimiento · Nivel I</small></span>
          <ChevronDown size={14} />
        </div>
        <div className="nav-caption">MENÚ PRINCIPAL</div>
        <nav className="sidebar-nav">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const label = item.id === 'prescriptions'
              ? (canCreatePrescription && !canValidatePrescription ? 'Crear receta' : 'Bandeja de recetas')
              : item.label;
            return (
              <button key={item.id} className={`nav-link ${page === item.id ? 'nav-active' : ''}`} onClick={() => { setPage(item.id); setMobileNav(false); }}>
                <Icon size={18} />
                <span>{label}</span>
                {item.id === 'inventory' && <span className="nav-count">{medicines.length}</span>}
                {item.id === 'prescriptions' && (dashboard.pendingPrescriptionsCount + dashboard.verifiedPrescriptionsCount) > 0 && (
                  <span className="nav-count">{dashboard.pendingPrescriptionsCount + dashboard.verifiedPrescriptionsCount}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-note"><ShieldCheck size={16} /><span><b>Conexión segura</b><small>Sesión cifrada y auditada</small></span></div>
          <button className="profile-button" onClick={handleLogout}>
            <span className="avatar">{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
            <span className="profile-copy"><b>{user.name}</b><small>{user.roleName || user.role}</small></span>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      {mobileNav && <button className="mobile-scrim" aria-label="Cerrar menú" onClick={() => setMobileNav(false)} />}
      <main className="main-panel">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Abrir navegación"><Menu size={20} /></button>
          <div className="breadcrumb"><span>MSP</span><i>/</i><b>{activeNavLabel}</b></div>
          <div className="topbar-actions">
            <button type="button" className="sync-pill" onClick={loadData} title="Sincronizar ahora">
              <RefreshCw size={12} /> Sincronizado
            </button>
            <span className="topbar-date"><CalendarDays size={15} />{new Date().toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
            <button className="avatar avatar-top" title={user.name}>{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</button>
          </div>
        </header>
        <div className="page-content">
          {(notice || error) && (
            <div className={`notice ${error ? 'notice-error' : ''}`} role="status">
              <span>{error || notice}</span>
              <button onClick={() => { setError(''); setNotice(''); }} aria-label="Cerrar mensaje"><X size={16} /></button>
            </div>
          )}

          {page === 'dashboard' && (
            <DashboardPage
              user={user}
              dashboard={dashboard}
              medicines={medicines}
              shifts={shiftData}
              dayMax={dayMax}
              onNew={() => { if (canCreatePrescription) openNewPrescriptionModal(); else setPage('prescriptions'); }}
              onPrescriptions={() => setPage('prescriptions')}
              onInventory={() => setPage('inventory')}
              onCount={() => setPage('count')}
              onOpenRecipe={openPrescriptionDirectFromDashboard}
              onRefresh={loadData}
            />
          )}

          {page === 'inventory' && (
            <InventoryPage
              medicines={filteredMedicines}
              query={query}
              setQuery={setQuery}
              onMove={openMovement}
              onImportSelect={handleSelectImportFile}
              onExport={exportWorkbook}
              onShowBatches={openBatchesModal}
              busy={busy}
              user={user}
            />
          )}

          {page === 'kardex' && (
            <KardexPage
              medicines={filteredMedicines}
              movements={currentMonthMovements}
              totals={movementTotals}
              month={month}
              setMonth={setMonth}
              query={query}
              setQuery={setQuery}
              onExport={exportWorkbook}
            />
          )}

          {page === 'prescriptions' && (
            canCreatePrescription && !canValidatePrescription
              ? <DoctorPrescriptionsPage prescriptions={prescriptions} busy={busy} onNew={openNewPrescriptionModal} onPdf={openPrescriptionPdf} />
              : <PrescriptionInboxPage
                  prescriptions={prescriptions}
                  busy={busy}
                  onPdf={openPrescriptionPdf}
                  onAttend={openVentanillaModal}
                  canCreate={canCreatePrescription}
                  onNew={openNewPrescriptionModal}
                />
          )}

          {page === 'dispense' && (
            <DispensePage
              movements={todayMovements}
              onPrint={openClosurePdf}
              onInbox={() => setPage('prescriptions')}
              onMove={openMovement}
              onImportSelect={handleSelectImportFile}
              busy={busy}
              user={user}
            />
          )}

          {page === 'count' && (
            <CountPage
              medicines={medicines}
              onCount={(medicine) => {
                setMovementForm({
                  medicineId: medicine.id, type: 'COUNT_ADJUSTMENT',
                  quantity: String(medicine.pharmacyStock), shift: '', notes: '', recipeNo: '',
                  lotNumber: '', expiryDate: '', receivedAt: localDateTimeInput(),
                });
                setError('');
                setModal('count');
              }}
            />
          )}

          {page === 'audit' && <AuditPage audits={audits} />}

          {page === 'users' && (
            <UsersAndRolesPage
              users={users}
              roles={rolesList}
              canManageUsers={userHasAnyPerm(user, ['users:manage'])}
              canManageRoles={userHasAnyPerm(user, ['roles:manage'])}
              onAddUser={() => openUserModal(null)}
              onEditUser={openUserModal}
              onAddRole={() => openRoleModal(null)}
              onEditRole={openRoleModal}
            />
          )}
        </div>
        <footer className="page-footer">
          <span>Ministerio de Salud Pública · Gestión de Farmacia</span>
          <span>Sincronizado: {dashboard.updatedAt ? dateTimeShort(dashboard.updatedAt) : 'En tiempo real'}</span>
        </footer>
      </main>

      {/* MODAL INGRESO / MOVIMIENTO */}
      {modal === 'movement' && (
        <Modal title="Registrar ingreso de medicamento" subtitle="El stock se actualiza automáticamente por orden de llegada (fecha, hora y lote)." error={error} onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={createMovement}>
            <label>Tipo de movimiento
              <select value={movementForm.type} onChange={(event) => setMovementForm({ ...movementForm, type: event.target.value })}>
                {userHasAnyPerm(user, ['inventory:create', 'warehouse:receive']) && <option value="RECEIPT">Ingreso directo a farmacia</option>}
                {userHasAnyPerm(user, ['warehouse:transfer', 'inventory:create']) && <option value="WAREHOUSE_TO_PHARMACY">Traslado Bodega → Farmacia</option>}
                {userHasAnyPerm(user, ['warehouse:issue']) && <option value="WAREHOUSE_ISSUE">Egreso desde bodega</option>}
              </select>
            </label>
            <MedicineCombobox
              medicines={medicines}
              value={movementForm.medicineId}
              onChange={(id) => setMovementForm({ ...movementForm, medicineId: id })}
              label="Medicamento"
              placeholder="Escribe para buscar medicamento…"
              showWarehouse
            />
            <div className="form-row">
              <label>Cantidad<input required type="number" min="1" step="1" value={movementForm.quantity} onChange={(event) => setMovementForm({ ...movementForm, quantity: event.target.value })} /></label>
              <label>Número de lote<input required value={movementForm.lotNumber} onChange={(event) => setMovementForm({ ...movementForm, lotNumber: event.target.value })} placeholder="Ej. LOT-2026-01" /></label>
            </div>
            {movementForm.type !== 'WAREHOUSE_ISSUE' && (
              <div className="form-row">
                <label>Fecha y hora de llegada<input required type="datetime-local" value={movementForm.receivedAt} onChange={(event) => setMovementForm({ ...movementForm, receivedAt: event.target.value })} /></label>
                <label>Fecha de caducidad<input type="date" value={movementForm.expiryDate} onChange={(event) => setMovementForm({ ...movementForm, expiryDate: event.target.value })} /></label>
              </div>
            )}
            <label>Observaciones <span className="optional-label">Opcional</span><textarea rows="2" value={movementForm.notes} onChange={(event) => setMovementForm({ ...movementForm, notes: event.target.value })} placeholder="Proveedor, factura o acta de entrega" /></label>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setModal('')}>Cancelar</button>
              <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Guardando…' : 'Guardar ingreso'}<Check size={16} /></button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL LOTES POR ORDEN DE LLEGADA */}
      {modal === 'batches' && batchesModalData && (
        <Modal closeOnBackdrop title={`Lotes por orden de llegada · ${batchesModalData.medicine.descripcion}`} subtitle={`${batchesModalData.medicine.forma_farmaceutica} · ${batchesModalData.medicine.concentracion} · Stock farmacia: ${number(batchesModalData.medicine.pharmacyStock)}`} onClose={() => setModal('')}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>Orden</th><th>Lote</th><th>Llegada</th><th>Caducidad</th><th>Inicial</th><th>Disponible</th><th>Origen</th></tr>
              </thead>
              <tbody>
                {batchesModalData.batches.map((b, idx) => (
                  <tr key={b.id}>
                    <td><span className="role-tag">#{idx + 1}</span></td>
                    <td><b>{b.lotNumber}</b></td>
                    <td>{dateTimeShort(b.receivedAt)}</td>
                    <td>{dateOnly(b.expiryDate)}</td>
                    <td>{number(b.initialQuantity)}</td>
                    <td><b className={b.remainingQuantity === 0 ? 'stock-low' : 'stock-number'}>{number(b.remainingQuantity)}</b></td>
                    <td>{b.source}</td>
                  </tr>
                ))}
                {!batchesModalData.batches.length && (
                  <tr><td colSpan="7"><div className="empty-state"><b>Sin lotes registrados</b></div></td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="modal-actions"><button type="button" className="primary-button" onClick={() => setModal('')}>Cerrar</button></div>
        </Modal>
      )}

      {/* MODAL CONTEO FÍSICO */}
      {modal === 'count' && (
        <Modal title="Conteo físico" subtitle="El saldo del sistema se ajustará al resultado contado. La observación es obligatoria." error={error} onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={createMovement}>
            {(() => {
              const medicine = medicines.find((item) => item.id === Number(movementForm.medicineId));
              const physical = Number(movementForm.quantity || 0);
              const difference = physical - (medicine?.pharmacyStock || 0);
              return (
                <div className="count-preview">
                  <span>Saldo sistema <b>{number(medicine?.pharmacyStock)}</b></span>
                  <span>Conteo físico <b>{number(physical)}</b></span>
                  <strong className={difference ? 'difference-alert' : 'difference-ok'}>
                    {difference > 0 ? '+' : ''}{number(difference)} {difference ? 'unidades de diferencia' : 'Cuadra con el sistema'}
                  </strong>
                </div>
              );
            })()}
            <MedicineCombobox
              medicines={medicines}
              value={movementForm.medicineId}
              onChange={(id) => setMovementForm({ ...movementForm, medicineId: id, quantity: String(medicines.find((item) => item.id === Number(id))?.pharmacyStock || 0) })}
              label="Medicamento"
              placeholder="Escribe para buscar medicamento…"
            />
            <label>Stock físico contado<input required type="number" min="0" step="1" value={movementForm.quantity} onChange={(event) => setMovementForm({ ...movementForm, quantity: event.target.value })} /></label>
            <label>Observación obligatoria<textarea required minLength="3" rows="2" value={movementForm.notes} onChange={(event) => setMovementForm({ ...movementForm, notes: event.target.value })} placeholder="Explica el motivo del ajuste o del conteo" /></label>
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal('')}>Cancelar</button><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Guardando…' : 'Guardar conteo'}<Check size={16} /></button></div>
          </form>
        </Modal>
      )}

      {/* MODAL USUARIO (CREAR / EDITAR) */}
      {modal === 'user' && (
        <Modal title={userForm.id ? `Editar usuario @${userForm.username}` : 'Nuevo usuario'} subtitle="Asigna credenciales y selecciona cualquier rol definido en el sistema." error={error} onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={saveUser}>
            <label>Nombre y apellidos<input required minLength="3" value={userForm.name} onChange={(event) => setUserForm({ ...userForm, name: event.target.value })} /></label>
            {!userForm.id && (
              <label>Usuario<input required minLength="3" pattern="[A-Za-z0-9._-]+" value={userForm.username} onChange={(event) => setUserForm({ ...userForm, username: event.target.value })} /></label>
            )}
            <label>{userForm.id ? 'Nueva contraseña (opcional)' : 'Contraseña temporal'}
              <input required={!userForm.id} minLength="10" maxLength="72" type="password" value={userForm.password} onChange={(event) => setUserForm({ ...userForm, password: event.target.value })} placeholder={userForm.id ? 'Dejar vacío para mantener la actual' : 'Mínimo 10 caracteres'} />
            </label>
            <div className="form-row">
              <label>Rol asignado
                <select value={userForm.role} onChange={(event) => setUserForm({ ...userForm, role: event.target.value })}>
                  {rolesList.filter((r) => r.active).map((r) => <option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}
                </select>
              </label>
              {userForm.id && (
                <label>Estado de cuenta
                  <select value={userForm.active ? 'true' : 'false'} onChange={(event) => setUserForm({ ...userForm, active: event.target.value === 'true' })}>
                    <option value="true">Activo</option>
                    <option value="false">Inactivo</option>
                  </select>
                </label>
              )}
            </div>
            {userNeedsRegistry && (
              <div className="form-row">
                <label>Registro profesional<input required value={userForm.professionalRegistry} onChange={(event) => setUserForm({ ...userForm, professionalRegistry: event.target.value })} placeholder="Ej. REG-MSP-1024" /></label>
                <label>Unidad médica<input readOnly value={user.establishment || 'Centro de Salud'} /></label>
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setModal('')}>Cancelar</button>
              <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Guardando…' : (userForm.id ? 'Guardar cambios' : 'Crear usuario')}<Check size={16} /></button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL ROL Y PERMISOS GRANULARES */}
      {modal === 'role' && (
        <Modal className="wide-modal" title={roleForm.id ? `Configurar rol: ${roleForm.name}` : 'Crear nuevo rol'} subtitle="Define permisos explícitos por módulo y acción." error={error} onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={saveRole}>
            <div className="form-row">
              <label>Código del rol
                <input required disabled={Boolean(roleForm.id)} value={roleForm.code} onChange={(event) => setRoleForm({ ...roleForm, code: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} placeholder="Ej. SUPERVISOR_TURNOS" />
              </label>
              <label>Nombre visible
                <input required minLength="3" value={roleForm.name} onChange={(event) => setRoleForm({ ...roleForm, name: event.target.value })} placeholder="Ej. Supervisor de Turnos" />
              </label>
            </div>
            <label>Descripción<input value={roleForm.description} onChange={(event) => setRoleForm({ ...roleForm, description: event.target.value })} placeholder="Responsabilidades del perfil" /></label>
            <div className="permissions-matrix">
              {permissionsCatalog.map((group) => (
                <div className="permission-group" key={group.module}>
                  <b>{group.module}</b>
                  <div className="permission-list">
                    {group.items.map((perm) => (
                      <label key={perm.key} className="permission-check">
                        <input
                          type="checkbox"
                          disabled={roleForm.code === 'ADMIN'}
                          checked={roleForm.code === 'ADMIN' || roleForm.permissions.includes(perm.key)}
                          onChange={() => toggleRolePermission(perm.key)}
                        />
                        <span>{perm.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setModal('')}>Cancelar</button>
              <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Guardando…' : 'Guardar rol y permisos'}<Check size={16} /></button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL DOCTOR: CREAR RECETA */}
      {modal === 'prescription' && (
        <Modal className="wide-modal" title="Crear receta para atención ambulatoria" subtitle="Completa los datos del paciente, diagnóstico CIE-10 y medicamentos. Vigencia automática: 3 días." error={error} onClose={() => setModal('')}>
          <form className="modal-form prescription-form" onSubmit={createPrescription}>
            <div className="form-section-title"><span>01</span><b>Datos de la receta</b></div>
            <div className="form-row">
              <label>Unidad médica vinculada<input readOnly value={user.establishment || 'Centro de Salud'} /></label>
              <label>Nro. de receta (correlativo automático)
                <input readOnly value={prescriptionForm.recipeNo || 'Se asignará al guardar'} />
              </label>
            </div>
            <div className="form-row">
              <label>Fecha de prescripción<input required type="date" value={prescriptionForm.prescribedAt} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, prescribedAt: event.target.value })} /></label>
              <label>Vigencia / Validez (días)
                <input required type="number" min="1" max="30" value={prescriptionForm.validityDays} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, validityDays: event.target.value })} />
              </label>
            </div>
            <label>Turno de despacho
              <select value={prescriptionForm.shift} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, shift: event.target.value })}>
                <option value="CE">CE · Consulta Externa</option>
                <option value="E">E · Emergencia</option>
                <option value="NOCHE">NOCHE</option>
              </select>
            </label>

            <div className="form-section-title"><span>02</span><b>Datos del paciente</b></div>
            <label>Apellidos y nombres<input required value={prescriptionForm.patientName} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, patientName: event.target.value })} /></label>
            <div className="form-row">
              <label>Documento de identidad (Cédula)
                <input required value={prescriptionForm.documentId} onChange={(event) => handleDocumentIdChange(event.target.value)} placeholder="Al escribir se completa Historia Clínica" />
              </label>
              <label>Historia clínica
                <input
                  required
                  value={prescriptionForm.medicalRecord}
                  onChange={(event) => {
                    setMedicalRecordManual(true);
                    setPrescriptionForm({ ...prescriptionForm, medicalRecord: event.target.value });
                  }}
                  placeholder="Se sincroniza con la cédula"
                />
              </label>
            </div>
            <div className="form-row">
              <label>Sexo
                <select value={prescriptionForm.sex} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, sex: event.target.value })}>
                  <option value="F">Femenino</option>
                  <option value="M">Masculino</option>
                </select>
              </label>
              <label>Estado de enfermedad
                <select value={prescriptionForm.diseaseState} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, diseaseState: event.target.value })}>
                  <option value="Agudo">Agudo</option>
                  <option value="Crónico">Crónico</option>
                </select>
              </label>
            </div>
            <div className="form-row">
              <label>Fecha de nacimiento
                <input type="date" value={prescriptionForm.birthDate} onChange={(event) => handleBirthDateChange(event.target.value)} />
              </label>
              <label>Edad (años y meses)
                <input required value={prescriptionForm.age} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, age: event.target.value })} placeholder="Se calcula automáticamente al elegir fecha" />
              </label>
            </div>
            <div className="form-row">
              <div className="cie-picker-wrap">
                <label>CIE-10 (Buscador oficial)
                  <input
                    required
                    value={prescriptionForm.cie10}
                    onFocus={() => setCieOpen(true)}
                    onBlur={() => setCieOpen(false)}
                    onChange={(event) => {
                      const val = event.target.value;
                      setPrescriptionForm({ ...prescriptionForm, cie10: val });
                      setCieQuery(val);
                      setCieOpen(true);
                    }}
                    placeholder="Escribe código o diagnóstico (ej. z, Z00, cólera…)"
                    autoComplete="off"
                  />
                </label>
                {cieOpen && cieResults.length > 0 && (
                  <div className="cie-dropdown" role="listbox">
                    {cieResults.map((entry) => (
                      <button
                        type="button"
                        key={`${entry.idOrd}-${entry.codigo}`}
                        className="cie-option"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setPrescriptionForm({ ...prescriptionForm, cie10: `${entry.codigo} - ${entry.descripcion}` });
                          setCieQuery(entry.codigo);
                          setCieOpen(false);
                        }}
                      >
                        <b>{entry.codigo}</b>
                        <span>{entry.descripcion}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <label>Peso (kg)<input type="number" min="0" step="0.1" value={prescriptionForm.weightKg} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, weightKg: event.target.value })} /></label>
            </div>
            <div className="form-row">
              <label>Talla (cm)<input type="number" min="0" step="0.1" value={prescriptionForm.heightCm} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, heightCm: event.target.value })} /></label>
              <label>¿Tiene alergias?
                <select value={prescriptionForm.hasAllergies} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, hasAllergies: event.target.value, allergies: event.target.value === 'NO' ? '' : prescriptionForm.allergies })}>
                  <option value="NO">No</option>
                  <option value="SI">Sí</option>
                </select>
              </label>
            </div>
            {prescriptionForm.hasAllergies === 'SI' && (
              <label>Especificar alergias<input required value={prescriptionForm.allergies} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, allergies: event.target.value })} /></label>
            )}

            <div className="form-section-title"><span>03</span><b>Medicamentos e indicaciones</b></div>
            {prescriptionForm.items.map((item, index) => (
              <div className="prescription-item-card" key={index}>
                <div className="prescription-item-heading">
                  <b>Medicamento {index + 1}</b>
                  {prescriptionForm.items.length > 1 && (
                    <button type="button" className="remove-item" onClick={() => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.filter((_, itemIndex) => itemIndex !== index) })}>Quitar</button>
                  )}
                </div>
                <MedicineCombobox
                  medicines={medicines}
                  value={item.medicineId}
                  onChange={(id) => updatePrescriptionItem(index, 'medicineId', id)}
                  label="Medicamento (DCI)"
                  placeholder="Escribe nombre o concentración (ej. paracetamol, 500 mg…)"
                />
                <div className="form-row">
                  <label>Dosis<input required value={item.dose} onChange={(event) => updatePrescriptionItem(index, 'dose', event.target.value)} placeholder="Ej. 1 tableta" /></label>
                  <label>Frecuencia (Cada ___ horas)<input required value={item.frequencyHours} onChange={(event) => updatePrescriptionItem(index, 'frequencyHours', event.target.value)} placeholder="Ej. 8" /></label>
                </div>
                <div className="form-row">
                  <label>Duración (días)<input required type="number" min="1" value={item.durationDays} onChange={(event) => updatePrescriptionItem(index, 'durationDays', event.target.value)} /></label>
                  <label>Vía de administración<input required value={item.route} onChange={(event) => updatePrescriptionItem(index, 'route', event.target.value)} placeholder="Oral, tópica…" /></label>
                </div>
                <div className="form-row">
                  <label>Cantidad (número)<input required type="number" min="1" value={item.quantity} onChange={(event) => updatePrescriptionItem(index, 'quantity', event.target.value)} /></label>
                  <label>Cantidad (letras)<input required value={item.quantityWords} onChange={(event) => updatePrescriptionItem(index, 'quantityWords', event.target.value)} /></label>
                </div>
                <div className="schedule-chips">
                  <span>Horarios de toma:</span>
                  {SCHEDULE_OPTIONS.map((slot) => {
                    const checked = String(item.schedule || '').split(',').map((s) => s.trim()).includes(slot);
                    return (
                      <button type="button" key={slot} className={`schedule-chip ${checked ? 'active' : ''}`} onClick={() => toggleItemSchedule(index, slot)}>
                        {checked && <Check size={12} />} {slot}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <button type="button" className="secondary-button add-item-button" onClick={() => setPrescriptionForm({ ...prescriptionForm, items: [...prescriptionForm.items, { ...emptyPrescription().items[0], medicineId: medicines[0]?.id || '' }] })}>
              <Plus size={15} />Agregar medicamento
            </button>

            <div className="form-section-title"><span>04</span><b>Profesional que prescribe</b></div>
            <div className="prescriber-identity">
              <span className="quick-icon quick-blue"><Stethoscope size={18} /></span>
              <span><b>{user.name}</b><small>Registro profesional: {user.professionalRegistry || 'Pendiente de configurar'} · {user.establishment || 'Centro de Salud'}</small></span>
            </div>
            <label>Advertencias y recomendaciones<textarea rows="2" value={prescriptionForm.warnings} onChange={(event) => setPrescriptionForm({ ...prescriptionForm, warnings: event.target.value })} placeholder="Indicaciones adicionales para el paciente" /></label>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setModal('')}>Cancelar</button>
              <button type="submit" className="primary-button" disabled={busy || medicines.length === 0 || !user.professionalRegistry}>
                {busy ? 'Creando receta…' : 'Crear receta'}<Check size={16} />
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL VENTANILLA: VERIFICACIÓN FÍSICA Y ENTREGA */}
      {modal === 'ventanilla' && activePrescriptionDetail && (
        <Modal
          className="wide-modal"
          title={`Atención en Ventanilla · Receta ${activePrescriptionDetail.recipeNo}`}
          subtitle={`Paciente: ${activePrescriptionDetail.patientName} (${activePrescriptionDetail.documentId}) · Estado: ${activePrescriptionDetail.status === 'VERIFIED' ? 'VERIFICADA (lista para entregar)' : 'PENDIENTE DE REVISIÓN FÍSICA'}`}
          error={error}
          onClose={() => { setModal(''); setActivePrescriptionDetail(null); }}
        >
          <div className="ventanilla-steps">
            <div className={`v-step ${activePrescriptionDetail.status === 'PENDING' ? 'current' : 'done'}`}>
              <b>1. Revisar en percha</b>
              <small>Confirmar que el medicamento está físicamente en farmacia</small>
            </div>
            <div className={`v-step ${activePrescriptionDetail.status === 'VERIFIED' ? 'current' : ''}`}>
              <b>2. Entregar al paciente</b>
              <small>Despachar y descontar por orden de llegada</small>
            </div>
          </div>

          <form className="modal-form" onSubmit={confirmPhysicalVerification}>
            <div className="verify-list">
              {activePrescriptionDetail.items.map((item) => {
                const check = verifyChecks[item.id] || { physicalVerified: false, verifiedQuantity: item.quantity };
                const batches = item.medicine?.batches || [];
                const enough = (item.medicine?.pharmacyStock || 0) >= item.quantity;
                return (
                  <div className="verify-card" key={item.id}>
                    <div className="verify-card-top">
                      <div>
                        <b>{item.medicine.descripcion} · {item.medicine.concentracion}</b>
                        <small>{item.dose} · {item.route} · Solicitado: <b>{item.quantity}</b> ({item.quantityWords})</small>
                      </div>
                      <span className={`status-pill ${enough ? 'status-ok' : 'status-expired'}`}>
                        <i />Farmacia: {number(item.medicine?.pharmacyStock || 0)} uds
                      </span>
                    </div>
                    <div className="fifo-preview">
                      <span>Orden de salida:</span>
                      {batches.length ? batches.slice(0, 3).map((b, i) => (
                        <span key={b.id} className="fifo-tag">#{i + 1} Lote {b.lotNumber} ({b.remainingQuantity} uds)</span>
                      )) : <span className="fifo-tag warn">Sin lotes disponibles</span>}
                    </div>
                    {activePrescriptionDetail.status === 'PENDING' ? (
                      <div className="verify-controls">
                        <label className="permission-check">
                          <input
                            type="checkbox"
                            checked={check.physicalVerified}
                            onChange={(e) => setVerifyChecks({ ...verifyChecks, [item.id]: { ...check, physicalVerified: e.target.checked } })}
                          />
                          <span>Confirmo existencia física en farmacia de {item.quantity} unidades</span>
                        </label>
                        <label className="inline-qty">
                          Cant. física verificada:
                          <input
                            type="number"
                            min={item.quantity}
                            value={check.verifiedQuantity}
                            onChange={(e) => setVerifyChecks({ ...verifyChecks, [item.id]: { ...check, verifiedQuantity: e.target.value } })}
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="verify-confirmed-badge">
                        <Check size={14} /> Verificado físicamente ({item.verifiedQuantity || item.quantity} uds) por {activePrescriptionDetail.verifiedBy}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {activePrescriptionDetail.status === 'PENDING' && (
              <>
                <label>Observaciones de verificación <span className="optional-label">Opcional</span>
                  <input value={verifyNotes} onChange={(e) => setVerifyNotes(e.target.value)} placeholder="Ej. Lotes verificados en percha" />
                </label>
                <div className="modal-actions">
                  <button type="button" className="secondary-button" onClick={() => openPrescriptionPdf(activePrescriptionDetail)}>Ver PDF</button>
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={busy || activePrescriptionDetail.items.some((it) => !verifyChecks[it.id]?.physicalVerified)}
                  >
                    {busy ? 'Validando…' : 'Confirmar verificación física'}<Check size={16} />
                  </button>
                </div>
              </>
            )}

            {activePrescriptionDetail.status === 'VERIFIED' && (
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => openPrescriptionPdf(activePrescriptionDetail)}>Ver PDF</button>
                <button type="button" className="primary-button" disabled={busy} onClick={dispatchVerifiedPrescription}>
                  {busy ? 'Entregando…' : 'Confirmar entrega al paciente'}<Check size={16} />
                </button>
              </div>
            )}
          </form>
        </Modal>
      )}

      {/* MODAL IMPORTACIÓN EXCEL / KARDEX */}
      {modal === 'import' && importState && (
        <Modal className="wide-modal" title={`Importar catálogo Excel · ${importState.fileName}`} subtitle="El sistema detecta automáticamente las columnas de tu archivo Excel." onClose={() => { setModal(''); setImportState(null); }}>
          <div className="modal-form">
            <div className="form-row">
              <label>Hoja del libro
                <select value={importState.selectedSheet} onChange={(e) => changeImportSheet(e.target.value)}>
                  {importState.sheetNames.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              <div className="import-summary-badges">
                <span className="status-pill status-ok"><i />{importState.validRecords.length} filas válidas</span>
                <span className="status-pill status-low"><i />{importState.skippedCount} filas omitidas</span>
              </div>
            </div>

            {(error || importState.validationError) && (
              <div className="form-error" role="alert">{error || importState.validationError}</div>
            )}

            <div className="table-scroll">
              <table>
                <thead><tr><th>Descripción</th><th>Forma</th><th>Concentración</th><th>Farmacia</th><th>Bodega</th></tr></thead>
                <tbody>
                  {importState.previewRows.map((row, idx) => (
                    <tr key={idx}>
                      <td><b>{row.descripcion}</b></td>
                      <td>{row.forma_farmaceutica || '—'}</td>
                      <td>{row.concentracion || '—'}</td>
                      <td>{number(row.pharmacyStock)}</td>
                      <td>{number(row.warehouseStock)}</td>
                    </tr>
                  ))}
                  {!importState.previewRows.length && (
                    <tr><td colSpan="5"><div className="empty-state"><b>No se detectaron medicamentos en esta hoja</b></div></td></tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => { setModal(''); setImportState(null); }}>Cancelar</button>
              <button type="button" className="primary-button" disabled={busy || !importState.validRecords.length} onClick={confirmImport}>
                {busy ? 'Importando…' : `Importar ${importState.validRecords.length} medicamentos`}<Upload size={16} />
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL PDF */}
      {modal === 'pdf' && (
        <Modal closeOnBackdrop className="prescription-modal" title={pdfMeta.title} subtitle={pdfMeta.subtitle} onClose={closePrescriptionPdf}>
          <div className="pdf-toolbar"><a className="primary-button" href={pdfUrl} download={pdfMeta.downloadName}><FileDown size={15} />Descargar PDF</a></div>
          <iframe className="prescription-pdf-frame" title={pdfMeta.title} src={pdfUrl} />
        </Modal>
      )}
    </div>
  );
}

function DashboardPage({ user, dashboard, medicines, shifts, dayMax, onNew, onPrescriptions, onInventory, onCount, onOpenRecipe, onRefresh }) {
  const isPrescriberOnly = !userHasAnyPerm(user, ['inventory:view', 'prescriptions:validate', 'prescriptions:dispatch']);
  const activeList = dashboard.activePrescriptions || [];

  if (isPrescriberOnly) {
    return (
      <>
        <div className="welcome-row">
          <div>
            <span className="eyebrow">PORTAL DEL PROFESIONAL MÉDICO · {user.establishment}</span>
            <h1>{greetingByHour()}, {user.name.split(' ')[0]}</h1>
            <p>Crea recetas para que Farmacia realice la verificación física y despacho.</p>
          </div>
          <button className="primary-button" onClick={onNew}><Plus size={17} />Crear receta</button>
        </div>
        <section className="stats-grid doctor-stats">
          <StatCard title="Recetas creadas hoy" value={number(dashboard.recipesToday)} note="Total creadas hoy por tu cuenta" icon={FileText} tone="blue" onClick={onPrescriptions} />
          <StatCard title="Pendientes en Farmacia" value={number(dashboard.pendingPrescriptionsCount)} note="Esperando verificación física" icon={ClipboardList} tone="orange" onClick={onPrescriptions} />
          <StatCard title="Verificadas por entregar" value={number(dashboard.verifiedPrescriptionsCount)} note="Listas en Ventanilla" icon={Check} tone="purple" onClick={onPrescriptions} />
        </section>
        <section className="panel recent-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">ACCESO DIRECTO</span><h2>Recetas activas</h2><p>Haz clic en una receta para ver su formato PDF o seguimiento.</p></div>
            <button className="secondary-button count-action" onClick={onRefresh}><RefreshCw size={14} />Actualizar</button>
          </div>
          {activeList.length ? (
            <div className="critical-list">
              {activeList.map((rx) => (
                <button type="button" className="critical-item critical-clickable" key={rx.id} onClick={() => onOpenRecipe(rx)}>
                  <span className="medicine-symbol"><FileText size={16} /></span>
                  <span className="critical-name"><b>{rx.recipeNo} · {rx.patientName}</b><small>{rx.cie10} · {rx.items.map((i) => `${i.medicine.descripcion} × ${i.quantity}`).join(', ')}</small></span>
                  <span className={`status-pill ${rx.status === 'VERIFIED' ? 'status-ok' : 'status-low'}`}><i />{rx.status === 'VERIFIED' ? 'Verificada' : 'Pendiente'}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state compact-empty"><b>No tienes recetas pendientes</b><small>Usa el botón "Crear receta" para registrar una nueva atención.</small></div>
          )}
        </section>
      </>
    );
  }

  const low = medicines.filter((item) => item.pharmacyStock <= item.stock_minimo).slice(0, 4);
  return (
    <>
      <div className="welcome-row">
        <div>
          <span className="eyebrow">PANEL DE CONTROL · {new Date().toLocaleDateString('es-EC', { month: 'long', year: 'numeric' }).toUpperCase()}</span>
          <h1>{greetingByHour()}, {user.name.split(' ')[0]}</h1>
          <p>Estado sincronizado de recetas, farmacia, bodega y movimientos del establecimiento.</p>
        </div>
        <div className="toolbar-actions">
          <button className="secondary-button" onClick={onRefresh}><RefreshCw size={15} />Actualizar</button>
          <button className="primary-button" onClick={onPrescriptions}><Plus size={17} />Bandeja de recetas</button>
        </div>
      </div>

      <section className="stats-grid">
        <StatCard
          title="Medicamentos actuales"
          value={number(dashboard.totalMedicines ?? medicines.length)}
          note={`${number(dashboard.totalPharmacyStock)} en farmacia · ${number(dashboard.totalWarehouseStock)} en bodega`}
          icon={Package}
          tone="blue"
          onClick={onInventory}
        />
        <StatCard title="Recetas pendientes" value={number((dashboard.pendingPrescriptionsCount || 0) + (dashboard.verifiedPrescriptionsCount || 0))} note={`${number(dashboard.pendingPrescriptionsCount)} por revisar · ${number(dashboard.verifiedPrescriptionsCount)} listas para entregar`} icon={FileText} tone="orange" onClick={onPrescriptions} />
        <StatCard title="Entregadas hoy" value={number(dashboard.dispatchedTodayCount ?? dashboard.recipesToday)} note={`${number(dashboard.dispensedToday)} uds salidas · ${number(dashboard.receiptsToday)} ingresadas`} icon={ArrowUpFromLine} tone="purple" onClick={onPrescriptions} />
        <StatCard title="Bajo stock mínimo" value={number(dashboard.lowStock)} note={`Próximos a caducar: ${number(dashboard.expiring)}`} icon={AlertTriangle} tone="red" onClick={onInventory} />
      </section>

      <section className="dashboard-grid">
        <article className="panel lowstock-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">ATENCIÓN DIRECTA EN VENTANILLA</span><h2>Recetas pendientes y activas</h2><p>Haz clic para verificar físicamente o entregar</p></div>
            <span className="panel-icon"><FileText size={18} /></span>
          </div>
          {activeList.length ? (
            <div className="critical-list">
              {activeList.map((rx) => (
                <button type="button" className="critical-item critical-clickable" key={rx.id} onClick={() => onOpenRecipe(rx)}>
                  <span className="medicine-symbol"><FileText size={16} /></span>
                  <span className="critical-name">
                    <b>{rx.recipeNo} · {rx.patientName}</b>
                    <small>{rx.items.map((i) => `${i.medicine.descripcion} × ${i.quantity}`).join(', ')}</small>
                  </span>
                  <span className={`status-pill ${rx.status === 'VERIFIED' ? 'status-ok' : 'status-low'}`}>
                    <i />{rx.status === 'VERIFIED' ? 'Lista p/ entrega' : 'Verificar'}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state compact-empty"><span className="empty-check"><Check size={17} /></span><b>Sin recetas pendientes</b><small>Todas las recetas han sido atendidas.</small></div>
          )}
          <button className="text-link" onClick={onPrescriptions}>Ir a bandeja completa <span>→</span></button>
        </article>

        <article className="panel consumption-panel">
          <div className="panel-heading"><div><span className="eyebrow">MOVIMIENTO DIARIO</span><h2>Consumo por turno</h2><p>Unidades egresadas hoy en farmacia</p></div><span className="panel-icon"><Activity size={18} /></span></div>
          <div className="chart-area">
            {shifts.map((item) => (
              <div className="chart-row" key={item.shift}>
                <div className="chart-label"><b>{item.shift}</b><span>{item.shift === 'CE' ? 'Consulta Externa' : item.shift === 'E' ? 'Emergencia' : 'Turno nocturno'}</span></div>
                <div className="chart-track"><div className={`chart-fill chart-${item.shift.toLowerCase()}`} style={{ width: `${Math.max(item.amount ? 8 : 0, item.amount / dayMax * 100)}%` }} /></div>
                <strong>{number(item.amount)}</strong>
              </div>
            ))}
          </div>
          <div className="chart-foot"><span><i className="chart-legend-dot" />Total egresado hoy</span><b>{number(shifts.reduce((sum, item) => sum + item.amount, 0))} unidades</b></div>
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="panel lowstock-panel">
          <div className="panel-heading"><div><span className="eyebrow">ATENCIÓN PRIORITARIA</span><h2>Stock crítico</h2><p>Medicamentos bajo el mínimo definido</p></div><span className="panel-icon icon-warning"><AlertTriangle size={18} /></span></div>
          {low.length ? (
            <div className="critical-list">
              {low.map((item) => (
                <div className="critical-item" key={item.id}>
                  <span className="medicine-symbol"><Package size={16} /></span>
                  <span className="critical-name"><b>{item.descripcion}</b><small>{item.concentracion} · {item.forma_farmaceutica}</small></span>
                  <span className="critical-stock"><b>{number(item.pharmacyStock)}</b><small>Mín. {number(item.stock_minimo)}</small></span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact-empty"><span className="empty-check"><Check size={17} /></span><b>Inventario en niveles adecuados</b><small>No hay medicamentos por debajo del mínimo.</small></div>
          )}
          <button className="text-link" onClick={onInventory}>Ver inventario completo <span>→</span></button>
        </article>

        <article className="panel recent-panel" style={{ marginTop: 0 }}>
          <div className="panel-heading"><div><span className="eyebrow">GESTIÓN DIARIA</span><h2>Accesos rápidos</h2></div><span className="today-label"><i />En línea</span></div>
          <div className="quick-actions" style={{ gridTemplateColumns: '1fr' }}>
            <button onClick={onPrescriptions}><span className="quick-icon quick-blue"><ArrowUpFromLine size={19} /></span><span><b>Bandeja de recetas</b><small>Revisar disponibilidad física y entregar</small></span><span className="quick-arrow">→</span></button>
            <button onClick={onInventory}><span className="quick-icon quick-green"><ArrowDownToLine size={19} /></span><span><b>Consultar inventario</b><small>Saldos, lotes y carga desde Excel</small></span><span className="quick-arrow">→</span></button>
            <button onClick={onCount}><span className="quick-icon quick-amber"><ClipboardCheck size={19} /></span><span><b>Conteo físico</b><small>Comparar saldo real con el sistema</small></span><span className="quick-arrow">→</span></button>
          </div>
        </article>
      </section>
    </>
  );
}

function InventoryPage({ medicines, query, setQuery, onImportSelect, onExport, onShowBatches, busy, user }) {
  const canImport = userHasAnyPerm(user, ['inventory:import']);
  const now = new Date();
  return (
    <>
      <div className="welcome-row page-title-row">
        <div><span className="eyebrow">FARMACIA Y BODEGA</span><h1>Inventario de medicamentos</h1><p>Existencias actuales, lotes por orden de llegada y fechas de caducidad.</p></div>
      </div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-field">
            <Search size={17} />
            <input placeholder="Buscar medicamento, forma, lote…" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Limpiar búsqueda"><X size={14} /></button>}
          </div>
          <div className="toolbar-actions">
            {canImport && (
              <label className="secondary-button upload-button">
                <Upload size={15} />{busy ? 'Leyendo…' : 'Importar Excel / CSV'}
                <input type="file" accept=".xlsx,.xls,.csv" onChange={onImportSelect} disabled={busy} />
              </label>
            )}
            <button className="secondary-button" onClick={onExport}><FileSpreadsheet size={16} />Exportar</button>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Medicamento</th><th>Lote · caducidad</th><th>Farmacia</th><th>Bodega</th><th>Lotes</th><th>Estado</th></tr></thead>
            <tbody>
              {medicines.map((item) => {
                const expired = item.fecha_caducidad && new Date(item.fecha_caducidad) < now;
                const low = item.pharmacyStock <= item.stock_minimo;
                const activeBatches = item.batches?.length || 0;
                return (
                  <tr key={item.id}>
                    <td><div className="medicine-cell"><span className="medicine-symbol"><Package size={16} /></span><span><b>{item.descripcion}</b><small>{item.forma_farmaceutica} · {item.concentracion}</small></span></div></td>
                    <td><b className="lot-label">{item.lote || '—'}</b><small className="table-subline">{dateOnly(item.fecha_caducidad)}</small></td>
                    <td><b className={low ? 'stock-number stock-low' : 'stock-number'}>{number(item.pharmacyStock)}</b><small className="table-subline">mín. {number(item.stock_minimo)}</small></td>
                    <td><b className="stock-number">{number(item.warehouseStock)}</b><small className="table-subline">unidades</small></td>
                    <td><button type="button" className="secondary-button count-action" onClick={() => onShowBatches(item)}><Layers size={13} />{activeBatches} {activeBatches === 1 ? 'lote' : 'lotes'}</button></td>
                    <td><span className={`status-pill ${expired ? 'status-expired' : low ? 'status-low' : 'status-ok'}`}><i />{expired ? 'Caducado' : low ? 'Stock bajo' : 'En rango'}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!medicines.length && <div className="empty-state"><span className="empty-check"><Search size={17} /></span><b>No hay resultados</b><small>Ajusta la búsqueda o importa un catálogo Excel.</small></div>}
        </div>
        <div className="table-footer"><span>Mostrando <b>{medicines.length}</b> medicamentos</span><span>Salida automática por orden de llegada</span></div>
      </section>
    </>
  );
}

function KardexPage({ medicines, movements, totals, month, setMonth, query, setQuery, onExport }) {
  return (
    <>
      <div className="welcome-row page-title-row"><div><span className="eyebrow">CONTROL MENSUAL · INFORME GPR</span><h1>Kardex mensual</h1><p>Resumen de ingresos, egresos y saldos de farmacia y bodega.</p></div><button className="primary-button" onClick={onExport}><FileDown size={17} />Exportar matriz Excel</button></div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <label className="month-field"><CalendarDays size={16} /><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
          <div className="search-field">
            <Search size={17} />
            <input placeholder="Buscar medicamento…" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Limpiar búsqueda"><X size={14} /></button>}
          </div>
        </div>
        <div className="table-scroll">
          <table className="kardex-table">
            <thead>
              <tr><th rowSpan="2">Descripción / presentación</th><th className="group-head" colSpan="5">MOVIMIENTOS DEL MES</th><th className="group-head group-pharmacy" colSpan="3">SALDOS ACTUALES</th></tr>
              <tr><th>Ingreso</th><th>CE</th><th>E</th><th>Noche</th><th>Egreso total</th><th>Farmacia</th><th>Bodega</th><th>Total</th></tr>
            </thead>
            <tbody>
              {medicines.map((item) => {
                const entry = totals.get(item.id) || {};
                const consumed = (entry.ce || 0) + (entry.e || 0) + (entry.night || 0) + (entry.other || 0);
                return (
                  <tr key={item.id}>
                    <td><div className="medicine-cell"><span><b>{item.descripcion}</b><small>{item.forma_farmaceutica} · {item.concentracion} · {item.presentacion}</small></span></div></td>
                    <td>{number(entry.receipts)}</td><td>{number(entry.ce)}</td><td>{number(entry.e)}</td><td>{number(entry.night)}</td>
                    <td className="total-cell">{number(consumed)}</td><td className="balance-cell">{number(item.pharmacyStock)}</td><td>{number(item.warehouseStock)}</td><td className="balance-cell">{number(item.pharmacyStock + item.warehouseStock)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!medicines.length && <div className="empty-state"><b>Sin medicamentos para este filtro</b></div>}
        </div>
        <div className="table-footer"><span><b>{movements.length}</b> movimientos del periodo consultado</span><span>Los saldos se recalculan con cada movimiento</span></div>
      </section>
      <div className="gpr-summary"><div><span>Consumo recetas</span><b>{number(movements.filter((item) => item.type === 'DISPENSING' && item.recipeNo).reduce((sum, item) => sum + item.quantity, 0))}</b></div><div><span>Ingresos registrados</span><b>{number(movements.filter((item) => ['RECEIPT', 'WAREHOUSE_TO_PHARMACY'].includes(item.type)).reduce((sum, item) => sum + item.quantity, 0))}</b></div><div><span>Saldo consolidado</span><b>{number(medicines.reduce((sum, item) => sum + item.pharmacyStock + item.warehouseStock, 0))}</b></div></div>
    </>
  );
}

function DispensePage({ movements, onPrint, onInbox, onMove, onImportSelect, busy, user }) {
  const canMove = userHasAnyPerm(user, ['inventory:create', 'warehouse:receive', 'warehouse:transfer']);
  const canImport = userHasAnyPerm(user, ['inventory:import']);
  const dayMovements = [...movements]
    .filter((item) => ['DISPENSING', 'RECEIPT', 'WAREHOUSE_TO_PHARMACY'].includes(item.type))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const issued = dayMovements.filter((item) => item.type === 'DISPENSING');
  const received = dayMovements.filter((item) => item.type === 'RECEIPT' || item.type === 'WAREHOUSE_TO_PHARMACY');
  const totals = ['CE', 'E', 'NOCHE'].map((shift) => ({
    shift,
    amount: issued.filter((item) => item.shift === shift).reduce((sum, item) => sum + item.quantity, 0),
  }));
  const receivedTotal = received.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
      <div className="welcome-row page-title-row">
        <div>
          <span className="eyebrow">OPERACIÓN DE VENTANILLA</span>
          <h1>Registro del día y cierre</h1>
          <p>Registra ingresos por orden de llegada, carga medicamentos desde Excel y genera el acta oficial del día.</p>
        </div>
        <div className="toolbar-actions">
          {canMove && (
            <button className="primary-button" onClick={() => onMove('RECEIPT')}>
              <Plus size={16} />Registrar ingreso
            </button>
          )}
          {canImport && (
            <label className="secondary-button upload-button">
              <Upload size={15} />{busy ? 'Leyendo…' : 'Importar Excel'}
              <input type="file" accept=".xlsx,.xls,.csv" onChange={onImportSelect} disabled={busy} />
            </label>
          )}
          <button className="secondary-button" onClick={onPrint} disabled={busy}>
            <Printer size={16} />Generar acta PDF
          </button>
          <button className="secondary-button" onClick={onInbox}>
            <ClipboardList size={16} />Recetas por entregar
          </button>
        </div>
      </div>

      <div className="shift-summary">
        {totals.map((entry) => (
          <div className="shift-card" key={entry.shift}>
            <span>{entry.shift === 'CE' ? 'Consulta Externa (CE)' : entry.shift === 'E' ? 'Emergencia (E)' : 'Turno Nocturno'}</span>
            <b>{number(entry.amount)}</b>
            <small>unidades entregadas</small>
          </div>
        ))}
        <div className="shift-card">
          <span>Ingresos de hoy</span>
          <b>{number(receivedTotal)}</b>
          <small>unidades recibidas</small>
        </div>
        <div className="shift-card shift-card-total">
          <span>Total despachado hoy</span>
          <b>{number(issued.reduce((sum, item) => sum + item.quantity, 0))}</b>
          <small>unidades · {dayMovements.length} movimientos</small>
        </div>
      </div>

      <section className="panel table-panel daily-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">ORDEN CRONOLÓGICO DE LLEGADA</span>
            <h2>Registro del día (ingresos y entregas)</h2>
          </div>
          <span className="today-label">{dateOnly(new Date())}</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Tipo</th><th>Hora</th><th>Medicamento</th><th>Lote</th><th>Turno / Origen</th><th>Receta / Nota</th><th>Cantidad</th><th>Responsable</th></tr>
            </thead>
            <tbody>
              {dayMovements.map((item) => {
                const isDispense = item.type === 'DISPENSING';
                return (
                  <tr key={item.id}>
                    <td>
                      <span className={`status-pill ${isDispense ? 'status-low' : 'status-ok'}`}>
                        <i />{isDispense ? 'Entrega' : 'Ingreso'}
                      </span>
                    </td>
                    <td>{new Date(item.createdAt).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}</td>
                    <td><div className="medicine-cell"><span><b>{item.medicine.descripcion}</b><small>{item.medicine.concentracion}</small></span></div></td>
                    <td><span className="role-tag">{item.lotNumber || '—'}</span></td>
                    <td><span className="shift-tag">{isDispense ? item.shift : (item.type === 'WAREHOUSE_TO_PHARMACY' ? 'Bodega → Farmacia' : 'Ingreso directo')}</span></td>
                    <td>{item.recipeNo || item.notes || '—'}</td>
                    <td><b>{number(item.quantity)}</b></td>
                    <td>{item.user.name}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!dayMovements.length && (
            <div className="empty-state">
              <span className="empty-check"><ClipboardList size={17} /></span>
              <b>Sin movimientos registrados hoy</b>
              <small>Los ingresos y entregas de hoy aparecerán aquí en orden de llegada.</small>
            </div>
          )}
        </div>
        <div className="daily-closure">
          <div>
            <span className="closure-icon"><ClipboardCheck size={18} /></span>
            <span><b>Acta oficial de cierre diario</b><small>Genera el documento PDF formal con ingresos, entregas por turno y firmas.</small></span>
          </div>
          <button className="primary-button" onClick={onPrint} disabled={busy}><Printer size={16} />Generar acta PDF</button>
        </div>
      </section>
    </>
  );
}

function CountPage({ medicines, onCount }) {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const term = normalizeSearch(search.trim());
    if (!term) return medicines;
    return medicines.filter((item) =>
      normalizeSearch(`${item.descripcion} ${item.forma_farmaceutica} ${item.concentracion}`).includes(term));
  }, [medicines, search]);

  return (
    <>
      <div className="welcome-row page-title-row"><div><span className="eyebrow">CIERRE DE TURNO</span><h1>Conteo físico</h1><p>Compara el inventario real con el saldo disponible en el sistema.</p></div><span className="today-label"><CalendarDays size={14} />{dateOnly(new Date())}</span></div>
      <div className="count-instruction"><ClipboardCheck size={19} /><span><b>Conteo al cierre de jornada</b><small>Registra el conteo por medicamento. Si existe diferencia, agrega una observación para documentar el ajuste.</small></span></div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-field">
            <Search size={17} />
            <input placeholder="Buscar medicamento para conteo…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Limpiar búsqueda"><X size={14} /></button>}
          </div>
          <span className="today-label">{filtered.length} medicamentos</span>
        </div>
        <div className="table-scroll"><table><thead><tr><th>Medicamento</th><th>Saldo sistema</th><th>Stock mínimo</th><th>Estado</th><th>Conteo</th></tr></thead><tbody>
        {filtered.map((item) => <tr key={item.id}><td><div className="medicine-cell"><span className="medicine-symbol"><Package size={16} /></span><span><b>{item.descripcion}</b><small>{item.concentracion} · {item.forma_farmaceutica}</small></span></div></td><td><b>{number(item.pharmacyStock)}</b></td><td>{number(item.stock_minimo)}</td><td><span className={`status-pill ${item.pharmacyStock <= item.stock_minimo ? 'status-low' : 'status-ok'}`}><i />{item.pharmacyStock <= item.stock_minimo ? 'Stock bajo' : 'En rango'}</span></td><td><button className="secondary-button count-action" onClick={() => onCount(item)}><ClipboardCheck size={15} />Ingresar conteo</button></td></tr>)}
      </tbody></table>
      {!filtered.length && <div className="empty-state"><b>{medicines.length ? 'No hay coincidencias con esa búsqueda' : 'El inventario está vacío'}</b><small>{medicines.length ? 'Prueba con otro nombre o limpia el filtro.' : 'Importa medicamentos para empezar el conteo físico.'}</small></div>}</div></section>
    </>
  );
}

function prescriptionExpired(prescription) {
  const expiry = new Date(prescription.prescribedAt);
  expiry.setUTCDate(expiry.getUTCDate() + prescription.validityDays);
  expiry.setUTCHours(23, 59, 59, 999);
  return Date.now() > expiry.getTime();
}

function filterPrescriptions(list, termRaw) {
  const term = normalizeSearch(termRaw.trim());
  if (!term) return list;
  return list.filter((p) => {
    const meds = (p.items || []).map((i) => i.medicine?.descripcion || '').join(' ');
    return normalizeSearch(`${p.recipeNo} ${p.patientName} ${p.documentId} ${p.medicalRecord} ${meds}`).includes(term);
  });
}

function DoctorPrescriptionsPage({ prescriptions, busy, onNew, onPdf }) {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => filterPrescriptions(prescriptions, search), [prescriptions, search]);
  return (
    <>
      <div className="welcome-row page-title-row">
        <div><span className="eyebrow">PORTAL DEL PROFESIONAL MÉDICO · {prescriptions[0]?.establishment || 'UNIDAD MÉDICA'}</span><h1>Crear receta</h1><p>Crea recetas médicas ambulatorias para su verificación y despacho en Farmacia.</p></div>
        <button className="primary-button" onClick={onNew}><Plus size={17} />Crear receta</button>
      </div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-field">
            <Search size={17} />
            <input placeholder="Buscar por Nro. receta, paciente, cédula o medicamento…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Limpiar búsqueda"><X size={14} /></button>}
          </div>
        </div>
        <PrescriptionTable prescriptions={filtered} role="MEDICO" busy={busy} onPdf={onPdf} />
      </section>
    </>
  );
}

function PrescriptionInboxPage({ prescriptions, busy, onPdf, onAttend, canCreate, onNew }) {
  const [status, setStatus] = useState('PENDING');
  const [search, setSearch] = useState('');
  const pendingCount = prescriptions.filter((p) => p.status === 'PENDING').length;
  const verifiedCount = prescriptions.filter((p) => p.status === 'VERIFIED').length;
  const dispatchedCount = prescriptions.filter((p) => p.status === 'DISPATCHED').length;
  const filtered = useMemo(
    () => filterPrescriptions(prescriptions.filter((p) => p.status === status), search),
    [prescriptions, status, search],
  );

  return (
    <>
      <div className="welcome-row page-title-row">
        <div><span className="eyebrow">RECEPCIÓN Y DESPACHO · VENTANILLA</span><h1>Bandeja de recetas</h1><p>Toda receta debe pasar primero por verificación física en farmacia antes de entregarse.</p></div>
        <div className="toolbar-actions">
          {canCreate && <button className="primary-button" onClick={onNew}><Plus size={16} />Crear receta</button>}
          <span className="today-label"><ClipboardCheck size={14} />{pendingCount + verifiedCount} activas</span>
        </div>
      </div>
      <section className="panel table-panel">
        <div className="prescription-tabs">
          <button className={status === 'PENDING' ? 'prescription-tab active-tab' : 'prescription-tab'} onClick={() => setStatus('PENDING')}>Pendientes de verificación <b>{pendingCount}</b></button>
          <button className={status === 'VERIFIED' ? 'prescription-tab active-tab' : 'prescription-tab'} onClick={() => setStatus('VERIFIED')}>Verificadas (por entregar) <b>{verifiedCount}</b></button>
          <button className={status === 'DISPATCHED' ? 'prescription-tab active-tab' : 'prescription-tab'} onClick={() => setStatus('DISPATCHED')}>Despachadas <b>{dispatchedCount}</b></button>
        </div>
        <div className="table-toolbar">
          <div className="search-field">
            <Search size={17} />
            <input placeholder="Buscar por Nro. receta, paciente, cédula o medicamento…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Limpiar búsqueda"><X size={14} /></button>}
          </div>
        </div>
        <PrescriptionTable prescriptions={filtered} role="PHARMACY" busy={busy} onPdf={onPdf} onAttend={onAttend} />
      </section>
    </>
  );
}

function PrescriptionTable({ prescriptions, role, busy, onPdf, onAttend }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Receta / servicio</th><th>Paciente</th><th>Medicamentos</th><th>Médico tratante</th><th>Vigencia / estado</th><th>Acciones</th></tr></thead>
        <tbody>
          {prescriptions.map((prescription) => {
            const expired = prescription.status !== 'DISPATCHED' && prescriptionExpired(prescription);
            const statusLabel = prescription.status === 'DISPATCHED'
              ? 'Despachada'
              : prescription.status === 'VERIFIED'
                ? 'Verificada'
                : expired ? 'Vencida' : 'Pendiente';
            const statusClass = prescription.status === 'DISPATCHED' || prescription.status === 'VERIFIED'
              ? 'status-ok'
              : expired ? 'status-expired' : 'status-low';
            return (
              <tr key={prescription.id}>
                <td><b>{prescription.recipeNo}</b><small className="table-subline">{prescription.service} · {dateOnly(prescription.prescribedAt)}</small></td>
                <td><b>{prescription.patientName}</b><small className="table-subline">CI: {prescription.documentId} · HC: {prescription.medicalRecord}</small></td>
                <td>{prescription.items.map((item) => `${item.medicine.descripcion} × ${item.quantity}`).join(', ')}</td>
                <td><b>{prescription.createdBy.name}</b><small className="table-subline">Reg. {prescription.createdBy.professionalRegistry}</small></td>
                <td>
                  <span className={`status-pill ${statusClass}`}><i />{statusLabel}</span>
                  <small className="table-subline">
                    {prescription.status === 'DISPATCHED' && prescription.dispatchedAt
                      ? dateOnly(prescription.dispatchedAt)
                      : `Validez: ${prescription.validityDays} días`}
                  </small>
                </td>
                <td>
                  <div className="prescription-actions">
                    <button className="secondary-button count-action" onClick={() => onPdf(prescription)} disabled={busy}><FileText size={14} />Ver PDF</button>
                    {role === 'PHARMACY' && prescription.status === 'PENDING' && (
                      <button className="primary-button count-action" onClick={() => onAttend(prescription)} disabled={busy || expired}>
                        <ClipboardCheck size={14} />Verificar física
                      </button>
                    )}
                    {role === 'PHARMACY' && prescription.status === 'VERIFIED' && (
                      <button className="primary-button count-action" onClick={() => onAttend(prescription)} disabled={busy || expired}>
                        <Check size={14} />Entregar
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
          {!prescriptions.length && (
            <tr><td colSpan="6"><div className="empty-state"><span className="empty-check"><FileText size={17} /></span><b>{role === 'PHARMACY' ? 'No hay recetas en esta pestaña' : 'Aún no has creado recetas'}</b><small>Las recetas aparecerán aquí en tiempo real.</small></div></td></tr>
          )}
        </tbody>
      </table>
      <div className="table-footer"><span><b>{prescriptions.length}</b> recetas</span><span>PDF oficial disponible en todo momento</span></div>
    </div>
  );
}

function AuditPage({ audits }) {
  return (
    <>
      <div className="welcome-row page-title-row"><div><span className="eyebrow">TRAZABILIDAD INSTITUCIONAL</span><h1>Registro de auditoría</h1><p>Historial de movimientos y operaciones con usuario, fecha, acción y detalle.</p></div><span className="today-label"><ShieldCheck size={14} />Últimos 200 eventos</span></div>
      <section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Detalle del movimiento</th></tr></thead><tbody>
        {audits.map((entry) => <tr key={entry.id}><td>{new Date(entry.createdAt).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' })}</td><td><b>{entry.user.name}</b></td><td><span className="role-tag">{entry.action}</span></td><td>{entry.details}</td></tr>)}
      </tbody></table>
      {!audits.length && <div className="empty-state"><b>Sin eventos registrados</b><small>Los movimientos de inventario se mostrarán aquí.</small></div>}</div>
        <div className="table-footer"><span><b>{audits.length}</b> eventos auditables</span><span>Acceso restringido a perfiles de supervisión</span></div>
      </section>
    </>
  );
}

function UsersAndRolesPage({ users, roles, canManageUsers, canManageRoles, onAddUser, onEditUser, onAddRole, onEditRole }) {
  const [tab, setTab] = useState('users');
  return (
    <>
      <div className="welcome-row page-title-row">
        <div><span className="eyebrow">ADMINISTRACIÓN DE ACCESOS</span><h1>Usuarios, roles y permisos</h1><p>Administra las cuentas del personal y define qué acciones puede realizar cada perfil.</p></div>
        <div className="toolbar-actions">
          {tab === 'users' && canManageUsers && <button className="primary-button" onClick={onAddUser}><Plus size={17} />Nuevo usuario</button>}
          {tab === 'roles' && canManageRoles && <button className="primary-button" onClick={onAddRole}><Plus size={17} />Nuevo rol</button>}
        </div>
      </div>

      <section className="panel table-panel">
        <div className="prescription-tabs">
          <button className={tab === 'users' ? 'prescription-tab active-tab' : 'prescription-tab'} onClick={() => setTab('users')}>Usuarios <b>{users.length}</b></button>
          <button className={tab === 'roles' ? 'prescription-tab active-tab' : 'prescription-tab'} onClick={() => setTab('roles')}>Roles y permisos <b>{roles.length}</b></button>
        </div>

        {tab === 'users' && (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Registro prof.</th><th>Estado</th><th>Creación</th><th></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><b>@{u.username}</b></td>
                    <td>{u.name}</td>
                    <td><span className="role-tag">{u.roleName || u.role}</span></td>
                    <td>{u.professionalRegistry || '—'}</td>
                    <td><span className={`status-pill ${u.active ? 'status-ok' : 'status-low'}`}><i />{u.active ? 'Activo' : 'Inactivo'}</span></td>
                    <td>{dateOnly(u.createdAt)}</td>
                    <td>{canManageUsers && <button className="secondary-button count-action" onClick={() => onEditUser(u)}><Edit3 size={13} />Editar</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'roles' && (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Código</th><th>Nombre</th><th>Descripción</th><th>Permisos</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.id}>
                    <td><span className="role-tag">{r.code}</span></td>
                    <td><b>{r.name}</b>{r.isSystem && <small className="table-subline">Rol base del sistema</small>}</td>
                    <td>{r.description || '—'}</td>
                    <td><b>{r.permissions?.length || 0}</b> permisos</td>
                    <td><span className={`status-pill ${r.active ? 'status-ok' : 'status-low'}`}><i />{r.active ? 'Activo' : 'Inactivo'}</span></td>
                    <td>{canManageRoles && <button className="secondary-button count-action" onClick={() => onEditRole(r)}><Edit3 size={13} />Permisos</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Modal({ title, subtitle, onClose, children, className = '', closeOnBackdrop = false, error = '' }) {
  return (
    <div className={`modal-backdrop ${className}`} onMouseDown={(event) => { if (closeOnBackdrop && event.target === event.currentTarget) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <div><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div>
          <button className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={18} /></button>
        </div>
        {error && <div className="form-error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        {children}
      </section>
    </div>
  );
}

export default App;
