export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { conSyncStockWeb } from '@/lib/woo-stock-cola'
import { reconciliarCliente, type RegaloCliente, type RegaloLinea, type RegaloItem } from '@/lib/regalos'
import { crearVenta } from '@/lib/ventas'

// Regalos empresariales — ver src/lib/regalos.ts. Las categorías (A, B, C…)
// son de cada cliente y viven en regalos_clientes.lineas.
// GET  ?empresa=aroma&temporada=2026 -> { clientes, temporadas, remitos }
// POST { accion, ... }:
//   guardar_cliente   { cliente }        (alta/edición + ajuste de stock)
//   borrar_cliente    { id }             (devuelve el stock y borra)
//   guardar_armado    { id, armado }     (checklist, no toca stock)
//   generar_remito    { id, estado_pago, condicion_venta, vendedor_nombre? }
//                                        (remito en Ventas con regalo_id: NO
//                                         mueve stock, ya lo tomó /regalos)

export async function GET(req: NextRequest) {
  const empresa = req.nextUrl.searchParams.get('empresa')
  const temporada = Number(req.nextUrl.searchParams.get('temporada')) || new Date().getFullYear()
  if (!empresa) return NextResponse.json({ error: 'empresa requerida' }, { status: 400 })

  const [clis, temps] = await Promise.all([
    supabase.from('regalos_clientes').select('*').eq('empresa', empresa).eq('temporada', temporada).order('cliente_nombre'),
    supabase.from('regalos_clientes').select('temporada').eq('empresa', empresa),
  ])
  if (clis.error) return NextResponse.json({ error: clis.error.message }, { status: 500 })
  // Filas del formato anterior ({categoria_id, cantidad} contra regalos_categorias):
  // se muestran con el código de esa categoría para poder seguir editándolas.
  const viejas = (clis.data || []).flatMap(c => (c.lineas || []) as { categoria_id?: string; codigo?: string }[]).filter(l => l.categoria_id && !l.codigo)
  if (viejas.length) {
    const { data: cats } = await supabase.from('regalos_categorias').select('id, codigo, nombre, precio, items').in('id', Array.from(new Set(viejas.map(l => l.categoria_id!))))
    const porId = new Map((cats || []).map(k => [k.id as string, k]))
    for (const c of clis.data || []) {
      c.lineas = (c.lineas || []).map((l: { categoria_id?: string; codigo?: string; cantidad?: number; precio?: number | null; items?: RegaloItem[] }) => {
        if (l.codigo || !l.categoria_id) return l
        const k = porId.get(l.categoria_id)
        return { codigo: k?.codigo || '?', nombre: k?.nombre || null, cantidad: Number(l.cantidad) || 0, precio: l.precio ?? (Number(k?.precio) || null), items: l.items?.length ? l.items : (k?.items || []) }
      })
    }
  }
  // Remitos generados (para mostrar número/estado y saber si se anuló).
  const ventaIds = (clis.data || []).map(c => c.venta_id).filter(Boolean)
  const remitos: Record<string, { id: string; numero: string; estado: string; total: number; estado_pago: string; facturado: boolean }> = {}
  if (ventaIds.length) {
    const { data: vs } = await supabase.from('ventas').select('id, numero, estado, total, estado_pago, facturado').in('id', ventaIds)
    for (const v of vs || []) remitos[v.id] = v
  }
  const temporadas = Array.from(new Set([...(temps.data || []).map(t => t.temporada as number), new Date().getFullYear(), temporada])).sort((a, b) => b - a)
  return NextResponse.json({ clientes: clis.data, temporadas, remitos })
}

// Normaliza las categorías del cliente. Código: letras/números en mayúscula,
// sin repetir dentro del mismo cliente (lo usa la clave del checklist).
function limpiarLineas(lineas: RegaloLinea[] | undefined): { lineas?: RegaloLinea[]; error?: string } {
  const out: RegaloLinea[] = []
  for (const l of lineas || []) {
    const codigo = String(l.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
    const items = (l.items || [])
      .filter((i: RegaloItem) => i.producto_id && Number(i.cantidad) > 0)
      .map((i: RegaloItem) => ({ producto_id: i.producto_id, nombre: i.nombre, cantidad: Math.floor(Number(i.cantidad)) }))
    const cantidad = Math.max(0, Math.floor(Number(l.cantidad) || 0))
    if (!codigo && !items.length && !cantidad) continue          // renglón vacío
    if (!codigo) return { error: 'Hay una categoría sin código (A, B, C…)' }
    if (out.some(o => o.codigo === codigo)) return { error: `La categoría ${codigo} está repetida` }
    out.push({
      codigo, nombre: String(l.nombre || '').trim() || null, cantidad,
      precio: l.precio != null && String(l.precio) !== '' ? Number(l.precio) : null, items,
    })
  }
  return { lineas: out.sort((a, b) => a.codigo.localeCompare(b.codigo)) }
}

async function remitoVigente(ventaId?: string | null) {
  if (!ventaId) return null
  const { data: v } = await supabase.from('ventas').select('numero, estado').eq('id', ventaId).maybeSingle()
  return v && v.estado !== 'cancelado' ? v : null
}

async function postHandler(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { accion } = body

  if (accion === 'guardar_cliente') {
    const c = body.cliente || {}
    if (!c.empresa || !c.temporada || !String(c.cliente_nombre || '').trim()) return NextResponse.json({ error: 'Falta el cliente' }, { status: 400 })
    const lim = limpiarLineas(c.lineas)
    if (lim.error) return NextResponse.json({ error: lim.error }, { status: 400 })
    const estado = ['borrador', 'confirmado', 'entregado'].includes(c.estado) ? c.estado : 'confirmado'
    const fila = {
      empresa: c.empresa, temporada: Number(c.temporada), cliente_id: c.cliente_id || null,
      cliente_nombre: String(c.cliente_nombre).trim(), lineas: lim.lineas,
      estado, notas: c.notas || null, updated_at: new Date().toISOString(),
    }
    if (!c.id && fila.cliente_id) {
      const { data: ya } = await supabase.from('regalos_clientes').select('id').eq('empresa', fila.empresa).eq('temporada', fila.temporada).eq('cliente_id', fila.cliente_id).maybeSingle()
      if (ya) return NextResponse.json({ error: `${fila.cliente_nombre} ya está cargado en ${fila.temporada}` }, { status: 400 })
    }
    const q = c.id
      ? supabase.from('regalos_clientes').update(fila).eq('id', c.id).select().single()
      : supabase.from('regalos_clientes').insert([fila]).select().single()
    const { data, error } = await q
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const descontado = await reconciliarCliente(data as RegaloCliente)
    return NextResponse.json({ ...data, descontado })
  }

  // Checklist de armado: { id, armado: { "<codigo>:<producto_id>": unidades puestas } }.
  // Solo marca avance, no toca stock (el stock ya se descontó al confirmar).
  if (accion === 'guardar_armado') {
    const armado: Record<string, number> = {}
    for (const [k, v] of Object.entries(body.armado || {})) {
      const n = Math.max(0, Math.floor(Number(v) || 0))
      if (n > 0 && /^[\w-]+:[\w-]+$/.test(k)) armado[k] = n
    }
    const { data, error } = await supabase.from('regalos_clientes').update({ armado, updated_at: new Date().toISOString() }).eq('id', body.id).select().single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data)
  }

  if (accion === 'generar_remito') {
    const { data: cli } = await supabase.from('regalos_clientes').select('*').eq('id', body.id).single()
    if (!cli) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const ya = await remitoVigente(cli.venta_id)
    if (ya) return NextResponse.json({ error: `Ya tiene el remito ${ya.numero}. Para rehacerlo, anulalo primero en Ventas.` }, { status: 400 })
    if (cli.estado === 'borrador') return NextResponse.json({ error: 'Está en borrador (sin stock tomado): confirmalo antes de remitir.' }, { status: 400 })
    const estado_pago = body.estado_pago
    if (!['pagado', 'pendiente', 'cuenta_corriente'].includes(estado_pago)) return NextResponse.json({ error: 'Elegí el estado de pago' }, { status: 400 })
    if (estado_pago === 'cuenta_corriente' && !cli.cliente_id) return NextResponse.json({ error: 'Para cuenta corriente el cliente tiene que estar en la base de clientes' }, { status: 400 })
    const condicion_venta = estado_pago === 'cuenta_corriente' ? 'Cta. Cte.' : body.condicion_venta
    if (!condicion_venta) return NextResponse.json({ error: 'Elegí la condición de venta' }, { status: 400 })

    const lineas = ((cli.lineas || []) as RegaloLinea[]).filter(l => Number(l.cantidad) > 0)
    if (!lineas.length) return NextResponse.json({ error: 'No tiene regalos cargados' }, { status: 400 })
    const pids = Array.from(new Set(lineas.flatMap(l => (l.items || []).map(i => i.producto_id))))
    const { data: prods } = pids.length ? await supabase.from('productos').select('id, nombre').in('id', pids) : { data: [] }
    const nom = new Map((prods || []).map(p => [p.id as string, p.nombre as string]))

    // Un renglón con precio por categoría (la caja) y, debajo, su contenido a
    // $0 con producto_id (para costos/reportes y para que el remito diga qué
    // lleva). Nada de esto mueve stock: la venta va con regalo_id.
    const items: { producto_id: string | null; nombre: string; cantidad: number; precio_unitario: number; descuento: number; subtotal: number }[] = []
    for (const l of lineas) {
      const cajas = Number(l.cantidad)
      const precio = Number(l.precio ?? 0)
      items.push({ producto_id: null, nombre: `Caja navideña Cat ${l.codigo}${l.nombre ? ' — ' + l.nombre : ''}`, cantidad: cajas, precio_unitario: precio, descuento: 0, subtotal: cajas * precio })
      for (const it of l.items || []) {
        if (!it.producto_id || !(Number(it.cantidad) > 0)) continue
        items.push({ producto_id: it.producto_id, nombre: `  Contenido Cat ${l.codigo}: ${nom.get(it.producto_id) || it.nombre || 'Producto'}`, cantidad: cajas * Number(it.cantidad), precio_unitario: 0, descuento: 0, subtotal: 0 })
      }
    }
    const total = items.reduce((s, i) => s + i.subtotal, 0)
    const r = await crearVenta({
      empresa: cli.empresa, tipo: 'remito', cliente_id: cli.cliente_id, cliente_nombre: cli.cliente_nombre,
      items, subtotal: total, descuento: 0, total, estado: 'emitido', estado_pago, condicion_venta,
      vendedor_nombre: body.vendedor_nombre || null,
      notas: `Regalos empresariales ${cli.temporada}${cli.notas ? ' · ' + cli.notas : ''}`,
      regalo_id: cli.id, descontarStock: false,
    })
    if (r.error) return NextResponse.json({ error: r.error }, { status: 500 })
    await supabase.from('regalos_clientes').update({ venta_id: r.data.id, updated_at: new Date().toISOString() }).eq('id', cli.id)
    return NextResponse.json({ venta: r.data })
  }

  if (accion === 'borrar_cliente') {
    const { data: cli } = await supabase.from('regalos_clientes').select('*').eq('id', body.id).single()
    if (!cli) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const ya = await remitoVigente(cli.venta_id)
    if (ya) return NextResponse.json({ error: `Tiene el remito ${ya.numero}: anulalo primero en Ventas.` }, { status: 400 })
    await reconciliarCliente(cli as RegaloCliente, true)   // devuelve todo al depósito
    const { error } = await supabase.from('regalos_clientes').delete().eq('id', cli.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
}

export const POST = conSyncStockWeb(postHandler)
