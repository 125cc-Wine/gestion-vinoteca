'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Regalos empresariales (Navidad).
// - Categorías: cajas tipo (A, B, C, D…) con su composición estándar.
// - Clientes: cuántos regalos de cada categoría le tocan a cada uno; cualquier
//   cliente puede tener su propia composición de una categoría.
// - Stock: al guardar un cliente confirmado se descuenta del depósito solo la
//   diferencia con lo ya descontado (ver src/lib/regalos.ts). "Borrador" no
//   toca stock; borrar un cliente lo devuelve.

const T = {
  bg: '#F5F1EC', surface: '#FFFFFF', border: '#DDD0C0', border2: '#C8BAA8',
  text: '#1A1210', muted: '#6B5D55', dim: '#A89888',
  brown: '#633A2C', gold: '#B88A2C', goldBg: 'rgba(184,138,44,0.08)', goldBd: 'rgba(184,138,44,0.22)',
  green: '#2D7A4F', greenBg: 'rgba(45,122,79,0.08)', greenBd: 'rgba(45,122,79,0.22)',
  red: '#C03030', redBg: 'rgba(192,48,48,0.08)', redBd: 'rgba(192,48,48,0.22)',
  blue: '#2B5EA0', blueBg: 'rgba(43,94,160,0.08)', blueBd: 'rgba(43,94,160,0.22)',
  amber: '#A07010', amberBg: 'rgba(160,112,16,0.07)', amberBd: 'rgba(160,112,16,0.22)',
}
const BRAND: Record<string, { wine: string; wineBg: string; wineBd: string }> = {
  aroma: { wine: '#800000', wineBg: 'rgba(128,0,0,0.07)', wineBd: 'rgba(128,0,0,0.18)' },
  lavid: { wine: '#2B5EA0', wineBg: 'rgba(43,94,160,0.07)', wineBd: 'rgba(43,94,160,0.18)' },
}

const INP: React.CSSProperties = {
  background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7, color: T.text,
  padding: '9px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit', width: '100%',
}
const LBL: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 600, color: T.muted, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 5 }

interface Item { producto_id: string; nombre?: string; cantidad: number }
interface Categoria { id: string; empresa: string; temporada: number; codigo: string; nombre?: string | null; precio?: number | null; items: Item[]; orden?: number | null }
interface Linea { categoria_id: string; cantidad: number; items?: Item[] | null; precio?: number | null }
interface RegCliente {
  id: string; empresa: string; temporada: number; cliente_id: string | null; cliente_nombre: string
  lineas: Linea[]; descontado: Record<string, number>; armado?: Record<string, number>; estado: 'borrador' | 'confirmado' | 'entregado'; notas?: string | null; venta_id?: string | null
}
interface Remito { id: string; numero: string; estado: string; total: number; estado_pago: string; facturado: boolean }
const CONDICIONES = ['Contado', 'Transferencia', 'Cheque', 'Tarjeta Débito', 'Tarjeta Crédito', 'QR', 'Billetera Virtual MercadoPago']
interface Cliente { id: string; nombre: string; apellido?: string; razon_social?: string }
interface Producto { id: string; nombre: string; bodega?: string; stock?: number; unidad_medida?: string | null; precio_venta?: number }

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')
const factor = (u?: string | null) => (u === 'caja12' ? 12 : u === 'caja6' ? 6 : u === 'caja4' ? 4 : 1)
const nombreCliente = (c: Cliente) => c.razon_social || `${c.nombre}${c.apellido ? ' ' + c.apellido : ''}`

function btn(v: 'default' | 'accent' | 'ghost' | 'danger' | 'green', wine: string, ex: React.CSSProperties = {}): React.CSSProperties {
  const b = {
    default: { background: T.surface, border: `1px solid ${T.border}`, color: T.muted },
    accent: { background: wine, border: `1px solid ${wine}`, color: '#fff' },
    ghost: { background: 'transparent', border: '1px solid transparent', color: T.muted },
    danger: { background: T.redBg, border: `1px solid ${T.redBd}`, color: T.red },
    green: { background: T.greenBg, border: `1px solid ${T.greenBd}`, color: T.green },
  }[v]
  return { ...b, borderRadius: 7, padding: '7px 14px', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', minHeight: 34, ...ex }
}

// Necesidad de un cliente por producto (unidades del producto, sin factor).
function necesidad(c: Pick<RegCliente, 'lineas'>, cats: Map<string, Categoria>) {
  const m = new Map<string, number>()
  for (const l of c.lineas || []) {
    const cant = Number(l.cantidad) || 0
    if (cant <= 0) continue
    const items = l.items && l.items.length ? l.items : cats.get(l.categoria_id)?.items || []
    for (const it of items) if (it.producto_id) m.set(it.producto_id, (m.get(it.producto_id) || 0) + cant * (Number(it.cantidad) || 0))
  }
  return m
}

// Checklist de armado: por cada categoría del cliente, cada producto con el
// total a poner (cajas × cantidad por caja). La clave "<cat>:<prod>" es la
// que guarda regalos_clientes.armado.
interface Tarea { key: string; pid: string; nombre: string; porCaja: number; total: number }
interface GrupoArmado { cat: Categoria | undefined; catId: string; cajas: number; propia: boolean; tareas: Tarea[] }
function tareasCliente(r: RegCliente, cats: Map<string, Categoria>, prods: Map<string, Producto>): GrupoArmado[] {
  const grupos: GrupoArmado[] = []
  for (const l of r.lineas || []) {
    const cajas = Number(l.cantidad) || 0
    if (cajas <= 0) continue
    const cat = cats.get(l.categoria_id)
    const propia = !!(l.items && l.items.length)
    const items = propia ? (l.items as Item[]) : cat?.items || []
    grupos.push({
      cat, catId: l.categoria_id, cajas, propia,
      tareas: items.filter(it => it.producto_id && it.cantidad > 0).map(it => ({
        key: `${l.categoria_id}:${it.producto_id}`, pid: it.producto_id,
        nombre: prods.get(it.producto_id)?.nombre || it.nombre || 'Producto', porCaja: it.cantidad, total: cajas * it.cantidad,
      })),
    })
  }
  return grupos.sort((a, b) => (a.cat?.codigo || '').localeCompare(b.cat?.codigo || ''))
}
function progresoArmado(r: RegCliente, grupos: GrupoArmado[]) {
  let hecho = 0, total = 0
  for (const g of grupos) for (const t of g.tareas) { total += t.total; hecho += Math.min(t.total, r.armado?.[t.key] || 0) }
  return { hecho, total, pct: total ? Math.floor((hecho / total) * 100) : 0 }
}

function BarraProgreso({ pct, color }: { pct: number; color: string }) {
  return (
    <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 6, background: T.border, borderRadius: 3, overflow: 'hidden' }}>
      <div style={{ width: `${pct}%`, height: '100%', background: pct === 100 ? T.green : color, transition: 'width 0.25s ease-out' }} />
    </div>
  )
}

// Un renglón del checklist: tilde grande (completo/vacío) + contador − / +.
function FilaArmado({ t, puestas, onSet, wine }: { t: Tarea; puestas: number; onSet: (n: number) => void; wine: string }) {
  const lista = puestas >= t.total
  const [v, setV] = useState(String(puestas))
  useEffect(() => { setV(String(puestas)) }, [puestas])
  const paso: React.CSSProperties = { width: 40, height: 40, borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 18, cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: `1px solid ${T.border}` }}>
      <button type="button" aria-label={lista ? `Desmarcar ${t.nombre}` : `Marcar ${t.nombre} como puesto`} aria-pressed={lista} onClick={() => onSet(lista ? 0 : t.total)}
        style={{ width: 44, height: 44, borderRadius: 10, flexShrink: 0, cursor: 'pointer', border: `2px solid ${lista ? T.green : T.border2}`, background: lista ? T.green : T.surface, color: '#fff', fontSize: 22, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s, border-color 0.15s' }}>
        {lista ? '✓' : ''}
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 500, color: lista ? T.muted : T.text, textDecoration: lista ? 'line-through' : 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.nombre}</div>
        <div style={{ fontSize: 12, color: T.dim }}>{t.porCaja} por caja · total {t.total}</div>
      </div>
      <button type="button" aria-label="Una menos" onClick={() => onSet(Math.max(0, puestas - 1))} disabled={puestas <= 0} style={{ ...paso, opacity: puestas <= 0 ? 0.4 : 1 }}>−</button>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 3, flexShrink: 0 }}>
        <input type="number" min={0} inputMode="numeric" aria-label={`Puestas de ${t.nombre}`} value={v}
          onChange={e => setV(e.target.value)} onFocus={e => e.target.select()}
          onBlur={() => { const n = Math.max(0, parseInt(v) || 0); if (n !== puestas) onSet(n); else setV(String(puestas)) }}
          onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          style={{ ...INP, width: 56, textAlign: 'center', padding: '8px 2px', fontWeight: 700, fontSize: 15, color: lista ? T.green : T.text }} />
        <span style={{ fontSize: 13, color: T.muted, minWidth: 34 }}>/ {t.total}</span>
      </div>
      <button type="button" aria-label="Una más" onClick={() => onSet(puestas + 1)} disabled={puestas >= t.total} style={{ ...paso, color: wine, opacity: puestas >= t.total ? 0.4 : 1 }}>+</button>
    </div>
  )
}

// ─── Buscador con lista flotante (clientes y productos) ───────────────────────
function Buscador<O extends { id: string }>({ opciones, texto, sub, placeholder, onPick, inicial = '', limpiarAlElegir = false }: {
  opciones: O[]; texto: (o: O) => string; sub?: (o: O) => string; placeholder: string
  onPick: (o: O) => void; inicial?: string; limpiarAlElegir?: boolean
}) {
  const [q, setQ] = useState(inicial)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 280 })
  const inp = useRef<HTMLInputElement>(null)
  const lista = useRef<HTMLDivElement>(null)
  useEffect(() => { setQ(inicial) }, [inicial])
  useEffect(() => {
    const h = (e: MouseEvent) => { const t = e.target as Node; if (!inp.current?.contains(t) && !lista.current?.contains(t)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [])
  const ql = q.toLowerCase().trim()
  const filtradas = opciones.filter(o => `${texto(o)} ${sub ? sub(o) : ''}`.toLowerCase().includes(ql)).slice(0, 10)
  function abrir(el: HTMLInputElement) { const r = el.getBoundingClientRect(); setPos({ top: r.bottom + 2, left: r.left, width: Math.max(r.width, 280) }); setOpen(true) }
  return (
    <>
      <input ref={inp} style={INP} placeholder={placeholder} value={q} aria-label={placeholder}
        onChange={e => { setQ(e.target.value); abrir(e.currentTarget) }} onFocus={e => abrir(e.currentTarget)} />
      {open && filtradas.length > 0 && createPortal(
        <div ref={lista} style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 10000, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7, boxShadow: '0 6px 20px rgba(26,18,16,0.12)', maxHeight: 260, overflowY: 'auto' }}>
          {filtradas.map(o => (
            <div key={o.id} style={{ padding: '9px 12px', cursor: 'pointer', fontSize: 13, borderBottom: `1px solid ${T.border}` }}
              onMouseDown={() => { onPick(o); setQ(limpiarAlElegir ? '' : texto(o)); setOpen(false) }}
              onMouseEnter={e => (e.currentTarget.style.background = T.bg)} onMouseLeave={e => (e.currentTarget.style.background = '')}>
              <span style={{ fontWeight: 500, color: T.text }}>{texto(o)}</span>
              {sub && <span style={{ color: T.dim, marginLeft: 6, fontSize: 12 }}>{sub(o)}</span>}
            </div>
          ))}
        </div>, document.body)}
    </>
  )
}

// ─── Editor de composición (lista de productos + cantidad) ────────────────────
function EditorItems({ items, onChange, productos, wine }: { items: Item[]; onChange: (i: Item[]) => void; productos: Producto[]; wine: string }) {
  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos])
  return (
    <div>
      {items.length === 0 && <div style={{ fontSize: 13, color: T.dim, padding: '6px 0 10px' }}>Sin productos todavía.</div>}
      {items.map((it, i) => {
        const p = porId.get(it.producto_id)
        return (
          <div key={it.producto_id + i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: `1px solid ${T.border}` }}>
            <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
              <div style={{ fontWeight: 500, color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p?.nombre || it.nombre || 'Producto'}</div>
              <div style={{ fontSize: 11, color: T.dim }}>{p?.bodega || ''}{p ? ` · stock ${p.stock ?? 0}` : ''}</div>
            </div>
            <input type="number" min={1} inputMode="numeric" aria-label="Cantidad" value={it.cantidad}
              onChange={e => onChange(items.map((x, j) => j === i ? { ...x, cantidad: Math.max(0, parseInt(e.target.value) || 0) } : x))}
              style={{ ...INP, width: 70, textAlign: 'center', padding: '7px 6px' }} />
            <button type="button" aria-label="Quitar producto" onClick={() => onChange(items.filter((_, j) => j !== i))}
              style={btn('ghost', wine, { padding: '6px 10px', color: T.red })}>✕</button>
          </div>
        )
      })}
      <div style={{ marginTop: 10 }}>
        <Buscador opciones={productos} texto={p => p.nombre} sub={p => `${p.bodega || ''} · stock ${p.stock ?? 0}`} placeholder="+ Agregar producto…" limpiarAlElegir
          onPick={p => {
            const ya = items.findIndex(x => x.producto_id === p.id)
            if (ya >= 0) onChange(items.map((x, j) => j === ya ? { ...x, cantidad: x.cantidad + 1 } : x))
            else onChange([...items, { producto_id: p.id, nombre: p.nombre, cantidad: 1 }])
          }} />
      </div>
    </div>
  )
}

function Modal({ titulo, onClose, children, pie, ancho = 560 }: { titulo: string; onClose: () => void; children: React.ReactNode; pie: React.ReactNode; ancho?: number }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} onMouseDown={e => e.target === e.currentTarget && onClose()}
      style={{ position: 'fixed', inset: 0, background: 'rgba(26,18,16,0.45)', zIndex: 9000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 12px', overflowY: 'auto' }}>
      <div style={{ background: T.surface, borderRadius: 12, width: '100%', maxWidth: ancho, boxShadow: '0 20px 50px rgba(26,18,16,0.25)' }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: T.text }}>{titulo}</h2>
          <button aria-label="Cerrar" onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 20, color: T.muted, cursor: 'pointer', padding: 4 }}>×</button>
        </div>
        <div style={{ padding: 20 }}>{children}</div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>{pie}</div>
      </div>
    </div>
  )
}

const ESTADOS: Record<RegCliente['estado'], { label: string; bg: string; bd: string; color: string }> = {
  borrador: { label: 'Borrador', bg: T.amberBg, bd: T.amberBd, color: T.amber },
  confirmado: { label: 'Confirmado', bg: T.blueBg, bd: T.blueBd, color: T.blue },
  entregado: { label: 'Entregado', bg: T.greenBg, bd: T.greenBd, color: T.green },
}

// Celda de cantidad editable en la grilla: guarda al salir del campo.
function CeldaCantidad({ valor, personalizada, onGuardar }: { valor: number; personalizada: boolean; onGuardar: (n: number) => void }) {
  const [v, setV] = useState(String(valor || ''))
  useEffect(() => { setV(String(valor || '')) }, [valor])
  function commit() { const n = Math.max(0, parseInt(v) || 0); if (n !== (valor || 0)) onGuardar(n); else setV(String(valor || '')) }
  return (
    <div style={{ position: 'relative', display: 'inline-block' }}>
      <input type="number" min={0} inputMode="numeric" value={v} placeholder="0" aria-label="Cantidad de regalos"
        onChange={e => setV(e.target.value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        style={{ ...INP, width: 64, textAlign: 'center', padding: '7px 4px', fontWeight: valor ? 600 : 400, borderColor: personalizada ? T.gold : T.border, background: personalizada ? T.goldBg : T.surface }} />
      {personalizada && <span title="Composición propia de este cliente" style={{ position: 'absolute', top: -6, right: -6, background: T.gold, color: '#fff', borderRadius: 8, fontSize: 9, fontWeight: 700, padding: '1px 4px' }}>✎</span>}
    </div>
  )
}

export default function RegalosPage() {
  const [empresa, setEmpresa] = useState('aroma')
  const [temporada, setTemporada] = useState(new Date().getFullYear())
  const [temporadas, setTemporadas] = useState<number[]>([new Date().getFullYear()])
  const [tab, setTab] = useState<'clientes' | 'armado' | 'categorias' | 'resumen'>('clientes')
  const [abierto, setAbierto] = useState<string | null>(null)
  const [filtroArmado, setFiltroArmado] = useState<'pendientes' | 'todos'>('pendientes')
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [regs, setRegs] = useState<RegCliente[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [productos, setProductos] = useState<Producto[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null)
  const [busca, setBusca] = useState('')
  const [editCat, setEditCat] = useState<Partial<Categoria> | null>(null)
  const [editCli, setEditCli] = useState<RegCliente | null>(null)
  const [borrarCli, setBorrarCli] = useState<RegCliente | null>(null)
  const [remitos, setRemitos] = useState<Record<string, Remito>>({})
  const [remForm, setRemForm] = useState({ estado_pago: '', condicion: '' })
  // Remito vigente de un cliente (uno anulado en Ventas no cuenta: se puede rehacer).
  const remitoDe = (r: Pick<RegCliente, 'venta_id'>) => { const v = r.venta_id ? remitos[r.venta_id] : undefined; return v && v.estado !== 'cancelado' ? v : null }

  // Guardados en fila (uno a la vez) leyendo siempre la versión más nueva de
  // cada cliente: pasar rápido de un casillero a otro no pisa lo anterior.
  const regsRef = useRef<RegCliente[]>([])
  regsRef.current = regs
  const cola = useRef<Promise<unknown>>(Promise.resolve())
  function encolar<R>(fn: () => Promise<R>): Promise<R> {
    const p = cola.current.then(fn, fn)
    cola.current = p.catch(() => null)
    return p
  }

  const W = BRAND[empresa] || BRAND.aroma

  // Marca de armado: se ve al instante y se guarda en fila con el mapa más nuevo.
  function setArmado(id: string, cambios: Record<string, number>) {
    const nuevos = regsRef.current.map(x => x.id === id ? { ...x, armado: { ...(x.armado || {}), ...cambios } } : x)
    regsRef.current = nuevos
    setRegs(nuevos)
    encolar(async () => {
      const r = regsRef.current.find(x => x.id === id)
      if (!r) return
      const res = await fetch('/api/regalos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'guardar_armado', id, armado: r.armado || {} }) }).catch(() => null)
      if (!res || !res.ok) aviso('No se pudo guardar la marca de armado — revisá la conexión', true)
    })
  }
  const cats = useMemo(() => new Map(categorias.map(c => [c.id, c])), [categorias])
  const prodPorId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos])

  function aviso(msg: string, error = false) { setToast({ msg, error }); setTimeout(() => setToast(null), error ? 5000 : 2800) }

  async function cargar(e: string, t: number, conCatalogos = false) {
    setLoading(true)
    const reqs: Promise<Response>[] = [fetch(`/api/regalos?empresa=${e}&temporada=${t}`)]
    if (conCatalogos) reqs.push(fetch('/api/clientes'), fetch(`/api/productos?empresa=${e}`))
    else reqs.push(fetch(`/api/productos?empresa=${e}`))
    const res = await Promise.all(reqs)
    const r = await res[0].json()
    setCategorias(r.categorias || []); setRegs(r.clientes || []); setTemporadas(r.temporadas || [t]); setRemitos(r.remitos || {})
    if (conCatalogos) {
      const cl = await res[1].json(); setClientes(Array.isArray(cl) ? cl : [])
      const pr = await res[2].json(); setProductos(Array.isArray(pr) ? pr : [])
    } else {
      const pr = await res[1].json(); setProductos(Array.isArray(pr) ? pr : [])
    }
    setLoading(false)
  }
  useEffect(() => { const e = localStorage.getItem('empresa') || 'aroma'; setEmpresa(e); cargar(e, temporada, true) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function post(body: object) {
    setBusy(true)
    try {
      const r = await fetch('/api/regalos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json()
      if (!r.ok || d.error) { aviso(d.error || 'No se pudo guardar', true); return null }
      return d
    } finally { setBusy(false) }
  }
  // Después de tocar stock, refrescar productos (stock) sin recargar todo.
  async function refrescarStock() {
    const pr = await fetch(`/api/productos?empresa=${empresa}`).then(r => r.json()).catch(() => null)
    if (Array.isArray(pr)) setProductos(pr)
  }

  async function guardarCliente(c: RegCliente | Omit<RegCliente, 'id' | 'descontado'> & { id?: string }) {
    const d = await post({ accion: 'guardar_cliente', cliente: c })
    if (!d) return null
    // Las marcas de armado se manejan aparte (setArmado): mantener las locales,
    // que pueden ser más nuevas que las que vuelven en esta respuesta.
    const local = regsRef.current.find(x => x.id === d.id)
    if (local) d.armado = local.armado ?? d.armado
    const nuevos = [...regsRef.current.filter(x => x.id !== d.id), d].sort((a, b) => a.cliente_nombre.localeCompare(b.cliente_nombre))
    regsRef.current = nuevos
    setRegs(nuevos)
    refrescarStock()
    return d as RegCliente
  }

  function cambiarCantidad(r0: RegCliente, catId: string, n: number) {
    return encolar(async () => {
    const r = regsRef.current.find(x => x.id === r0.id) || r0
    const existe = r.lineas.some(l => l.categoria_id === catId)
    const lineas = existe ? r.lineas.map(l => l.categoria_id === catId ? { ...l, cantidad: n } : l) : [...r.lineas, { categoria_id: catId, cantidad: n }]
    const ok = await guardarCliente({ ...r, lineas })
    if (ok) { regsRef.current = regsRef.current.map(x => x.id === ok.id ? ok : x); aviso(r.estado === 'borrador' ? 'Guardado (borrador, sin tocar stock)' : 'Guardado y stock ajustado') }
    })
  }

  async function agregarCliente(c: Cliente) {
    if (regs.some(r => r.cliente_id === c.id)) { aviso(`${nombreCliente(c)} ya está en la lista`, true); return }
    const ok = await guardarCliente({ empresa, temporada, cliente_id: c.id, cliente_nombre: nombreCliente(c), lineas: [], estado: 'confirmado', notas: null })
    if (ok) aviso(`${ok.cliente_nombre} agregado — cargale las cantidades`)
  }

  async function confirmarBorradores() {
    const bs = regs.filter(r => r.estado === 'borrador')
    for (const b of bs) await guardarCliente({ ...b, estado: 'confirmado' })
    aviso(`${bs.length} cliente(s) confirmados — stock descontado`)
  }

  async function guardarCategoria() {
    if (!editCat) return
    if (!String(editCat.codigo || '').trim()) { aviso('Poné el código de la categoría (A, B, C…)', true); return }
    const d = await post({ accion: 'guardar_categoria', categoria: { ...editCat, empresa, temporada } })
    if (!d) return
    setEditCat(null)
    await cargar(empresa, temporada)
    aviso(editCat.id ? 'Categoría guardada — stock de los clientes ajustado' : 'Categoría creada')
  }

  async function borrarCategoria(c: Categoria) {
    const d = await post({ accion: 'borrar_categoria', id: c.id })
    if (d) { setEditCat(null); setCategorias(prev => prev.filter(x => x.id !== c.id)); aviso(`Categoría ${c.codigo} borrada`) }
  }

  async function crearABCD() {
    const CODS = ['A', 'B', 'C', 'D']
    for (let i = 0; i < CODS.length; i++) {
      const cod = CODS[i]
      if (categorias.some(c => c.codigo === cod)) continue
      await post({ accion: 'guardar_categoria', categoria: { empresa, temporada, codigo: cod, nombre: '', precio: 0, items: [], orden: i } })
    }
    await cargar(empresa, temporada)
    setTab('categorias')
  }

  // ── Cálculos ──
  const faltanteCliente = (r: RegCliente) => {
    if (r.estado === 'borrador') return 0
    let f = 0
    necesidad(r, cats).forEach((n, pid) => { f += Math.max(0, n * factor(prodPorId.get(pid)?.unidad_medida) - (r.descontado?.[pid] || 0)) })
    return f
  }
  const valorCliente = (r: RegCliente) => r.lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * Number(l.precio ?? cats.get(l.categoria_id)?.precio ?? 0), 0)
  const regalosCliente = (r: RegCliente) => r.lineas.reduce((s, l) => s + (Number(l.cantidad) || 0), 0)

  const resumen = useMemo(() => {
    const m = new Map<string, { necesario: number; borrador: number; descontado: number }>()
    for (const r of regs) {
      necesidad(r, cats).forEach((n, pid) => {
        const u = n * factor(prodPorId.get(pid)?.unidad_medida)
        const x = m.get(pid) || { necesario: 0, borrador: 0, descontado: 0 }
        x.necesario += u
        if (r.estado === 'borrador') x.borrador += u
        m.set(pid, x)
      })
      for (const [pid, d] of Object.entries(r.descontado || {})) {
        const x = m.get(pid) || { necesario: 0, borrador: 0, descontado: 0 }
        x.descontado += d; m.set(pid, x)
      }
    }
    return Array.from(m.entries()).map(([pid, x]) => {
      const p = prodPorId.get(pid)
      const pendiente = Math.max(0, x.necesario - x.descontado)   // lo que todavía hay que sacar del depósito
      const stock = p?.stock ?? 0
      return { pid, nombre: p?.nombre || 'Producto borrado', bodega: p?.bodega || '', ...x, pendiente, stock, comprar: Math.max(0, pendiente - stock) }
    }).sort((a, b) => b.comprar - a.comprar || a.nombre.localeCompare(b.nombre))
  }, [regs, cats, prodPorId])

  const totPorCat = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of regs) for (const l of r.lineas) m.set(l.categoria_id, (m.get(l.categoria_id) || 0) + (Number(l.cantidad) || 0))
    return m
  }, [regs])

  const regsFiltrados = regs.filter(r => r.cliente_nombre.toLowerCase().includes(busca.toLowerCase().trim()))
  const totalRegalos = regs.reduce((s, r) => s + regalosCliente(r), 0)
  const totalValor = regs.reduce((s, r) => s + valorCliente(r), 0)
  const nBorr = regs.filter(r => r.estado === 'borrador').length
  const aComprar = resumen.filter(r => r.comprar > 0).length

  const TABS: { k: typeof tab; label: string }[] = [
    { k: 'clientes', label: `Clientes (${regs.length})` },
    { k: 'armado', label: 'Armado de cajas' },
    { k: 'categorias', label: `Categorías (${categorias.length})` },
    { k: 'resumen', label: 'Stock necesario' },
  ]
  const th: React.CSSProperties = { padding: '10px 10px', fontSize: 11, fontWeight: 600, color: T.muted, textTransform: 'uppercase', letterSpacing: 0.4, textAlign: 'left', borderBottom: `1px solid ${T.border}`, whiteSpace: 'nowrap', background: '#FBF8F4' }
  const td: React.CSSProperties = { padding: '9px 10px', fontSize: 13, color: T.text, borderBottom: `1px solid ${T.border}`, verticalAlign: 'middle' }

  return (
    <div style={{ padding: '24px 20px 60px', maxWidth: 1280, margin: '0 auto' }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: T.text }}>Regalos empresariales</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: T.muted }}>Cajas navideñas por categoría y cliente. Confirmar descuenta el stock del depósito.</p>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: T.muted }}>
          Temporada
          <select value={temporada} onChange={e => { const t = Number(e.target.value); setTemporada(t); cargar(empresa, t) }} style={{ ...INP, width: 'auto', padding: '7px 10px' }}>
            {Array.from(new Set([...temporadas, new Date().getFullYear() + 1])).sort((a, b) => b - a).map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 18 }}>
        {[
          { l: 'Regalos', v: totalRegalos.toLocaleString('es-AR'), s: categorias.map(c => `${c.codigo}: ${totPorCat.get(c.id) || 0}`).join(' · ') || '—' },
          { l: 'Clientes', v: String(regs.length), s: nBorr ? `${nBorr} en borrador` : 'todos confirmados' },
          { l: 'Valor estimado', v: fmt(totalValor), s: 'precio de categoría × cantidad' },
          { l: 'Productos a comprar', v: String(aComprar), s: aComprar ? 'no alcanza el stock' : 'el stock alcanza', alerta: aComprar > 0 },
        ].map(k => (
          <div key={k.l} style={{ background: T.surface, border: `1px solid ${k.alerta ? T.redBd : T.border}`, borderRadius: 10, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: T.muted, textTransform: 'uppercase', letterSpacing: 0.4 }}>{k.l}</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: k.alerta ? T.red : T.text, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{k.v}</div>
            <div style={{ fontSize: 12, color: T.dim, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.s}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${T.border}`, marginBottom: 16, overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)}
            style={{ background: 'none', border: 'none', borderBottom: `2px solid ${tab === t.k ? W.wine : 'transparent'}`, color: tab === t.k ? W.wine : T.muted, fontWeight: tab === t.k ? 600 : 500, fontSize: 14, padding: '10px 14px', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', minHeight: 44 }}>
            {t.label}
          </button>
        ))}
      </div>

      {loading ? <div style={{ padding: 40, textAlign: 'center', color: T.muted }}>Cargando…</div> : <>

      {/* ── CLIENTES ── */}
      {tab === 'clientes' && (categorias.length === 0 ? (
        <div style={{ background: T.surface, border: `1px dashed ${T.border2}`, borderRadius: 10, padding: 32, textAlign: 'center' }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: T.text }}>Primero definí las categorías de regalo</div>
          <p style={{ fontSize: 13, color: T.muted, margin: '6px 0 16px' }}>Cada categoría es una caja tipo con sus vinos. Después le asignás a cada cliente cuántas de cada una.</p>
          <button onClick={crearABCD} disabled={busy} style={btn('accent', W.wine)}>Crear categorías A, B, C y D</button>
        </div>
      ) : <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 12, alignItems: 'center' }}>
          <div style={{ flex: '1 1 260px', maxWidth: 360 }}>
            <Buscador opciones={clientes.filter(c => !regs.some(r => r.cliente_id === c.id))} texto={nombreCliente} placeholder="+ Agregar cliente…" limpiarAlElegir onPick={agregarCliente} />
          </div>
          <input style={{ ...INP, flex: '1 1 200px', maxWidth: 260 }} placeholder="Filtrar lista…" aria-label="Filtrar clientes" value={busca} onChange={e => setBusca(e.target.value)} />
          <div style={{ flex: 1 }} />
          {nBorr > 0 && <button onClick={confirmarBorradores} disabled={busy} style={btn('default', W.wine)}>Confirmar {nBorr} borrador(es)</button>}
        </div>

        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 + categorias.length * 80 }}>
            <thead>
              <tr>
                <th style={th}>Cliente</th>
                {categorias.map(c => <th key={c.id} style={{ ...th, textAlign: 'center' }} title={c.nombre || ''}>Cat {c.codigo}</th>)}
                <th style={{ ...th, textAlign: 'right' }}>Regalos</th>
                <th style={{ ...th, textAlign: 'right' }}>Valor</th>
                <th style={th}>Estado</th>
                <th style={th}></th>
              </tr>
            </thead>
            <tbody>
              {regsFiltrados.length === 0 && <tr><td colSpan={categorias.length + 5} style={{ ...td, textAlign: 'center', color: T.dim, padding: 28 }}>{regs.length ? 'Ningún cliente coincide con el filtro.' : 'Todavía no hay clientes. Agregalos con el buscador de arriba.'}</td></tr>}
              {regsFiltrados.map(r => {
                const falt = faltanteCliente(r)
                const e = ESTADOS[r.estado]
                return (
                  <tr key={r.id}>
                    <td style={td}>
                      <div style={{ fontWeight: 500 }}>{r.cliente_nombre}</div>
                      {falt > 0 && <div style={{ fontSize: 11, color: T.red, marginTop: 2 }}>Faltan {falt} u. de stock</div>}
                      {remitoDe(r) && <div style={{ fontSize: 11, color: T.blue, marginTop: 2, fontWeight: 600 }}>Remito {remitoDe(r)!.numero}</div>}
                      {(() => { const pr = progresoArmado(r, tareasCliente(r, cats, prodPorId)); return pr.total > 0 && pr.hecho > 0 ? <div style={{ fontSize: 11, color: pr.pct === 100 ? T.green : T.muted, marginTop: 2 }}>{pr.pct === 100 ? 'Cajas armadas ✓' : `Armado ${pr.pct}%`}</div> : null })()}
                      {r.notas && <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{r.notas}</div>}
                    </td>
                    {categorias.map(c => {
                      const l = r.lineas.find(x => x.categoria_id === c.id)
                      return <td key={c.id} style={{ ...td, textAlign: 'center' }}><CeldaCantidad valor={l?.cantidad || 0} personalizada={!!(l?.items && l.items.length)} onGuardar={n => cambiarCantidad(r, c.id, n)} /></td>
                    })}
                    <td style={{ ...td, textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{regalosCliente(r)}</td>
                    <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(valorCliente(r))}</td>
                    <td style={td}><span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: e.bg, border: `1px solid ${e.bd}`, color: e.color }}>{e.label}</span></td>
                    <td style={{ ...td, whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button onClick={() => { setEditCli(JSON.parse(JSON.stringify(r))); setRemForm({ estado_pago: '', condicion: '' }) }} style={btn('default', W.wine, { padding: '6px 12px' })}>Detalle</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            {regs.length > 0 && (
              <tfoot>
                <tr>
                  <td style={{ ...td, fontWeight: 600, borderBottom: 'none' }}>Total</td>
                  {categorias.map(c => <td key={c.id} style={{ ...td, textAlign: 'center', fontWeight: 700, borderBottom: 'none' }}>{totPorCat.get(c.id) || 0}</td>)}
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, borderBottom: 'none' }}>{totalRegalos}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, borderBottom: 'none' }}>{fmt(totalValor)}</td>
                  <td colSpan={2} style={{ ...td, borderBottom: 'none' }} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p style={{ fontSize: 12, color: T.dim, marginTop: 8 }}>Las cantidades se guardan al salir del casillero. Las marcadas en dorado (✎) usan una composición propia del cliente — se edita desde <b>Detalle</b>.</p>
      </>)}

      {/* ── CATEGORÍAS ── */}
      {tab === 'categorias' && <>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button onClick={() => setEditCat({ codigo: '', nombre: '', precio: 0, items: [], orden: categorias.length })} style={btn('accent', W.wine)}>+ Nueva categoría</button>
          {categorias.length === 0 && <button onClick={crearABCD} disabled={busy} style={btn('default', W.wine)}>Crear A, B, C y D</button>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
          {categorias.map(c => {
            const costo = c.items.reduce((s, it) => s + it.cantidad * (prodPorId.get(it.producto_id)?.precio_venta || 0), 0)
            return (
              <button key={c.id} onClick={() => setEditCat(JSON.parse(JSON.stringify(c)))}
                style={{ textAlign: 'left', background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, padding: 16, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 34, height: 34, borderRadius: 8, background: W.wineBg, border: `1px solid ${W.wineBd}`, color: W.wine, fontWeight: 700, fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{c.codigo}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: T.text, fontSize: 14 }}>{c.nombre || `Categoría ${c.codigo}`}</div>
                    <div style={{ fontSize: 12, color: T.muted }}>{c.precio ? fmt(Number(c.precio)) : 'Sin precio'} · {totPorCat.get(c.id) || 0} regalos asignados</div>
                  </div>
                </div>
                <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: 8 }}>
                  {c.items.length === 0 ? <div style={{ fontSize: 12, color: T.red }}>Sin productos — tocá para armarla</div> :
                    c.items.map(it => <div key={it.producto_id} style={{ fontSize: 13, color: T.text, padding: '2px 0' }}><b style={{ fontVariantNumeric: 'tabular-nums' }}>{it.cantidad}×</b> {prodPorId.get(it.producto_id)?.nombre || it.nombre}</div>)}
                </div>
                {costo > 0 && <div style={{ fontSize: 11, color: T.dim }}>Suma a precio de lista: {fmt(costo)}</div>}
              </button>
            )
          })}
        </div>
      </>}

      {/* ── ARMADO DE CAJAS (checklist) ── */}
      {tab === 'armado' && (() => {
        const lista = regs
          .map(r => { const g = tareasCliente(r, cats, prodPorId); return { r, g, pr: progresoArmado(r, g) } })
          .filter(x => x.pr.total > 0)
          .filter(x => filtroArmado === 'todos' || x.pr.pct < 100 || x.r.id === abierto)
          .filter(x => x.r.cliente_nombre.toLowerCase().includes(busca.toLowerCase().trim()))
        const todos = regs.map(r => progresoArmado(r, tareasCliente(r, cats, prodPorId))).filter(p => p.total > 0)
        const listos = todos.filter(p => p.pct === 100).length
        return <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 12, alignItems: 'center' }}>
            <input style={{ ...INP, flex: '1 1 200px', maxWidth: 300 }} placeholder="Buscar cliente…" aria-label="Buscar cliente" value={busca} onChange={e => setBusca(e.target.value)} />
            <div role="group" aria-label="Filtro" style={{ display: 'flex', border: `1px solid ${T.border}`, borderRadius: 8, overflow: 'hidden' }}>
              {(['pendientes', 'todos'] as const).map(f => (
                <button key={f} onClick={() => setFiltroArmado(f)} aria-pressed={filtroArmado === f}
                  style={{ border: 'none', padding: '8px 14px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', minHeight: 38, background: filtroArmado === f ? W.wine : T.surface, color: filtroArmado === f ? '#fff' : T.muted }}>
                  {f === 'pendientes' ? 'Pendientes' : 'Todos'}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 13, color: T.muted }}><b style={{ color: T.text }}>{listos}</b> de {todos.length} clientes con las cajas armadas</div>
          </div>
          {lista.length === 0 && <div style={{ background: T.surface, border: `1px dashed ${T.border2}`, borderRadius: 10, padding: 28, textAlign: 'center', color: T.muted, fontSize: 14 }}>{todos.length === 0 ? 'Todavía no hay regalos asignados para armar.' : filtroArmado === 'pendientes' ? 'Todas las cajas están armadas.' : 'Ningún cliente coincide.'}</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {lista.map(({ r, g, pr }) => {
              const open = abierto === r.id
              return (
                <div key={r.id} style={{ background: T.surface, border: `1px solid ${pr.pct === 100 ? T.greenBd : open ? W.wineBd : T.border}`, borderRadius: 10 }}>
                  <button onClick={() => setAbierto(open ? null : r.id)} aria-expanded={open}
                    style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '14px 16px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 15, fontWeight: 600, color: T.text }}>{r.cliente_nombre}</span>
                        <span style={{ fontSize: 12, color: T.muted }}>{g.map(x => `${x.cajas}× Cat ${x.cat?.codigo || '?'}`).join(' · ')}</span>
                        {r.estado === 'borrador' && <span style={{ fontSize: 11, fontWeight: 600, color: T.amber }}>· borrador</span>}
                        {r.estado === 'entregado' && <span style={{ fontSize: 11, fontWeight: 600, color: T.green }}>· entregado</span>}
                      </div>
                      <div style={{ marginTop: 8, maxWidth: 420 }}><BarraProgreso pct={pr.pct} color={W.wine} /></div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: 18, fontWeight: 700, color: pr.pct === 100 ? T.green : T.text, fontVariantNumeric: 'tabular-nums' }}>{pr.pct}%</div>
                      <div style={{ fontSize: 11, color: T.dim, fontVariantNumeric: 'tabular-nums' }}>{pr.hecho}/{pr.total} botellas</div>
                    </div>
                    <span aria-hidden style={{ color: T.dim, fontSize: 14, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}>▾</span>
                  </button>
                  {open && (
                    <div style={{ padding: '0 16px 14px', borderTop: `1px solid ${T.border}` }}>
                      {g.map(grp => {
                        const prg = progresoArmado(r, [grp])
                        return (
                          <div key={grp.catId} style={{ marginTop: 14 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                              <span style={{ width: 30, height: 30, borderRadius: 7, background: W.wineBg, border: `1px solid ${W.wineBd}`, color: W.wine, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{grp.cat?.codigo || '?'}</span>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 14, fontWeight: 600 }}>{grp.cajas} {grp.cajas === 1 ? 'caja' : 'cajas'}{grp.cat?.nombre ? ` · ${grp.cat.nombre}` : ''}</div>
                                <div style={{ fontSize: 12, color: grp.propia ? T.gold : T.muted }}>{grp.propia ? 'Composición propia de este cliente' : 'Composición estándar'} · {prg.hecho}/{prg.total}</div>
                              </div>
                              {prg.pct < 100
                                ? <button onClick={() => setArmado(r.id, Object.fromEntries(grp.tareas.map(t => [t.key, t.total])))} style={btn('green', W.wine, { padding: '6px 12px', fontSize: 12 })}>Todo puesto</button>
                                : <button onClick={() => setArmado(r.id, Object.fromEntries(grp.tareas.map(t => [t.key, 0])))} style={btn('ghost', W.wine, { padding: '6px 12px', fontSize: 12 })}>Desmarcar</button>}
                            </div>
                            {grp.tareas.length === 0 && <div style={{ fontSize: 13, color: T.red, padding: '6px 0' }}>Esta categoría no tiene productos cargados.</div>}
                            {grp.tareas.map(t => <FilaArmado key={t.key} t={t} puestas={r.armado?.[t.key] || 0} wine={W.wine} onSet={n => setArmado(r.id, { [t.key]: n })} />)}
                          </div>
                        )
                      })}
                      {pr.pct === 100 && r.estado !== 'entregado' && (
                        <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 8, padding: '10px 12px' }}>
                          <span style={{ fontSize: 13, color: T.green, fontWeight: 600, flex: 1 }}>Cajas completas ✓</span>
                          <button disabled={busy} onClick={async () => { const ok = await guardarCliente({ ...r, estado: 'entregado' }); if (ok) aviso(`${r.cliente_nombre}: marcado como entregado`) }} style={btn('green', W.wine)}>Marcar entregado</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          <p style={{ fontSize: 12, color: T.dim, marginTop: 10 }}>Las marcas se guardan solas. Tocá el cuadrado para dar por puesto un producto completo, o usá − / + para ir contando de a una.</p>
        </>
      })()}

      {/* ── RESUMEN DE STOCK ── */}
      {tab === 'resumen' && (
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
            <thead>
              <tr>
                <th style={th}>Producto</th>
                <th style={{ ...th, textAlign: 'right' }}>Necesario</th>
                <th style={{ ...th, textAlign: 'right' }} title="Ya salió del stock por clientes confirmados">Ya descontado</th>
                <th style={{ ...th, textAlign: 'right' }} title="Necesario menos lo ya descontado (borradores + faltantes)">Pendiente</th>
                <th style={{ ...th, textAlign: 'right' }}>Stock hoy</th>
                <th style={{ ...th, textAlign: 'right' }}>A comprar</th>
              </tr>
            </thead>
            <tbody>
              {resumen.length === 0 && <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: T.dim, padding: 28 }}>Todavía no hay regalos asignados.</td></tr>}
              {resumen.map(x => (
                <tr key={x.pid}>
                  <td style={td}><div style={{ fontWeight: 500 }}>{x.nombre}</div><div style={{ fontSize: 11, color: T.dim }}>{x.bodega}</div></td>
                  <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.necesario}{x.borrador > 0 && <div style={{ fontSize: 11, color: T.amber }}>{x.borrador} en borrador</div>}</td>
                  <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.descontado}</td>
                  <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: x.pendiente ? T.amber : T.dim }}>{x.pendiente}</td>
                  <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.stock}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: x.comprar ? T.red : T.green }}>{x.comprar || '✓'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>}

      {/* ── Modal categoría ── */}
      {editCat && (
        <Modal titulo={editCat.id ? `Categoría ${editCat.codigo}` : 'Nueva categoría'} onClose={() => setEditCat(null)}
          pie={<>
            {editCat.id && <button onClick={() => borrarCategoria(editCat as Categoria)} disabled={busy} style={btn('danger', W.wine, { marginRight: 'auto' })}>Borrar</button>}
            <button onClick={() => setEditCat(null)} style={btn('default', W.wine)}>Cancelar</button>
            <button onClick={guardarCategoria} disabled={busy} style={btn('accent', W.wine)}>{busy ? 'Guardando…' : 'Guardar'}</button>
          </>}>
          <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr 140px', gap: 10, marginBottom: 16 }}>
            <div><label style={LBL} htmlFor="cat-cod">Código</label><input id="cat-cod" style={INP} value={editCat.codigo || ''} maxLength={4} onChange={e => setEditCat({ ...editCat, codigo: e.target.value.toUpperCase() })} /></div>
            <div><label style={LBL} htmlFor="cat-nom">Nombre</label><input id="cat-nom" style={INP} placeholder="ej. Caja Premium" value={editCat.nombre || ''} onChange={e => setEditCat({ ...editCat, nombre: e.target.value })} /></div>
            <div><label style={LBL} htmlFor="cat-pre">Precio</label><input id="cat-pre" type="number" min={0} inputMode="decimal" style={INP} value={editCat.precio ?? ''} onChange={e => setEditCat({ ...editCat, precio: Number(e.target.value) })} /></div>
          </div>
          <label style={LBL}>Composición estándar (por regalo)</label>
          <EditorItems items={editCat.items || []} onChange={items => setEditCat({ ...editCat, items })} productos={productos} wine={W.wine} />
          {editCat.id && <p style={{ fontSize: 12, color: T.muted, marginTop: 14 }}>Al guardar, se ajusta el stock de los clientes confirmados que usan esta composición estándar (los que tienen composición propia no cambian).</p>}
        </Modal>
      )}

      {/* ── Modal detalle cliente ── */}
      {editCli && (
        <Modal ancho={680} titulo={editCli.cliente_nombre} onClose={() => setEditCli(null)}
          pie={<>
            <button onClick={() => setBorrarCli(editCli)} disabled={busy} style={btn('danger', W.wine, { marginRight: 'auto' })}>Quitar cliente</button>
            <button onClick={() => setEditCli(null)} style={btn('default', W.wine)}>Cancelar</button>
            <button disabled={busy} style={btn('accent', W.wine)} onClick={async () => { const ok = await guardarCliente(editCli); if (ok) { setEditCli(null); aviso(ok.estado === 'borrador' ? 'Guardado como borrador (sin stock)' : 'Guardado y stock ajustado') } }}>{busy ? 'Guardando…' : 'Guardar'}</button>
          </>}>
          <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 10, marginBottom: 18 }}>
            <div>
              <label style={LBL} htmlFor="cli-est">Estado</label>
              <select id="cli-est" style={INP} value={editCli.estado} onChange={e => setEditCli({ ...editCli, estado: e.target.value as RegCliente['estado'] })}>
                <option value="borrador">Borrador (no toca stock)</option>
                <option value="confirmado">Confirmado (descuenta stock)</option>
                <option value="entregado">Entregado</option>
              </select>
            </div>
            <div><label style={LBL} htmlFor="cli-not">Notas</label><input id="cli-not" style={INP} placeholder="Entrega, tarjeta, dirección…" value={editCli.notas || ''} onChange={e => setEditCli({ ...editCli, notas: e.target.value })} /></div>
          </div>

          {categorias.map(c => {
            const l = editCli.lineas.find(x => x.categoria_id === c.id) || { categoria_id: c.id, cantidad: 0 }
            const propia = !!(l.items && l.items.length)
            const setLinea = (nl: Linea) => setEditCli({ ...editCli, lineas: [...editCli.lineas.filter(x => x.categoria_id !== c.id), nl] })
            return (
              <div key={c.id} style={{ border: `1px solid ${propia ? T.goldBd : T.border}`, background: propia ? T.goldBg : T.surface, borderRadius: 10, padding: 12, marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ width: 30, height: 30, borderRadius: 7, background: W.wineBg, border: `1px solid ${W.wineBd}`, color: W.wine, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{c.codigo}</span>
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{c.nombre || `Categoría ${c.codigo}`}</div>
                    <div style={{ fontSize: 12, color: T.muted }}>{propia ? 'Composición propia de este cliente' : 'Composición estándar'}</div>
                  </div>
                  <label style={{ fontSize: 12, color: T.muted, display: 'flex', alignItems: 'center', gap: 6 }}>Cantidad
                    <input type="number" min={0} inputMode="numeric" value={l.cantidad || ''} placeholder="0" onChange={e => setLinea({ ...l, cantidad: Math.max(0, parseInt(e.target.value) || 0) })} style={{ ...INP, width: 70, textAlign: 'center', padding: '7px 4px' }} />
                  </label>
                  {propia
                    ? <button onClick={() => setLinea({ ...l, items: null, precio: null })} style={btn('default', W.wine, { padding: '6px 10px', fontSize: 12 })}>Volver a la estándar</button>
                    : <button onClick={() => setLinea({ ...l, items: JSON.parse(JSON.stringify(c.items)) })} style={btn('default', W.wine, { padding: '6px 10px', fontSize: 12 })}>Personalizar</button>}
                </div>
                {propia ? (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${T.goldBd}` }}>
                    <EditorItems items={l.items || []} onChange={items => setLinea({ ...l, items })} productos={productos} wine={W.wine} />
                    <label style={{ ...LBL, marginTop: 12 }} htmlFor={`pre-${c.id}`}>Precio para este cliente (vacío = {c.precio ? fmt(Number(c.precio)) : 'el de la categoría'})</label>
                    <input id={`pre-${c.id}`} type="number" min={0} inputMode="decimal" style={{ ...INP, maxWidth: 180 }} value={l.precio ?? ''} onChange={e => setLinea({ ...l, precio: e.target.value === '' ? null : Number(e.target.value) })} />
                  </div>
                ) : c.items.length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 12, color: T.muted }}>{c.items.map(it => `${it.cantidad}× ${prodPorId.get(it.producto_id)?.nombre || it.nombre}`).join(' · ')}</div>
                )}
              </div>
            )
          })}

          {/* Remito en Ventas (no mueve stock: ya lo tomó Regalos) */}
          {(() => {
            const rem = remitoDe(editCli)
            const original = regs.find(x => x.id === editCli.id)
            const cambio = !!rem && JSON.stringify(original?.lineas) !== JSON.stringify(editCli.lineas)
            const box: React.CSSProperties = { marginTop: 14, border: `1px solid ${rem ? T.blueBd : T.border}`, background: rem ? T.blueBg : '#FBF8F4', borderRadius: 10, padding: 12 }
            if (rem) return (
              <div style={box}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: T.blue }}>Remito {rem.numero} · {fmt(Number(rem.total))}</div>
                    <div style={{ fontSize: 12, color: T.muted }}>{rem.estado_pago === 'cuenta_corriente' ? 'Cuenta corriente' : rem.estado_pago === 'pagado' ? 'Pagado' : 'Pago pendiente'}{rem.facturado ? ' · Facturado' : ''} · no movió stock</div>
                  </div>
                  <a href={`/ventas?buscar=${encodeURIComponent(rem.numero)}`} target="_blank" rel="noreferrer" style={{ ...btn('default', W.wine, { padding: '6px 12px', fontSize: 12 }), textDecoration: 'none' }}>Ver / imprimir</a>
                  {!rem.facturado && <a href={`/ventas?facturar=${rem.id}`} target="_blank" rel="noreferrer" style={{ ...btn('default', W.wine, { padding: '6px 12px', fontSize: 12 }), textDecoration: 'none' }}>Facturar</a>}
                </div>
                {cambio && <div style={{ fontSize: 12, color: T.amber, marginTop: 8 }}>Cambiaste cantidades o cajas: el remito no se actualiza solo. Anulalo en Ventas y generá uno nuevo.</div>}
              </div>
            )
            const total = editCli.lineas.reduce((acc, l) => acc + (Number(l.cantidad) || 0) * Number(l.precio ?? cats.get(l.categoria_id)?.precio ?? 0), 0)
            const guardado = !!original && JSON.stringify(original.lineas) === JSON.stringify(editCli.lineas) && original.estado === editCli.estado
            const listo = guardado && editCli.estado !== 'borrador' && !!remForm.estado_pago && (remForm.estado_pago === 'cuenta_corriente' || !!remForm.condicion)
            return (
              <div style={box}>
                <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>Remito</div>
                <div style={{ fontSize: 12, color: T.muted, margin: '2px 0 10px' }}>Se crea en Ventas con una línea por caja ({fmt(total)} en total) y su contenido detallado. <b>No vuelve a descontar stock.</b></div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div>
                    <label style={LBL} htmlFor="rem-ep">Estado de pago</label>
                    <select id="rem-ep" style={{ ...INP, width: 190 }} value={remForm.estado_pago} onChange={e => setRemForm({ ...remForm, estado_pago: e.target.value })}>
                      <option value="" disabled>Elegí…</option>
                      <option value="cuenta_corriente">Cuenta corriente</option>
                      <option value="pendiente">Pendiente</option>
                      <option value="pagado">Pagado</option>
                    </select>
                  </div>
                  {remForm.estado_pago && remForm.estado_pago !== 'cuenta_corriente' && (
                    <div>
                      <label style={LBL} htmlFor="rem-cv">Condición</label>
                      <select id="rem-cv" style={{ ...INP, width: 200 }} value={remForm.condicion} onChange={e => setRemForm({ ...remForm, condicion: e.target.value })}>
                        <option value="" disabled>Elegí…</option>
                        {CONDICIONES.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </div>
                  )}
                  <button disabled={busy || !listo}
                    onClick={async () => {
                      const d = await post({ accion: 'generar_remito', id: editCli.id, estado_pago: remForm.estado_pago, condicion_venta: remForm.condicion })
                      if (!d) return
                      const v = d.venta
                      setRemitos(prev => ({ ...prev, [v.id]: { id: v.id, numero: v.numero, estado: v.estado, total: v.total, estado_pago: v.estado_pago, facturado: !!v.facturado } }))
                      const nuevos = regsRef.current.map(x => x.id === editCli.id ? { ...x, venta_id: v.id } : x)
                      regsRef.current = nuevos
                      setRegs(nuevos)
                      setEditCli({ ...editCli, venta_id: v.id })
                      setRemForm({ estado_pago: '', condicion: '' })
                      aviso(`Remito ${v.numero} generado (sin mover stock)`)
                    }}
                    style={btn('accent', W.wine, { opacity: busy || !listo ? 0.5 : 1 })}>
                    Generar remito
                  </button>
                </div>
                {!guardado && <div style={{ fontSize: 12, color: T.amber, marginTop: 8 }}>Guardá los cambios antes de generar el remito.</div>}
                {guardado && editCli.estado === 'borrador' && <div style={{ fontSize: 12, color: T.amber, marginTop: 8 }}>Está en borrador (no tomó stock): pasalo a Confirmado y guardá antes de remitir.</div>}
                {!editCli.cliente_id && remForm.estado_pago === 'cuenta_corriente' && <div style={{ fontSize: 12, color: T.red, marginTop: 8 }}>Este cliente no está en la base de clientes: no se puede cargar a cuenta corriente.</div>}
              </div>
            )
          })()}

          {/* Lo que este cliente tiene tomado del depósito */}
          {(() => {
            const nec = necesidad(editCli, cats)
            const filas = Array.from(new Set([...Array.from(nec.keys()), ...Object.keys(editCli.descontado || {})])).map(pid => {
              const p = prodPorId.get(pid)
              return { pid, nombre: p?.nombre || 'Producto', nec: (nec.get(pid) || 0) * factor(p?.unidad_medida), desc: editCli.descontado?.[pid] || 0 }
            })
            if (!filas.length) return null
            return (
              <div style={{ marginTop: 14 }}>
                <label style={LBL}>Armado (botellas)</label>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead><tr><th style={{ ...th, background: 'none' }}>Producto</th><th style={{ ...th, background: 'none', textAlign: 'right' }}>Necesita</th><th style={{ ...th, background: 'none', textAlign: 'right' }}>Descontado</th></tr></thead>
                  <tbody>{filas.map(f => (
                    <tr key={f.pid}><td style={td}>{f.nombre}</td><td style={{ ...td, textAlign: 'right' }}>{f.nec}</td>
                      <td style={{ ...td, textAlign: 'right', color: f.desc < f.nec && editCli.estado !== 'borrador' ? T.red : T.text }}>{f.desc}</td></tr>
                  ))}</tbody>
                </table>
                <p style={{ fontSize: 11, color: T.dim, marginTop: 6 }}>Estos números se actualizan al guardar.</p>
              </div>
            )
          })()}
        </Modal>
      )}

      {borrarCli && (
        <Modal ancho={420} titulo="Quitar cliente" onClose={() => setBorrarCli(null)}
          pie={<>
            <button onClick={() => setBorrarCli(null)} style={btn('default', W.wine)}>Cancelar</button>
            <button disabled={busy} style={btn('danger', W.wine)} onClick={async () => {
              const d = await post({ accion: 'borrar_cliente', id: borrarCli.id })
              if (d) { setRegs(prev => prev.filter(x => x.id !== borrarCli.id)); setBorrarCli(null); setEditCli(null); refrescarStock(); aviso('Cliente quitado — stock devuelto al depósito') }
            }}>Quitar y devolver stock</button>
          </>}>
          <p style={{ margin: 0, fontSize: 14, color: T.text }}>Se quita a <b>{borrarCli.cliente_nombre}</b> de los regalos {temporada} y vuelve al depósito todo lo que tenía descontado.</p>
        </Modal>
      )}

      {toast && (
        <div role="status" style={{ position: 'fixed', bottom: 84, left: '50%', transform: 'translateX(-50%)', background: toast.error ? T.red : T.text, color: '#fff', padding: '10px 18px', borderRadius: 8, fontSize: 13, zIndex: 11000, boxShadow: '0 6px 20px rgba(0,0,0,0.2)', maxWidth: '90vw' }}>{toast.msg}</div>
      )}
    </div>
  )
}
