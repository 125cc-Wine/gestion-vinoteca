'use client'
import DescuentosCliente, { type ReglaCliente } from './DescuentosCliente'
import DatosEntrega, { type DatosEntregaPortal } from '@/components/DatosEntrega'
import { textoAcceso } from '@/lib/portalMensaje'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Cliente, Venta } from '@/types'
import { onOverlayMouseDown, onOverlayClick } from '@/lib/overlayClose'
import { labelComprobante } from '@/lib/labelComprobante'
import { esAjusteEdicion } from '@/lib/cobrosResumen'
import { ChequesRecibidosFieldset, nuevoChequeRecibido, sumaCheques, chequesCompletos, type ChequeRecibido } from '@/components/ChequesRecibidosFieldset'

const MEDIOS_PAGO_COBRO = ['Efectivo', 'Transferencia', 'Tarjeta Débito', 'Tarjeta Crédito', 'QR', 'MercadoPago', 'Cheque']

const TIPOS = [
  { value: 'consumidor_final',    label: 'Consumidor final' },
  { value: 'responsable_inscripto', label: 'Resp. Inscripto' },
  { value: 'revendedor',          label: 'Revendedor' },
  { value: 'mayorista',           label: 'Mayorista' },
  { value: 'gastronomia',         label: 'Gastronomía' },
  { value: 'otro',                label: 'Otro' },
]

interface MovCtaCte {
  id: string; tipo: string; concepto: string; monto: number
  saldo_anterior?: number; saldo_nuevo?: number; fecha?: string; created_at: string
}

interface VendedorMini { id: string; nombre: string; tipo: string; activo: boolean }

const EMPTY: Omit<Cliente, 'id' | 'created_at'> = {
  empresa: 'aroma', nombre: '', apellido: '', razon_social: '', cuit: '',
  email: '', telefono: '', direccion: '', tipo: 'consumidor_final',
  saldo: 0, limite_credito: 0, notas: '', activo: true, vendedor_id: null,
}

// ─── Design tokens ──────────────────────────────────────────────────────────
const T = {
  bg:      '#F5F1EC',
  surface: '#FFFFFF',
  border:  '#DDD0C0',
  border2: '#C8BAA8',
  text:    '#1A1210',
  muted:   '#6B5D55',
  dim:     '#A89888',
  wine:    '#800000',
  wineBg:  'rgba(128,0,0,0.07)',
  wineBd:  'rgba(128,0,0,0.18)',
  brown:   '#633A2C',
  brownBg: 'rgba(99,58,44,0.08)',
  brownBd: 'rgba(99,58,44,0.22)',
  gold:    '#B88A2C',
  goldBg:  'rgba(184,138,44,0.08)',
  goldBd:  'rgba(184,138,44,0.22)',
  green:   '#2D7A4F',
  greenBg: 'rgba(45,122,79,0.08)',
  greenBd: 'rgba(45,122,79,0.22)',
  red:     '#C03030',
  redBg:   'rgba(192,48,48,0.08)',
  redBd:   'rgba(192,48,48,0.22)',
  blue:    '#2B5EA0',
  blueBg:  'rgba(43,94,160,0.08)',
  blueBd:  'rgba(43,94,160,0.22)',
  amber:   '#A07010',
  amberBg: 'rgba(160,112,16,0.07)',
  amberBd: 'rgba(160,112,16,0.22)',
}

function Badge({ color, bg, border, children }: { color: string; bg: string; border: string; children: React.ReactNode }) {
  return (
    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, color, background: bg, border: `1px solid ${border}` }}>
      {children}
    </span>
  )
}

function tipoBadge(tipo: string) {
  const label = TIPOS.find(t => t.value === tipo)?.label || tipo
  if (tipo === 'consumidor_final')     return <Badge color={T.amber}  bg={T.amberBg}  border={T.amberBd}>{label}</Badge>
  if (tipo === 'responsable_inscripto') return <Badge color={T.blue}   bg={T.blueBg}   border={T.blueBd}>{label}</Badge>
  if (tipo === 'revendedor')           return <Badge color={T.wine}   bg={T.wineBg}   border={T.wineBd}>{label}</Badge>
  if (tipo === 'mayorista')            return <Badge color={T.brown}  bg={T.brownBg}  border={T.brownBd}>{label}</Badge>
  if (tipo === 'gastronomia')          return <Badge color={T.green}  bg={T.greenBg}  border={T.greenBd}>{label}</Badge>
  return <Badge color={T.dim} bg="rgba(168,152,136,0.10)" border="rgba(168,152,136,0.28)">{label}</Badge>
}

function BadgePago({ estado, montoPagado }: { estado: string; montoPagado?: number }) {
  if (estado === 'pagado')          return <Badge color={T.green} bg={T.greenBg} border={T.greenBd}>Pagado</Badge>
  if ((montoPagado ?? 0) > 0)       return <Badge color={T.amber} bg={T.amberBg} border={T.amberBd}>Parcial</Badge>
  if (estado === 'pendiente')       return <Badge color={T.amber} bg={T.amberBg} border={T.amberBd}>Pendiente</Badge>
  if (estado === 'cuenta_corriente') return <Badge color={T.blue}  bg={T.blueBg}  border={T.blueBd}>Cta. Cte.</Badge>
  return <span style={{ color: T.dim }}>—</span>
}

const INP: React.CSSProperties = {
  background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7,
  color: T.text, padding: '8px 11px', fontSize: 13, outline: 'none',
  width: '100%', boxSizing: 'border-box', fontFamily: 'inherit',
}

// ─── Component ──────────────────────────────────────────────────────────────
export default function ClientesPage() {
  const router = useRouter()
  const [empresa, setEmpresa] = useState('aroma')
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [loading, setLoading] = useState(true)
  const [filtrTipo, setFiltrTipo] = useState('')
  const [filtrVendedor, setFiltrVendedor] = useState('')
  const [sortCampo, setSortCampo] = useState<'nombre' | 'saldo' | ''>('')
  const [sortDir, setSortDir]     = useState<'asc' | 'desc'>('asc')
  // Click en el encabezado de una columna: ordena por ella; si ya está activa,
  // invierte la dirección (mismo patrón que /productos).
  function toggleSort(campo: 'nombre' | 'saldo') {
    if (sortCampo === campo) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCampo(campo); setSortDir(campo === 'saldo' ? 'desc' : 'asc') }
  }
  const [vendedores, setVendedores] = useState<VendedorMini[]>([])

  // Modal edición
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState<typeof EMPTY>({ ...EMPTY })
  const [editId, setEditId] = useState<string | null>(null)

  // Portal de pedidos del cliente (app aparte, ver portal/ y /api/clientes/portal)
  interface PortalEstado { descuento: number | null; descuento_general: number; activo: boolean; suspendido?: boolean; datos?: DatosEntregaPortal | null; datos_at?: string | null; reglas?: ReglaCliente[]; ultimo_acceso: string | null; bloqueado_hasta: string | null; url: string | null }
  const [portal, setPortal] = useState<PortalEstado | null>(null)
  const [portalNuevo, setPortalNuevo] = useState<{ url: string; pin: string | null; portal?: string; usuario?: string | null } | null>(null)
  const [portalOcupado, setPortalOcupado] = useState(false)

  // Modal cobro manual
  const [cobroModal, setCobroModal] = useState(false)
  const [cobroCliente, setCobroCliente] = useState<Cliente | null>(null)
  const [cobroMonto, setCobroMonto] = useState(0)
  const [cobroConcepto, setCobroConcepto] = useState('Cobro cuenta corriente')
  const [cobroFecha, setCobroFecha] = useState(new Date().toISOString().split('T')[0])
  const [cobroMedioPago, setCobroMedioPago] = useState('Efectivo')
  const [cobroSplit, setCobroSplit] = useState(false)
  const [cobroMonto2, setCobroMonto2] = useState(0)
  const [cobroMedioPago2, setCobroMedioPago2] = useState('Transferencia')
  // Cheques recibidos — una lista por cada medio del split, porque un mismo
  // cobro a veces se cubre con varios cheques a fechas distintas.
  const [cobroCheques1, setCobroCheques1] = useState<ChequeRecibido[]>([nuevoChequeRecibido()])
  const [cobroCheques2, setCobroCheques2] = useState<ChequeRecibido[]>([nuevoChequeRecibido()])

  // Modal importar CSV
  const [importModal, setImportModal] = useState(false)
  const [importTexto, setImportTexto] = useState('')
  const [importPreview, setImportPreview] = useState<Record<string, string>[]>([])
  const [importando, setImportando] = useState(false)
  const [importMsg, setImportMsg] = useState('')

  // Modal historial (con tabs)
  const [histModal, setHistModal] = useState(false)
  const [histCliente, setHistCliente] = useState<Cliente | null>(null)
  const [histTab, setHistTab] = useState<'ctacte' | 'comprobantes'>('comprobantes')
  const [histMovs, setHistMovs] = useState<MovCtaCte[]>([])
  const [histCargando, setHistCargando] = useState(false)
  const [histDesde, setHistDesde] = useState('')
  const [histHasta, setHistHasta] = useState(new Date().toISOString().split('T')[0])
  const [histVentas, setHistVentas] = useState<Venta[]>([])
  const [histVentasCargando, setHistVentasCargando] = useState(false)

  // Modal pago desde comprobante
  const [pagoModal, setPagoModal] = useState(false)
  const [pagoVenta, setPagoVenta] = useState<Venta | null>(null)
  const [pagoMonto, setPagoMonto] = useState(0)
  const [pagoConcepto, setPagoConcepto] = useState('')
  const [pagoFecha, setPagoFecha] = useState(new Date().toISOString().split('T')[0])
  const [pagoMedioPago, setPagoMedioPago] = useState('Efectivo')
  const [pagoSplit, setPagoSplit] = useState(false)
  const [pagoMonto2, setPagoMonto2] = useState(0)
  const [pagoMedioPago2, setPagoMedioPago2] = useState('Transferencia')
  const [pagoGuardando, setPagoGuardando] = useState(false)
  const [pagoCheques1, setPagoCheques1] = useState<ChequeRecibido[]>([nuevoChequeRecibido()])
  const [pagoCheques2, setPagoCheques2] = useState<ChequeRecibido[]>([nuevoChequeRecibido()])

  // Cuando el medio de pago de una punta es "Cheque", el monto de esa punta
  // deja de tipearse a mano y pasa a ser la suma de los cheques cargados.
  const cobroMonto1Final = cobroMedioPago === 'Cheque' ? sumaCheques(cobroCheques1) : cobroMonto
  const cobroMonto2Final = cobroMedioPago2 === 'Cheque' ? sumaCheques(cobroCheques2) : cobroMonto2
  const pagoMonto1Final = pagoMedioPago === 'Cheque' ? sumaCheques(pagoCheques1) : pagoMonto
  const pagoMonto2Final = pagoMedioPago2 === 'Cheque' ? sumaCheques(pagoCheques2) : pagoMonto2

  const [busqueda, setBusqueda] = useState('')
  const [toast, setToast] = useState('')

  useEffect(() => {
    const e = localStorage.getItem('empresa') || 'aroma'
    setEmpresa(e); cargar(e)
  }, [])

  async function cargar(emp: string) {
    setLoading(true)
    const [res, resVend] = await Promise.all([
      fetch('/api/clientes'),
      fetch(`/api/vendedores?empresa=${emp}`),
    ])
    const data = await res.json()
    const dataVend = await resVend.json()
    setClientes(Array.isArray(data) ? data : [])
    setVendedores(Array.isArray(dataVend) ? dataVend.filter((v: VendedorMini) => v.activo) : [])
    setLoading(false)
  }

  function vendedorNombre(id: string | null | undefined) {
    if (!id) return null
    return vendedores.find(v => v.id === id)?.nombre || null
  }

  function showToast(msg: string) { setToast(msg); setTimeout(() => setToast(''), 3500) }

  // ── Importar CSV ──────────────────────────────────────────────────────────

  function parsearCSV(texto: string) {
    const lineas = texto.trim().split('\n').filter(l => l.trim())
    if (lineas.length < 2) return []
    const sep = lineas[0].includes('\t') ? '\t' : ','
    const headers = lineas[0].split(sep).map(h => h.trim().toLowerCase())

    const col = (row: string[], names: string[]) => {
      for (const n of names) {
        const i = headers.findIndex(h => h.includes(n))
        if (i >= 0) return (row[i] || '').trim()
      }
      return ''
    }

    const tipoMap: Record<string, string> = {
      'consumidor final': 'consumidor_final',
      'responsable inscripto': 'responsable_inscripto',
      'resp. inscripto': 'responsable_inscripto',
      'resp inscripto': 'responsable_inscripto',
      'monotributo': 'otro',
      'monotributista': 'otro',
      'revendedor': 'revendedor',
      'mayorista': 'mayorista',
      'gastronomia': 'gastronomia',
      'gastronomía': 'gastronomia',
    }

    return lineas.slice(1).map(l => {
      const cols = l.split(sep)
      const razon = col(cols, ['razón social', 'razon social', 'nombre'])
      const cuit = col(cols, ['cuit/cuil', 'cuit'])
      const condFiscal = col(cols, ['cond. fiscal', 'cond fiscal', 'condicion'])
      const tipo = tipoMap[condFiscal.toLowerCase()] || 'consumidor_final'
      const cuitLimpio = cuit && cuit !== '0' && cuit !== '1' ? cuit : ''
      return {
        razon_social: razon,
        nombre: razon,
        cuit: cuitLimpio,
        direccion: col(cols, ['domicilio', 'direccion', 'dirección']),
        telefono: col(cols, ['teléfono', 'telefono', 'tel']),
        email: col(cols, ['e-mail', 'email', 'mail']),
        tipo,
      }
    }).filter(r => r.razon_social)
  }

  function onImportTexto(txt: string) {
    setImportTexto(txt)
    setImportPreview(parsearCSV(txt))
    setImportMsg('')
  }

  async function confirmarImport() {
    if (!importPreview.length) return
    setImportando(true)
    const res = await fetch('/api/clientes/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empresa, clientes: importPreview }),
    })
    const data = await res.json()
    setImportando(false)
    if (data.error) { setImportMsg('Error: ' + data.error); return }
    setImportMsg(`✓ ${data.importados} clientes importados${data.errores ? `, ${data.errores} errores` : ''}`)
    cargar(empresa)
    setTimeout(() => { setImportModal(false); setImportTexto(''); setImportPreview([]); setImportMsg('') }, 2000)
  }

  // ── CRUD cliente ──────────────────────────────────────────────────────────

  function abrirNuevo() {
    setForm({ ...EMPTY, empresa: empresa as 'aroma' | 'lavid' })
    setEditId(null); setModal(true)
  }

  function abrirEditar(c: Cliente) {
    setForm({
      empresa: c.empresa, nombre: c.nombre, apellido: c.apellido || '',
      razon_social: c.razon_social || '', cuit: c.cuit || '', email: c.email || '',
      telefono: c.telefono || '', direccion: c.direccion || '', tipo: c.tipo,
      saldo: c.saldo, limite_credito: c.limite_credito || 0, notas: c.notas || '', activo: c.activo,
      vendedor_id: c.vendedor_id || null,
    })
    setEditId(c.id!); setModal(true)
    cargarPortal(c.id!)
  }

  async function cargarPortal(clienteId: string) {
    setPortal(null); setPortalNuevo(null)
    const r = await fetch(`/api/clientes/portal?cliente_id=${clienteId}`).then(x => x.json())
    if (!r.error) setPortal(r)
  }

  // compartir: reenvía el link conservando el PIN (o crea el acceso si no tenía).
  // nuevo_pin: mismo link, PIN nuevo. generar: link y PIN nuevos.
  async function portalAccion(accion: 'generar' | 'compartir' | 'nuevo_pin' | 'revocar' | 'descuento', descuento?: string) {
    if (!editId) return
    if (accion === 'generar' && portal?.activo && !confirm('Se genera un link y PIN nuevos. El link anterior deja de funcionar. ¿Seguir?')) return
    if (accion === 'nuevo_pin' && !confirm('Se genera un PIN nuevo: el que tiene deja de funcionar (el link sigue igual). ¿Seguir?')) return
    if (accion === 'revocar' && !confirm('¿Suspender el acceso de este cliente al portal? Ya no va a poder entrar, ni con su link ni con su CUIT.')) return
    setPortalOcupado(true)
    try {
      const r = await fetch('/api/clientes/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cliente_id: editId, accion, descuento }) })
      const d = await r.json()
      if (d.error) { showToast('Error: ' + d.error); return }
      const conAcceso = accion === 'generar' || accion === 'compartir' || accion === 'nuevo_pin'
      if (accion === 'revocar') setPortalNuevo(null)
      await cargarPortal(editId)
      if (conAcceso) setPortalNuevo({ url: d.url, pin: d.pin, portal: d.portal, usuario: d.usuario })
      showToast(accion === 'descuento' ? 'Descuento guardado' : accion === 'revocar' ? 'Acceso desactivado' : d.pin ? 'Acceso listo con PIN nuevo' : 'Link listo (conserva su PIN)')
    } finally { setPortalOcupado(false) }
  }

  // Abre el portal logueado como este cliente (vista de administración).
  // La ventana se abre antes del fetch para que el navegador no la bloquee.
  async function verPortalComoCliente() {
    if (!editId) return
    const w = window.open('about:blank', '_blank')
    const r = await fetch('/api/clientes/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cliente_id: editId, accion: 'admin' }) })
    const d = await r.json()
    if (d.error || !d.url) { w?.close(); showToast('Error: ' + (d.error || 'no se pudo abrir el portal')); return }
    if (w) w.location.href = d.url
    else window.location.href = d.url
  }

  function mensajePortal(nuevo: { url: string; pin: string | null; portal?: string; usuario?: string | null }) {
    return textoAcceso(form.razon_social || `${form.nombre} ${form.apellido || ''}`.trim(), form.empresa || 'aroma', nuevo)
  }

  async function guardar() {
    if (!form.nombre.trim()) { showToast('El nombre es obligatorio'); return }
    const method = editId ? 'PUT' : 'POST'
    const body = editId ? { id: editId, ...form } : form
    const res = await fetch('/api/clientes', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json()
    if (data.error) { showToast('Error: ' + data.error); return }
    setModal(false); cargar(empresa)
    showToast(editId ? 'Cliente actualizado' : 'Cliente guardado')
  }

  async function eliminar(id: string) {
    if (!confirm('¿Eliminar este cliente?')) return
    await fetch(`/api/clientes?id=${id}`, { method: 'DELETE' })
    cargar(empresa); showToast('Cliente eliminado')
  }

  // ── Cobro manual ──────────────────────────────────────────────────────────

  function abrirCobro(c: Cliente) {
    setCobroCliente(c); setCobroMonto(0)
    setCobroConcepto('Cobro cuenta corriente')
    setCobroFecha(new Date().toISOString().split('T')[0])
    setCobroMedioPago('Efectivo')
    setCobroSplit(false)
    setCobroMonto2(0)
    setCobroMedioPago2('Transferencia')
    const nombre = c.razon_social || `${c.nombre} ${c.apellido || ''}`.trim()
    setCobroCheques1([nuevoChequeRecibido(nombre)])
    setCobroCheques2([nuevoChequeRecibido(nombre)])
    setCobroModal(true)
  }

  async function guardarCobro() {
    if (!cobroCliente) return
    const monto1 = cobroMedioPago === 'Cheque' ? sumaCheques(cobroCheques1) : cobroMonto
    const monto2 = cobroSplit ? (cobroMedioPago2 === 'Cheque' ? sumaCheques(cobroCheques2) : cobroMonto2) : 0
    if (!monto1 || monto1 <= 0) { showToast('Ingresá un monto válido'); return }
    if (cobroSplit && (!monto2 || monto2 <= 0)) { showToast('Ingresá el monto del segundo medio de pago'); return }
    if (cobroMedioPago === 'Cheque' && !chequesCompletos(cobroCheques1)) { showToast('Completá N° de cheque, monto y fecha de cobro en cada cheque (medio 1)'); return }
    if (cobroSplit && cobroMedioPago2 === 'Cheque' && !chequesCompletos(cobroCheques2)) { showToast('Completá N° de cheque, monto y fecha de cobro en cada cheque (medio 2)'); return }
    const nombreCliente = cobroCliente.razon_social || `${cobroCliente.nombre} ${cobroCliente.apellido || ''}`.trim()
    const totalCobro = monto1 + monto2
    const body = cobroSplit
      ? { empresa, cliente_id: cobroCliente.id, cliente_nombre: nombreCliente, tipo: 'cobro', concepto: cobroConcepto, fecha: cobroFecha, pagos: [{ monto: monto1, medio_pago: cobroMedioPago }, { monto: monto2, medio_pago: cobroMedioPago2 }] }
      : { empresa, cliente_id: cobroCliente.id, cliente_nombre: nombreCliente, tipo: 'cobro', concepto: cobroConcepto, monto: monto1, fecha: cobroFecha, medio_pago: cobroMedioPago }
    const res = await fetch('/api/cta-cte', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (data.error) { showToast('Error: ' + data.error); return }

    const crearCheque = (ch: ChequeRecibido) => fetch('/api/cheques', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresa, tipo: 'recibido', banco: ch.banco || null, nro_cheque: ch.numero,
        monto: ch.monto, fecha_emision: cobroFecha, fecha_pago: ch.fecha,
        librador: ch.librador || nombreCliente, concepto: cobroConcepto,
        cliente_id: cobroCliente.id,
      }),
    })
    if (cobroMedioPago === 'Cheque') for (const ch of cobroCheques1) await crearCheque(ch)
    if (cobroSplit && cobroMedioPago2 === 'Cheque') for (const ch of cobroCheques2) await crearCheque(ch)

    setCobroModal(false); cargar(empresa)
    showToast(`Cobro de $${totalCobro.toLocaleString('es-AR')} registrado`)
    // Si el modal de historial de este mismo cliente está abierto, refrescarlo
    // (el saldo y los movimientos ya quedaron viejos con el cobro recién hecho).
    if (histCliente?.id === cobroCliente.id) {
      setHistCliente(prev => prev ? { ...prev, saldo: data.saldo_nuevo } : prev)
      if (histTab === 'ctacte') fetchMovimientos(cobroCliente.id!, histDesde, histHasta)
      else fetchVentas(cobroCliente.id!)
    }
  }

  // ── Historial ─────────────────────────────────────────────────────────────

  async function abrirHistorial(c: Cliente, tab: 'ctacte' | 'comprobantes' = 'comprobantes') {
    setHistCliente(c)
    setHistTab(tab)
    setHistDesde('')
    setHistHasta(new Date().toISOString().split('T')[0])
    setHistModal(true)
    if (tab === 'ctacte') {
      fetchMovimientos(c.id!, '', new Date().toISOString().split('T')[0])
    } else {
      fetchVentas(c.id!)
    }
  }

  async function fetchMovimientos(clienteId: string, desde: string, hasta: string) {
    setHistCargando(true)
    let url = `/api/cta-cte?cliente_id=${clienteId}`
    if (desde) url += `&desde=${desde}`
    if (hasta) url += `&hasta=${hasta}`
    const res = await fetch(url)
    const data = await res.json()
    setHistMovs(Array.isArray(data) ? data : [])
    setHistCargando(false)
  }

  async function fetchVentas(clienteId: string) {
    setHistVentasCargando(true)
    const res = await fetch(`/api/ventas?empresa=${empresa}&cliente_id=${clienteId}`)
    const data = await res.json()
    setHistVentas(Array.isArray(data) ? data : [])
    setHistVentasCargando(false)
  }

  function cambiarTab(tab: 'ctacte' | 'comprobantes') {
    setHistTab(tab)
    if (!histCliente) return
    if (tab === 'ctacte' && histMovs.length === 0) fetchMovimientos(histCliente.id!, histDesde, histHasta)
    if (tab === 'comprobantes' && histVentas.length === 0) fetchVentas(histCliente.id!)
  }

  // ── Pago desde comprobante ────────────────────────────────────────────────

  function abrirPagoVenta(v: Venta) {
    setPagoVenta(v)
    setPagoMonto(parseFloat((v.total - (v.monto_pagado ?? 0)).toFixed(2)))
    // "(aplicado a X)" — mismo formato que ya usa el cobro genérico de
    // Cobranzas, para que el recibo arme su propia fila "Aplicado a" en vez
    // de dejar la referencia perdida adentro de "En concepto de".
    setPagoConcepto(`Cobro cuenta corriente (aplicado a ${labelComprobante(v)})`)
    setPagoFecha(new Date().toISOString().split('T')[0])
    setPagoMedioPago('Efectivo')
    setPagoSplit(false)
    setPagoMonto2(0)
    setPagoMedioPago2('Transferencia')
    setPagoCheques1([nuevoChequeRecibido(v.cliente_nombre || '')])
    setPagoCheques2([nuevoChequeRecibido(v.cliente_nombre || '')])
    setPagoModal(true)
  }

  async function confirmarPagoVenta() {
    if (!pagoVenta) return
    const monto1 = pagoMedioPago === 'Cheque' ? sumaCheques(pagoCheques1) : pagoMonto
    const monto2 = pagoSplit ? (pagoMedioPago2 === 'Cheque' ? sumaCheques(pagoCheques2) : pagoMonto2) : 0
    if (!monto1 || monto1 <= 0) return
    if (pagoSplit && (!monto2 || monto2 <= 0)) { showToast('Ingresá el monto del segundo medio de pago'); return }
    if (pagoMedioPago === 'Cheque' && !chequesCompletos(pagoCheques1)) { showToast('Completá N° de cheque, monto y fecha de cobro en cada cheque (medio 1)'); return }
    if (pagoSplit && pagoMedioPago2 === 'Cheque' && !chequesCompletos(pagoCheques2)) { showToast('Completá N° de cheque, monto y fecha de cobro en cada cheque (medio 2)'); return }
    setPagoGuardando(true)
    const totalCobro = monto1 + monto2
    const body = pagoSplit
      ? { venta_id: pagoVenta.id, empresa, concepto: pagoConcepto, fecha: pagoFecha, pagos: [{ monto: monto1, medio_pago: pagoMedioPago }, { monto: monto2, medio_pago: pagoMedioPago2 }] }
      : { venta_id: pagoVenta.id, empresa, concepto: pagoConcepto, fecha: pagoFecha, monto: monto1, medio_pago: pagoMedioPago }
    const res = await fetch('/api/ventas/cobrar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (data.error) { setPagoGuardando(false); showToast('Error: ' + data.error); return }

    const crearCheque = (ch: ChequeRecibido) => fetch('/api/cheques', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresa, tipo: 'recibido', banco: ch.banco || null, nro_cheque: ch.numero,
        monto: ch.monto, fecha_emision: pagoFecha, fecha_pago: ch.fecha,
        librador: ch.librador || pagoVenta.cliente_nombre, concepto: pagoConcepto,
        cliente_id: pagoVenta.cliente_id || null,
      }),
    })
    if (pagoMedioPago === 'Cheque') for (const ch of pagoCheques1) await crearCheque(ch)
    if (pagoSplit && pagoMedioPago2 === 'Cheque') for (const ch of pagoCheques2) await crearCheque(ch)

    setPagoGuardando(false)
    setPagoModal(false)
    showToast(`${pagoVenta.numero}: cobrados $${totalCobro.toLocaleString('es-AR')}`)
    if (histCliente) fetchVentas(histCliente.id!)
    cargar(empresa)
    setHistCliente(prev => prev ? { ...prev, saldo: Math.max(0, prev.saldo - totalCobro) } : prev)
  }

  function copiarMensajeWhatsApp(c: Cliente) {
    const nombre = c.razon_social || `${c.nombre} ${c.apellido || ''}`.trim()
    const empNombre = empresa === 'aroma' ? 'Aroma de Vid' : 'La Vid Consultora'
    const mensaje = `Hola ${nombre}, le escribimos desde ${empNombre}.\nSu saldo pendiente es de $${c.saldo.toLocaleString('es-AR')}.\nPor favor comuníquese con nosotros para coordinar el pago.\n¡Muchas gracias!`
    if (navigator.clipboard) {
      navigator.clipboard.writeText(mensaje).then(() => showToast('Mensaje copiado al portapapeles'))
    } else {
      const url = c.telefono
        ? `https://wa.me/549${c.telefono.replace(/\D/g, '')}?text=${encodeURIComponent(mensaje)}`
        : `https://wa.me/?text=${encodeURIComponent(mensaje)}`
      window.open(url, '_blank')
    }
  }

  // ── Computed ──────────────────────────────────────────────────────────────

  const filtrados = clientes.filter(c => {
    const q = busqueda.toLowerCase()
    const matchQ = !q || `${c.nombre} ${c.apellido || ''} ${c.razon_social || ''} ${c.cuit || ''} ${c.telefono || ''}`.toLowerCase().includes(q)
    const matchTipo = !filtrTipo || c.tipo === filtrTipo
    const matchVendedor = !filtrVendedor || c.vendedor_id === filtrVendedor
    return matchQ && matchTipo && matchVendedor
  }).sort((a, b) => {
    if (!sortCampo) return 0
    if (sortCampo === 'nombre') {
      const va = `${a.nombre} ${a.apellido || ''}`.trim()
      const vb = `${b.nombre} ${b.apellido || ''}`.trim()
      return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va)
    }
    return sortDir === 'asc' ? a.saldo - b.saldo : b.saldo - a.saldo
  })

  const conSaldo = clientes.filter(c => c.saldo > 0).length
  const saldoTotal = clientes.reduce((a, c) => a + c.saldo, 0)
  // Los "(ajuste al editar)" son rebajas de un cargo, no plata cobrada.
  const totalAjustesHist = histMovs.filter(esAjusteEdicion).reduce((a, m) => a + m.monto, 0)
  const totalCobradoHist = histMovs.filter(m => (m.tipo === 'cobro' || m.tipo === 'pago') && !esAjusteEdicion(m)).reduce((a, m) => a + m.monto, 0)
  const totalCargadoHist = histMovs.filter(m => m.tipo === 'cargo').reduce((a, m) => a + m.monto, 0) - totalAjustesHist

  const OVERLAY: React.CSSProperties = {
    position: 'fixed', inset: 0, background: 'rgba(26,18,16,0.45)', backdropFilter: 'blur(4px)',
    zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  }
  const PANEL = (w = 480): React.CSSProperties => ({
    background: T.surface, border: `1px solid ${T.border2}`, borderRadius: 14, width: '100%', maxWidth: w,
    boxShadow: '0 20px 60px rgba(26,18,16,0.18)', maxHeight: '90vh', overflowY: 'auto',
  })

  return (
    <div style={{ background: T.bg, minHeight: '100vh', fontFamily: "-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif" }}>
      <style>{`
        * { box-sizing: border-box; }
        .tr:hover { background: #FDFAF6 !important; }
        .btn-row { transition: all 0.12s; }
        .btn-row:hover { border-color: ${T.border2} !important; color: ${T.muted} !important; }
        .btn-wine { transition: background 0.12s; }
        .btn-wine:hover { background: #6A0000 !important; }
        .btn-green { transition: background 0.12s; }
        .btn-green:hover { background: rgba(45,122,79,0.18) !important; }
        .btn-danger { transition: all 0.12s; }
        .btn-danger:hover { border-color: ${T.red} !important; color: ${T.red} !important; }
        input:focus, select:focus, textarea:focus { border-color: ${T.border2} !important; box-shadow: 0 0 0 3px rgba(128,0,0,0.08) !important; outline: none !important; }
        .hist-tr:hover { background: #FDFAF6 !important; }
        .venta-tr:hover { background: #FDFAF6 !important; }
        .import-tr:hover { background: #FDFAF6 !important; }
      `}</style>

      {/* Header */}
      <div style={{ background: T.surface, borderBottom: `1px solid ${T.border}`, padding: '20px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: 0 }}>Clientes</h1>
          <p style={{ fontSize: 12, color: T.muted, margin: '3px 0 0' }}>{clientes.length} clientes registrados</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 14px', fontSize: 12, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => setImportModal(true)}>
            Importar CSV
          </button>
          <button className="btn-wine" style={{ background: T.wine, color: '#FFFFFF', border: 'none', borderRadius: 8, padding: '8px 18px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} onClick={abrirNuevo}>
            + Nuevo cliente
          </button>
        </div>
      </div>

      <div style={{ padding: '24px 28px' }}>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: 12, marginBottom: 24 }}>
          {[
            { label: 'Total clientes', value: String(clientes.length), color: T.text, accentColor: '' },
            { label: 'Con saldo pendiente', value: String(conSaldo), color: T.amber, accentColor: T.amber },
            { label: 'Saldo total cuentas corrientes', value: `$${saldoTotal.toLocaleString('es-AR')}`, color: saldoTotal > 0 ? T.amber : T.text, accentColor: saldoTotal > 0 ? T.amber : '' },
          ].map(s => (
            <div key={s.label} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, padding: '16px 20px', ...(s.accentColor ? { borderLeft: `3px solid ${s.accentColor}` } : {}), boxShadow: '0 1px 3px rgba(26,18,16,0.04)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.dim, textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}>{s.label}</div>
              <div style={{ fontSize: 26, fontWeight: 700, color: s.color }}>{s.value}</div>
            </div>
          ))}
        </div>

        {/* Filter bar */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            placeholder="Buscar por nombre, CUIT, razón social, teléfono..."
            style={{ flex: 1, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 14px', fontSize: 13, color: T.text, outline: 'none', fontFamily: 'inherit' }}
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
          />
          <select
            style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 12px', fontSize: 13, color: T.text, outline: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
            value={filtrTipo}
            onChange={e => setFiltrTipo(e.target.value)}
          >
            <option value="">Todos los tipos</option>
            {TIPOS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <select
            style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 12px', fontSize: 13, color: T.text, outline: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
            value={filtrVendedor}
            onChange={e => setFiltrVendedor(e.target.value)}
          >
            <option value="">Todos los vendedores</option>
            {vendedores.map(v => <option key={v.id} value={v.id}>{v.nombre}{v.tipo === 'calle' ? ' (calle)' : ''}</option>)}
          </select>
        </div>

        {/* Table */}
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(26,18,16,0.05)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: T.bg }}>
                {['Cliente', 'Tipo', 'Email', 'Teléfono', 'CUIT', 'Saldo', 'Estado', ''].map(h => {
                  const SORT_COL: Record<string, 'nombre' | 'saldo'> = { 'Cliente': 'nombre', 'Saldo': 'saldo' }
                  const campo = SORT_COL[h]
                  const activo = campo && sortCampo === campo
                  return (
                    <th key={h} onClick={campo ? () => toggleSort(campo) : undefined}
                      style={{ padding: '10px 16px', fontSize: 11, fontWeight: 700, color: activo ? T.wine : T.dim, textTransform: 'uppercase', letterSpacing: '0.07em', textAlign: 'left', borderBottom: `1px solid ${T.border}`, cursor: campo ? 'pointer' : 'default', userSelect: 'none' }}
                      title={campo ? 'Ordenar por ' + h : undefined}>
                      {h}{activo ? (sortDir === 'asc' ? ' ↑' : ' ↓') : campo ? ' ↕' : ''}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {loading && clientes.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: '48px 0', color: T.dim, fontSize: 13 }}>Cargando...</td></tr>
              ) : filtrados.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: '48px 0', color: T.dim, fontSize: 13 }}>No hay clientes todavía</td></tr>
              ) : filtrados.map(c => (
                <tr key={c.id} className="tr" style={{ borderBottom: `1px solid ${T.border}`, transition: 'background 0.1s', cursor: 'pointer' }} onClick={() => router.push('/clientes/' + c.id)}>
                  <td style={{ padding: '11px 16px', fontSize: 13 }}>
                    <div style={{ fontWeight: 600, color: T.text }}>{c.nombre} {c.apellido || ''}</div>
                    {c.razon_social && <div style={{ fontSize: 11, color: T.muted, marginTop: 2 }}>{c.razon_social}</div>}
                    {vendedorNombre(c.vendedor_id) && (
                      <div style={{ fontSize: 10, color: T.wine, marginTop: 2, fontWeight: 600 }}>
                        Vendedor: {vendedorNombre(c.vendedor_id)}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '11px 16px' }}>{tipoBadge(c.tipo)}</td>
                  <td style={{ padding: '11px 16px', fontSize: 12, color: T.muted }}>{c.email || '—'}</td>
                  <td style={{ padding: '11px 16px', fontSize: 12, color: T.muted }}>{c.telefono || '—'}</td>
                  <td style={{ padding: '11px 16px', fontSize: 12, color: T.muted, fontFamily: 'monospace' }}>{c.cuit || '—'}</td>
                  <td style={{ padding: '11px 16px', fontSize: 13, fontWeight: 700 }}>
                    <span style={{ color: c.saldo > 0 ? T.red : c.saldo < 0 ? T.green : T.dim }}>
                      ${c.saldo.toLocaleString('es-AR')}
                    </span>
                  </td>
                  <td style={{ padding: '11px 16px' }}>
                    {c.activo
                      ? <Badge color={T.green} bg={T.greenBg} border={T.greenBd}>Activo</Badge>
                      : <Badge color={T.dim}   bg="rgba(168,152,136,0.10)" border="rgba(168,152,136,0.28)">Inactivo</Badge>
                    }
                  </td>
                  <td style={{ padding: '11px 16px' }} onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6, padding: '4px 9px', fontSize: 11, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => abrirEditar(c)}>Editar</button>
                      <button className="btn-wine" style={{ background: T.wine, border: 'none', borderRadius: 6, padding: '4px 9px', fontSize: 11, color: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }} onClick={() => abrirHistorial(c, 'comprobantes')}>Comprobantes</button>
                      <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6, padding: '4px 9px', fontSize: 11, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => abrirHistorial(c, 'ctacte')}>Cta. Cte.</button>
                      {c.saldo > 0 && <>
                        <button className="btn-green" style={{ background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 6, padding: '4px 9px', fontSize: 11, color: T.green, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }} onClick={() => abrirCobro(c)}>Cobrar</button>
                        <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6, padding: '4px 9px', fontSize: 11, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => copiarMensajeWhatsApp(c)}>WA</button>
                      </>}
                      <button className="btn-danger" style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 6, padding: '4px 9px', fontSize: 11, color: T.red, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => eliminar(c.id!)}>Eliminar</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Modal edición cliente ─────────────────────────────────────────── */}
      {modal && (
        <div style={OVERLAY} onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => { setModal(false) })}>
          <div style={PANEL(500)}>
            <div style={{ padding: '20px 24px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, background: T.surface, zIndex: 1 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.text }}>{editId ? 'Editar cliente' : 'Nuevo cliente'}</h2>
              <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dim, fontSize: 20, lineHeight: 1 }} onClick={() => setModal(false)}>×</button>
            </div>
            <div style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Nombre *</label>
                <input style={INP} value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Apellido</label>
                <input style={INP} value={form.apellido} onChange={e => setForm(f => ({ ...f, apellido: e.target.value }))} />
              </div>
              <div style={{ gridColumn: '1/-1' }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Razón social</label>
                <input style={INP} value={form.razon_social} onChange={e => setForm(f => ({ ...f, razon_social: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>CUIT</label>
                <input style={INP} value={form.cuit} onChange={e => setForm(f => ({ ...f, cuit: e.target.value }))} placeholder="20-12345678-9" />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Tipo</label>
                <select style={INP} value={form.tipo} onChange={e => setForm(f => ({ ...f, tipo: e.target.value as Cliente['tipo'] }))}>
                  {TIPOS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Vendedor</label>
                <select style={INP} value={form.vendedor_id || ''} onChange={e => setForm(f => ({ ...f, vendedor_id: e.target.value || null }))}>
                  <option value="">Sin asignar</option>
                  {vendedores.map(v => <option key={v.id} value={v.id}>{v.nombre}{v.tipo === 'calle' ? ' (calle)' : ''}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Teléfono</label>
                <input style={INP} value={form.telefono} onChange={e => setForm(f => ({ ...f, telefono: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Email</label>
                <input style={INP} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
              </div>
              <div style={{ gridColumn: '1/-1' }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Dirección</label>
                <input style={INP} value={form.direccion} onChange={e => setForm(f => ({ ...f, direccion: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Saldo cta. corriente ($)</label>
                <input type="number" style={INP} placeholder="0" value={form.saldo || ''} onChange={e => setForm(f => ({ ...f, saldo: parseFloat(e.target.value) || 0 }))} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Límite de crédito ($)</label>
                <input type="number" style={INP} placeholder="0" value={form.limite_credito || ''} onChange={e => setForm(f => ({ ...f, limite_credito: parseFloat(e.target.value) || 0 }))} />
              </div>
              <div style={{ gridColumn: '1/-1' }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Notas</label>
                <textarea style={{ ...INP, height: 68, resize: 'none' }} value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} />
              </div>

              {/* ── Portal de pedidos ── */}
              {editId && (
                <div style={{ gridColumn: '1/-1', borderTop: `1px solid ${T.border}`, paddingTop: 16, marginTop: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Portal de pedidos</span>
                    {portal && (
                      <span style={{ fontSize: 11, fontWeight: 600, color: portal.activo ? T.green : T.dim }}>
                        {portal.suspendido ? 'Suspendido (no entra ni con CUIT)' : portal.activo ? (portal.ultimo_acceso ? `Activo · último ingreso ${new Date(portal.ultimo_acceso).toLocaleDateString('es-AR')}` : 'Activo · nunca ingresó') : 'Puede entrar con su CUIT'}
                      </span>
                    )}
                  </div>
                  {!portal ? (
                    <div style={{ fontSize: 12, color: T.dim }}>Cargando…</div>
                  ) : (
                    <>
                      <label style={{ fontSize: 12, color: T.muted, display: 'block', marginBottom: 5 }}>Descuento en el portal (vacío = general, {portal.descuento_general}%)</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input key={String(portal.descuento)} type="number" min={0} max={99} style={{ ...INP, width: 110, textAlign: 'right' }} disabled={portalOcupado}
                          defaultValue={portal.descuento ?? ''} placeholder={String(portal.descuento_general)}
                          onBlur={e => { if ((e.target.value.trim() === '' ? null : Number(e.target.value)) !== portal.descuento) portalAccion('descuento', e.target.value.trim()) }} />
                        <span style={{ color: T.muted, fontSize: 13 }}>%</span>
                      </div>
                      {editId && (
                        <DescuentosCliente clienteId={editId} empresa={form.empresa || 'aroma'} reglas={portal.reglas ?? []} aviso={showToast}
                          onCambio={r => setPortal(p => p && { ...p, reglas: r })} />
                      )}
                      <div style={{ marginTop: 12, background: T.bg, borderRadius: 10, padding: '10px 12px' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Entrega (lo cargó el cliente)</div>
                        <DatosEntrega datos={portal.datos} fecha={portal.datos_at} color={{ muted: T.muted, text: T.text }} />
                      </div>
                      {portal.bloqueado_hasta && new Date(portal.bloqueado_hasta) > new Date() && (
                        <div style={{ fontSize: 12, color: T.red, marginTop: 8 }}>Bloqueado por PIN incorrecto hasta las {new Date(portal.bloqueado_hasta).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}. Generar un acceso nuevo lo desbloquea.</div>
                      )}
                      {portalNuevo && (
                        <div style={{ marginTop: 12, background: T.bg, border: `1px solid ${T.border2}`, borderRadius: 10, padding: 12 }}>
                          <div style={{ fontSize: 12, color: T.muted, marginBottom: 6 }}>Mandale esto al cliente.{portalNuevo.pin && <b> El PIN se muestra solo esta vez.</b>}</div>
                          <div style={{ fontSize: 12, wordBreak: 'break-all', color: T.text }}>{portalNuevo.url}</div>
                          {portalNuevo.pin
                            ? <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '0.2em', color: T.text, margin: '6px 0 10px' }}>PIN {portalNuevo.pin}</div>
                            : <div style={{ fontSize: 12.5, color: T.muted, margin: '6px 0 10px' }}>Conserva su PIN de siempre (no se cambió).</div>}
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <a className="btn-wine" target="_blank" rel="noreferrer"
                              href={form.telefono ? `https://wa.me/549${form.telefono.replace(/\D/g, '').replace(/^(54)?9?0?/, '')}?text=${encodeURIComponent(mensajePortal(portalNuevo))}` : `https://wa.me/?text=${encodeURIComponent(mensajePortal(portalNuevo))}`}
                              style={{ background: T.wine, color: '#FFF', borderRadius: 8, padding: '7px 14px', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>
                              Enviar por WhatsApp
                            </a>
                            <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '7px 14px', fontSize: 12, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }}
                              onClick={() => navigator.clipboard?.writeText(mensajePortal(portalNuevo)).then(() => showToast('Mensaje copiado'))}>
                              Copiar mensaje
                            </button>
                          </div>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button className="btn-row" disabled={portalOcupado} onClick={() => portalAccion('compartir')}
                          style={{ background: T.wine, border: 'none', borderRadius: 8, padding: '7px 14px', fontSize: 12, fontWeight: 600, color: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                          {portal.activo ? '📲 Reenviar link (conserva PIN)' : 'Dar acceso al portal'}
                        </button>
                        {portal.activo && (
                          <button className="btn-row" disabled={portalOcupado} onClick={() => portalAccion('nuevo_pin')} title="Si se olvidó el PIN"
                            style={{ background: T.surface, border: `1px solid ${T.border2}`, borderRadius: 8, padding: '7px 14px', fontSize: 12, fontWeight: 600, color: T.text, cursor: 'pointer', fontFamily: 'inherit' }}>
                            🔑 PIN nuevo
                          </button>
                        )}
                        {portal.activo && (
                          <button className="btn-row" disabled={portalOcupado} onClick={() => portalAccion('generar')} title="Si alguien más consiguió su link"
                            style={{ background: T.surface, border: `1px solid ${T.border2}`, borderRadius: 8, padding: '7px 14px', fontSize: 12, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }}>
                            Link y PIN nuevos
                          </button>
                        )}
                        {portal.activo && (
                          <button className="btn-row" disabled={portalOcupado} onClick={() => portalAccion('revocar')}
                            style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 8, padding: '7px 14px', fontSize: 12, color: T.red, cursor: 'pointer', fontFamily: 'inherit' }}>
                            Desactivar acceso
                          </button>
                        )}
                        <button className="btn-row" disabled={portalOcupado} onClick={verPortalComoCliente}
                          title="Abre el portal logueado como este cliente, sin link ni PIN"
                          style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 8, padding: '7px 14px', fontSize: 12, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }}>
                          👁 Ver portal como este cliente
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 16px', fontSize: 13, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => setModal(false)}>Cancelar</button>
              <button className="btn-wine" style={{ background: T.wine, color: '#FFFFFF', border: 'none', borderRadius: 8, padding: '8px 20px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} onClick={guardar}>Guardar</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal cobro manual ───────────────────────────────────────────── */}
      {cobroModal && cobroCliente && (
        <div style={OVERLAY} onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => { setCobroModal(false) })}>
          <div style={PANEL(400)}>
            <div style={{ padding: '20px 24px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, background: T.surface, zIndex: 1 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.text }}>Registrar cobro</h2>
              <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dim, fontSize: 20, lineHeight: 1 }} onClick={() => setCobroModal(false)}>×</button>
            </div>
            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ background: T.amberBg, border: `1px solid ${T.amberBd}`, borderRadius: 8, padding: '10px 14px', fontSize: 13, color: T.text }}>
                <span style={{ fontWeight: 600 }}>{cobroCliente.razon_social || `${cobroCliente.nombre} ${cobroCliente.apellido || ''}`.trim()}</span>
                {' — '}
                <span style={{ fontWeight: 700, color: T.amber }}>Saldo: ${cobroCliente.saldo.toLocaleString('es-AR')}</span>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>
                  {cobroSplit ? 'Monto — medio 1 ($) *' : 'Monto a cobrar ($) *'}
                  {cobroMedioPago === 'Cheque' && <span style={{ fontWeight: 400, color: T.dim, textTransform: 'none', letterSpacing: 0 }}> (suma de los cheques)</span>}
                </label>
                <input type="number" min="0" style={{ ...INP, ...(cobroMedioPago === 'Cheque' ? { background: T.bg, color: T.muted } : {}) }}
                  disabled={cobroMedioPago === 'Cheque'}
                  value={cobroMedioPago === 'Cheque' ? (cobroMonto1Final || '') : (cobroMonto || '')}
                  onChange={e => setCobroMonto(parseFloat(e.target.value) || 0)} placeholder="0" autoFocus />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Medio de pago</label>
                <select style={INP} value={cobroMedioPago} onChange={e => setCobroMedioPago(e.target.value)}>
                  {MEDIOS_PAGO_COBRO.map(mp => <option key={mp}>{mp}</option>)}
                </select>
              </div>

              {cobroMedioPago === 'Cheque' && (
                <ChequesRecibidosFieldset cheques={cobroCheques1} onChange={setCobroCheques1} />
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: T.muted, cursor: 'pointer' }}>
                <input type="checkbox" checked={cobroSplit} onChange={e => setCobroSplit(e.target.checked)} />
                Dividir en 2 medios de pago (ej. mitad efectivo, mitad transferencia)
              </label>

              {cobroSplit && (
                <>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>
                      Monto — medio 2 ($) *
                      {cobroMedioPago2 === 'Cheque' && <span style={{ fontWeight: 400, color: T.dim, textTransform: 'none', letterSpacing: 0 }}> (suma de los cheques)</span>}
                    </label>
                    <input type="number" min="0" style={{ ...INP, ...(cobroMedioPago2 === 'Cheque' ? { background: T.bg, color: T.muted } : {}) }}
                      disabled={cobroMedioPago2 === 'Cheque'}
                      value={cobroMedioPago2 === 'Cheque' ? (cobroMonto2Final || '') : (cobroMonto2 || '')}
                      onChange={e => setCobroMonto2(parseFloat(e.target.value) || 0)} placeholder="0" />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Medio de pago — medio 2</label>
                    <select style={INP} value={cobroMedioPago2} onChange={e => setCobroMedioPago2(e.target.value)}>
                      {MEDIOS_PAGO_COBRO.map(mp => <option key={mp}>{mp}</option>)}
                    </select>
                  </div>
                  {cobroMedioPago2 === 'Cheque' && (
                    <ChequesRecibidosFieldset cheques={cobroCheques2} onChange={setCobroCheques2} />
                  )}
                  <div style={{ fontSize: 12, color: T.text, fontWeight: 600 }}>
                    Total: ${(cobroMonto1Final + cobroMonto2Final).toLocaleString('es-AR')}
                  </div>
                </>
              )}

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Concepto</label>
                <input style={INP} value={cobroConcepto} onChange={e => setCobroConcepto(e.target.value)} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Fecha</label>
                <input type="date" style={INP} value={cobroFecha} onChange={e => setCobroFecha(e.target.value)} />
              </div>
            </div>
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 16px', fontSize: 13, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => setCobroModal(false)}>Cancelar</button>
              <button className="btn-green" style={{ background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 8, padding: '8px 20px', fontSize: 13, fontWeight: 600, color: T.green, cursor: 'pointer', fontFamily: 'inherit' }} onClick={guardarCobro}>Registrar cobro</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal historial + comprobantes ──────────────────────────────── */}
      {histModal && histCliente && (
        <div style={OVERLAY} onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => { setHistModal(false) })}>
          <div style={{ ...PANEL(760), maxHeight: '92vh' }}>

            {/* Header del modal */}
            <div style={{ padding: '20px 24px', borderBottom: `1px solid ${T.border}`, position: 'sticky', top: 0, background: T.surface, zIndex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.text }}>
                  {histCliente.razon_social || `${histCliente.nombre} ${histCliente.apellido || ''}`.trim()}
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: T.muted }}>Saldo:</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: histCliente.saldo > 0 ? T.amber : T.dim }}>
                    ${histCliente.saldo.toLocaleString('es-AR')}
                  </span>
                  {histCliente.saldo > 0 && (
                    <Badge color={T.amber} bg={T.amberBg} border={T.amberBd}>Deuda pendiente</Badge>
                  )}
                  {histCliente.id && (
                    <button
                      onClick={() => window.open(`/api/print/resumen-cuenta?cliente_id=${histCliente.id}&empresa=${empresa}`, '_blank')}
                      title="Resumen de cuenta para darle al cliente: comprobantes sin pagar, total y últimos pagos"
                      style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6, padding: '5px 11px', fontSize: 12, color: T.text, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
                      Imprimir resumen
                    </button>
                  )}
                </div>
              </div>
              <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dim, fontSize: 20, lineHeight: 1 }} onClick={() => setHistModal(false)}>×</button>
            </div>

            <div style={{ padding: '20px 24px' }}>
              {/* Tabs */}
              <div style={{ display: 'flex', gap: 2, background: T.bg, borderRadius: 8, padding: 3, border: `1px solid ${T.border}`, marginBottom: 20, width: 'fit-content' }}>
                {([['comprobantes', 'Comprobantes'], ['ctacte', 'Cuenta corriente']] as const).map(([t, label]) => (
                  <button
                    key={t}
                    onClick={() => cambiarTab(t)}
                    style={{
                      background: histTab === t ? T.wine : 'transparent',
                      color: histTab === t ? '#fff' : T.muted,
                      border: 'none', borderRadius: 6, padding: '6px 16px', fontSize: 12, fontWeight: histTab === t ? 600 : 400, cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.12s',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* ── Tab: Comprobantes ─────────────────────────────────────── */}
              {histTab === 'comprobantes' && (
                <>
                  {histVentasCargando ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: T.dim, fontSize: 13 }}>Cargando...</div>
                  ) : histVentas.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: T.dim, fontSize: 13 }}>No hay comprobantes para este cliente</div>
                  ) : (
                    <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: T.bg }}>
                            {['Número', 'Tipo', 'Fecha', 'Total', 'Estado pago', ''].map(h => (
                              <th key={h} style={{ textAlign: h === 'Total' ? 'right' : 'left', padding: '9px 14px', fontSize: 11, color: T.dim, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', borderBottom: `1px solid ${T.border}` }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {histVentas.map(v => (
                            <tr key={v.id} className="venta-tr" style={{ borderBottom: `1px solid ${T.border}`, transition: 'background 0.1s' }}>
                              <td style={{ padding: '10px 14px' }}>
                                <button
                                  onClick={() => window.open(`/api/print/venta?id=${v.id}&empresa=${v.empresa}`, '_blank')}
                                  title="Ver / imprimir comprobante"
                                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'monospace', fontWeight: 600, color: T.wine, fontSize: 11, textDecoration: 'underline' }}
                                >
                                  {v.facturado && v.nro_cbte_afip ? `Factura ${v.nro_cbte_afip}` : v.numero}
                                </button>
                                {v.facturado && v.nro_cbte_afip && (
                                  <div style={{ fontSize: 10, color: T.dim, marginTop: 1 }}>interno #{v.numero}</div>
                                )}
                              </td>
                              <td style={{ padding: '10px 14px' }}>
                                {v.tipo === 'presupuesto'
                                  ? <Badge color={T.wine} bg={T.wineBg} border={T.wineBd}>Presupuesto</Badge>
                                  : <Badge color={T.green} bg={T.greenBg} border={T.greenBd}>Remito</Badge>
                                }
                              </td>
                              <td style={{ padding: '10px 14px', color: T.muted, fontSize: 11 }}>{new Date(v.created_at!).toLocaleDateString('es-AR')}</td>
                              <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: T.text }}>${v.total.toLocaleString('es-AR')}</td>
                              <td style={{ padding: '10px 14px' }}><BadgePago estado={v.estado_pago || ''} montoPagado={v.monto_pagado} /></td>
                              <td style={{ padding: '10px 14px' }}>
                                {v.estado_pago !== 'pagado' && (
                                  <button
                                    className="btn-green"
                                    style={{ background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 6, padding: '4px 10px', fontSize: 11, color: T.green, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}
                                    onClick={() => abrirPagoVenta(v)}
                                  >
                                    Marcar pagado
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {/* ── Tab: Cuenta corriente ─────────────────────────────────── */}
              {histTab === 'ctacte' && (
                <>
                  {/* Filtros */}
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', marginBottom: 16 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Desde</label>
                      <input type="date" style={{ ...INP, width: 148 }} value={histDesde} onChange={e => setHistDesde(e.target.value)} />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Hasta</label>
                      <input type="date" style={{ ...INP, width: 148 }} value={histHasta} onChange={e => setHistHasta(e.target.value)} />
                    </div>
                    <button className="btn-wine" style={{ background: T.wine, color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => fetchMovimientos(histCliente.id!, histDesde, histHasta)}>Filtrar</button>
                    <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 14px', fontSize: 12, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => { setHistDesde(''); const h = new Date().toISOString().split('T')[0]; setHistHasta(h); fetchMovimientos(histCliente.id!, '', h) }}>Ver todo</button>
                    {histCliente.saldo > 0 && (
                      <button style={{ marginLeft: 'auto', background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 8, padding: '8px 14px', fontSize: 12, color: T.green, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }} onClick={() => abrirCobro(histCliente)}>
                        Registrar cobro
                      </button>
                    )}
                  </div>

                  {/* Resumen */}
                  {histMovs.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 16 }}>
                      {[
                        { label: 'Total cargado', value: totalCargadoHist, color: T.red, bg: T.redBg, border: T.redBd },
                        { label: 'Total cobrado', value: totalCobradoHist, color: T.green, bg: T.greenBg, border: T.greenBd },
                        { label: 'Neto período', value: totalCargadoHist - totalCobradoHist, color: totalCargadoHist - totalCobradoHist > 0 ? T.amber : T.dim, bg: T.amberBg, border: T.amberBd },
                      ].map(s => (
                        <div key={s.label} style={{ background: s.bg, border: `1px solid ${s.border}`, borderRadius: 8, padding: '10px 14px' }}>
                          <div style={{ fontSize: 10, fontWeight: 700, color: s.color, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 3 }}>{s.label}</div>
                          <div style={{ fontSize: 17, fontWeight: 700, color: s.color }}>${s.value.toLocaleString('es-AR')}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {histCargando ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: T.dim, fontSize: 13 }}>Cargando...</div>
                  ) : histMovs.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: T.dim, fontSize: 13 }}>No hay movimientos en este período</div>
                  ) : (
                    <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: T.bg }}>
                            {['Fecha', 'Tipo', 'Concepto', 'Monto', 'Saldo'].map(h => (
                              <th key={h} style={{ textAlign: h === 'Monto' || h === 'Saldo' ? 'right' : 'left', padding: '9px 14px', fontSize: 11, color: T.dim, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', borderBottom: `1px solid ${T.border}` }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {histMovs.map(m => {
                            const esCobro = m.tipo === 'cobro' || m.tipo === 'pago'
                            return (
                              <tr key={m.id} className="hist-tr" style={{ borderBottom: `1px solid ${T.border}`, transition: 'background 0.1s' }}>
                                <td style={{ padding: '10px 14px', color: T.muted, fontSize: 11 }}>{new Date(m.created_at).toLocaleDateString('es-AR')}</td>
                                <td style={{ padding: '10px 14px' }}>
                                  <Badge color={esCobro ? T.green : T.red} bg={esCobro ? T.greenBg : T.redBg} border={esCobro ? T.greenBd : T.redBd}>
                                    {esCobro ? 'Cobro' : 'Cargo'}
                                  </Badge>
                                </td>
                                <td style={{ padding: '10px 14px', color: T.text, fontSize: 13 }}>{m.concepto}</td>
                                <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: esCobro ? T.green : T.red }}>
                                  {esCobro ? '-' : '+'}${m.monto.toLocaleString('es-AR')}
                                </td>
                                <td style={{ padding: '10px 14px', textAlign: 'right', color: T.muted, fontSize: 11 }}>
                                  {m.saldo_nuevo !== undefined ? `$${m.saldo_nuevo.toLocaleString('es-AR')}` : '—'}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modal confirmar pago de comprobante ──────────────────────────── */}
      {pagoModal && pagoVenta && (
        <div style={{ ...OVERLAY, zIndex: 110 }} onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => { setPagoModal(false) })}>
          <div style={PANEL(420)}>
            <div style={{ padding: '20px 24px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, background: T.surface, zIndex: 1 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.text }}>Confirmar cobro</h2>
              <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dim, fontSize: 20, lineHeight: 1 }} onClick={() => setPagoModal(false)}>×</button>
            </div>
            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Resumen del comprobante */}
              <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 8, padding: '12px 16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontFamily: 'monospace' }}>
                    <span style={{ fontWeight: 600, color: T.text, fontSize: 13 }}>{labelComprobante(pagoVenta)}</span>
                    {pagoVenta.facturado && pagoVenta.nro_cbte_afip && (
                      <span style={{ display: 'block', fontSize: 10.5, color: T.dim, fontWeight: 400 }}>interno #{pagoVenta.numero}</span>
                    )}
                  </span>
                  <span style={{ fontSize: 12, color: T.muted }}>{new Date(pagoVenta.created_at!).toLocaleDateString('es-AR')}</span>
                </div>
                <div style={{ fontSize: 11, color: T.dim }}>
                  Total: ${pagoVenta.total.toLocaleString('es-AR')}
                  {(pagoVenta.monto_pagado ?? 0) > 0 && ` · Ya pagado: $${(pagoVenta.monto_pagado ?? 0).toLocaleString('es-AR')}`}
                </div>
                {pagoVenta.estado_pago === 'cuenta_corriente' && (
                  <div style={{ fontSize: 11, color: T.amber, marginTop: 6 }}>Se descontará del saldo en cuenta corriente del cliente</div>
                )}
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>
                  {pagoSplit ? 'Monto — medio 1' : 'Monto cobrado ahora'}
                  {pagoMedioPago === 'Cheque' && <span style={{ fontWeight: 400, color: T.dim, textTransform: 'none', letterSpacing: 0 }}> (suma de los cheques)</span>}
                </label>
                <input type="number" style={{ ...INP, ...(pagoMedioPago === 'Cheque' ? { background: T.bg, color: T.muted } : {}) }}
                  disabled={pagoMedioPago === 'Cheque'}
                  value={pagoMedioPago === 'Cheque' ? (pagoMonto1Final || '') : (pagoMonto || '')}
                  onChange={e => setPagoMonto(parseFloat(e.target.value) || 0)} />
                {!pagoSplit && pagoMonto1Final > 0 && pagoMonto1Final < (pagoVenta.total - (pagoVenta.monto_pagado ?? 0)) && (
                  <div style={{ fontSize: 11, color: T.amber, marginTop: 4 }}>
                    Pago parcial — queda pendiente ${(pagoVenta.total - (pagoVenta.monto_pagado ?? 0) - pagoMonto1Final).toLocaleString('es-AR')}.
                  </div>
                )}
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Medio de pago</label>
                <select style={INP} value={pagoMedioPago} onChange={e => setPagoMedioPago(e.target.value)}>
                  {MEDIOS_PAGO_COBRO.map(mp => <option key={mp}>{mp}</option>)}
                </select>
              </div>

              {pagoMedioPago === 'Cheque' && (
                <ChequesRecibidosFieldset cheques={pagoCheques1} onChange={setPagoCheques1} />
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: T.muted, cursor: 'pointer' }}>
                <input type="checkbox" checked={pagoSplit} onChange={e => {
                  const on = e.target.checked
                  setPagoSplit(on)
                  if (on) {
                    const restante = pagoVenta.total - (pagoVenta.monto_pagado ?? 0)
                    setPagoMonto2(Math.max(0, parseFloat((restante - pagoMonto1Final).toFixed(2))))
                  }
                }} />
                Dividir en 2 medios de pago (ej. mitad efectivo, mitad transferencia)
              </label>

              {pagoSplit && (
                <>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>
                      Monto — medio 2
                      {pagoMedioPago2 === 'Cheque' && <span style={{ fontWeight: 400, color: T.dim, textTransform: 'none', letterSpacing: 0 }}> (suma de los cheques)</span>}
                    </label>
                    <input type="number" style={{ ...INP, ...(pagoMedioPago2 === 'Cheque' ? { background: T.bg, color: T.muted } : {}) }}
                      disabled={pagoMedioPago2 === 'Cheque'}
                      value={pagoMedioPago2 === 'Cheque' ? (pagoMonto2Final || '') : (pagoMonto2 || '')}
                      onChange={e => setPagoMonto2(parseFloat(e.target.value) || 0)} />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Medio de pago — medio 2</label>
                    <select style={INP} value={pagoMedioPago2} onChange={e => setPagoMedioPago2(e.target.value)}>
                      {MEDIOS_PAGO_COBRO.map(mp => <option key={mp}>{mp}</option>)}
                    </select>
                  </div>
                  {pagoMedioPago2 === 'Cheque' && (
                    <ChequesRecibidosFieldset cheques={pagoCheques2} onChange={setPagoCheques2} />
                  )}
                  {(() => {
                    const restante = pagoVenta.total - (pagoVenta.monto_pagado ?? 0)
                    const total = pagoMonto1Final + pagoMonto2Final
                    const diff = parseFloat((restante - total).toFixed(2))
                    if (diff === 0) return null
                    return (
                      <div style={{ fontSize: 11, color: diff > 0 ? T.amber : T.red }}>
                        {diff > 0 ? `Queda pendiente $${diff.toLocaleString('es-AR')} (pago parcial).` : `Te pasaste por $${Math.abs(diff).toLocaleString('es-AR')} — ajustá los montos.`}
                      </div>
                    )
                  })()}
                </>
              )}

              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Concepto</label>
                <input style={INP} value={pagoConcepto} onChange={e => setPagoConcepto(e.target.value)} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 5 }}>Fecha de cobro</label>
                <input type="date" style={INP} value={pagoFecha} onChange={e => setPagoFecha(e.target.value)} />
              </div>
            </div>
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 16px', fontSize: 13, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => setPagoModal(false)}>Cancelar</button>
              <button
                className="btn-green"
                style={{ background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 8, padding: '8px 20px', fontSize: 13, fontWeight: 600, color: T.green, cursor: 'pointer', fontFamily: 'inherit', opacity: pagoGuardando || !pagoMonto1Final ? 0.6 : 1 }}
                onClick={confirmarPagoVenta}
                disabled={pagoGuardando || !pagoMonto1Final}
              >
                {pagoGuardando ? 'Guardando...' : 'Confirmar cobro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal importar CSV ───────────────────────────────────────────── */}
      {importModal && (
        <div style={{ ...OVERLAY, zIndex: 110 }} onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => { setImportModal(false) })}>
          <div style={{ background: T.surface, border: `1px solid ${T.border2}`, borderRadius: 14, width: '100%', maxWidth: 760, maxHeight: '90vh', boxShadow: '0 20px 60px rgba(26,18,16,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ padding: '20px 24px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.text }}>Importar clientes desde CSV</h2>
              <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dim, fontSize: 20, lineHeight: 1 }} onClick={() => setImportModal(false)}>×</button>
            </div>
            <div style={{ padding: '20px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 12, color: T.muted, background: T.bg, borderRadius: 8, padding: '10px 14px', border: `1px solid ${T.border}` }}>
                Abrí el CSV en el block de notas, seleccioná todo (<kbd style={{ background: T.border, padding: '1px 5px', borderRadius: 3, fontSize: 11 }}>Ctrl+A</kbd>) y pegalo acá abajo. Compatible con separación por tabs o comas.
              </div>

              <textarea
                style={{ ...INP, height: 140, resize: 'vertical', fontFamily: 'monospace', fontSize: 11 }}
                placeholder="Pegá el contenido del CSV acá (incluyendo la línea de encabezados)..."
                value={importTexto}
                onChange={e => onImportTexto(e.target.value)}
              />

              {importPreview.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: T.muted, marginBottom: 8 }}>
                    Vista previa — <strong style={{ color: T.text }}>{importPreview.length} clientes</strong> detectados
                  </div>
                  <div style={{ maxHeight: 240, overflowY: 'auto', border: `1px solid ${T.border}`, borderRadius: 10 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: T.bg }}>
                          {['Razón Social', 'CUIT', 'Teléfono', 'Dirección', 'Tipo'].map(h => (
                            <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontSize: 11, color: T.dim, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', borderBottom: `1px solid ${T.border}` }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.slice(0, 50).map((r, i) => (
                          <tr key={i} className="import-tr" style={{ borderBottom: `1px solid ${T.border}`, transition: 'background 0.1s' }}>
                            <td style={{ padding: '7px 12px', fontWeight: 500, color: T.text }}>{r.razon_social}</td>
                            <td style={{ padding: '7px 12px', color: T.muted, fontFamily: 'monospace' }}>{r.cuit || '—'}</td>
                            <td style={{ padding: '7px 12px', color: T.muted }}>{r.telefono || '—'}</td>
                            <td style={{ padding: '7px 12px', color: T.muted, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.direccion || '—'}</td>
                            <td style={{ padding: '7px 12px', color: T.muted }}>{r.tipo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {importPreview.length > 50 && <div style={{ padding: '8px 12px', fontSize: 11, color: T.dim }}>... y {importPreview.length - 50} más</div>}
                  </div>
                </div>
              )}

              {importMsg && (
                <div style={{ fontSize: 13, color: importMsg.startsWith('✓') ? T.green : T.red, fontWeight: 600 }}>{importMsg}</div>
              )}
            </div>
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-row" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 16px', fontSize: 13, color: T.muted, cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => setImportModal(false)}>Cancelar</button>
              <button
                className="btn-wine"
                style={{ background: T.wine, color: '#FFFFFF', border: 'none', borderRadius: 8, padding: '8px 20px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', opacity: importPreview.length === 0 || importando ? 0.5 : 1 }}
                onClick={confirmarImport}
                disabled={importando || importPreview.length === 0}
              >
                {importando ? 'Importando...' : `Importar ${importPreview.length} clientes`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, background: T.surface, border: `1px solid ${T.border}`, color: T.text, fontSize: 13, padding: '12px 20px', borderRadius: 10, boxShadow: '0 8px 32px rgba(26,18,16,0.12)', zIndex: 200 }}>
          {toast}
        </div>
      )}
    </div>
  )
}
