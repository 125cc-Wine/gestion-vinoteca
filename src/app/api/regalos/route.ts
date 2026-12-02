export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { conSyncStockWeb } from '@/lib/woo-stock-cola'
import { categoriasDe, reconciliarCliente, type RegaloCliente, type RegaloLinea } from '@/lib/regalos'

// Regalos empresariales — ver src/lib/regalos.ts.
// GET  ?empresa=aroma&temporada=2026 -> { categorias, clientes, temporadas }
// POST { accion, ... }:
//   guardar_categoria { categoria }      (con id = editar; re-ajusta el stock
//                                         de los clientes que la usan)
//   borrar_categoria  { id }             (solo si ningún cliente la tiene)
//   guardar_cliente   { cliente }        (alta/edición + ajuste de stock)
//   borrar_cliente    { id }             (devuelve el stock y borra)

export async function GET(req: NextRequest) {
  const empresa = req.nextUrl.searchParams.get('empresa')
  const temporada = Number(req.nextUrl.searchParams.get('temporada')) || new Date().getFullYear()
  if (!empresa) return NextResponse.json({ error: 'empresa requerida' }, { status: 400 })

  const [cats, clis, temps] = await Promise.all([
    supabase.from('regalos_categorias').select('*').eq('empresa', empresa).eq('temporada', temporada).order('orden').order('codigo'),
    supabase.from('regalos_clientes').select('*').eq('empresa', empresa).eq('temporada', temporada).order('cliente_nombre'),
    supabase.from('regalos_categorias').select('temporada').eq('empresa', empresa),
  ])
  if (cats.error || clis.error) return NextResponse.json({ error: (cats.error || clis.error)!.message }, { status: 500 })
  const temporadas = Array.from(new Set([...(temps.data || []).map(t => t.temporada as number), new Date().getFullYear(), temporada])).sort((a, b) => b - a)
  return NextResponse.json({ categorias: cats.data, clientes: clis.data, temporadas })
}

function limpiarLineas(lineas: RegaloLinea[] | undefined): RegaloLinea[] {
  return (lineas || [])
    .map(l => ({
      categoria_id: l.categoria_id,
      cantidad: Math.max(0, Math.floor(Number(l.cantidad) || 0)),
      ...(l.items && l.items.length ? { items: l.items.filter(i => i.producto_id && Number(i.cantidad) > 0) } : {}),
      ...(l.precio != null && String(l.precio) !== '' ? { precio: Number(l.precio) } : {}),
    }))
    .filter(l => l.categoria_id && (l.cantidad > 0 || (l.items && l.items.length)))
}

async function postHandler(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { accion } = body

  if (accion === 'guardar_categoria') {
    const c = body.categoria || {}
    if (!c.empresa || !c.temporada || !String(c.codigo || '').trim()) return NextResponse.json({ error: 'Faltan datos de la categoría' }, { status: 400 })
    const fila = {
      empresa: c.empresa, temporada: Number(c.temporada), codigo: String(c.codigo).trim().toUpperCase(),
      nombre: c.nombre || null, precio: Number(c.precio) || 0, orden: Number(c.orden) || 0,
      items: (c.items || []).filter((i: { producto_id?: string; cantidad?: number }) => i.producto_id && Number(i.cantidad) > 0),
      updated_at: new Date().toISOString(),
    }
    const q = c.id
      ? supabase.from('regalos_categorias').update(fila).eq('id', c.id).select().single()
      : supabase.from('regalos_categorias').insert([fila]).select().single()
    const { data, error } = await q
    if (error) return NextResponse.json({ error: error.code === '23505' ? `Ya existe la categoría ${fila.codigo} en ${fila.temporada}` : error.message }, { status: 400 })

    // Cambió la composición estándar: re-ajustar a los clientes que la usan
    // sin composición propia.
    if (c.id) {
      const cats = await categoriasDe(fila.empresa, fila.temporada)
      const { data: clis } = await supabase.from('regalos_clientes').select('*').eq('empresa', fila.empresa).eq('temporada', fila.temporada)
      for (const cli of (clis || []) as RegaloCliente[]) {
        if (cli.lineas?.some(l => l.categoria_id === c.id && !(l.items && l.items.length))) await reconciliarCliente(cli, cats)
      }
    }
    return NextResponse.json(data)
  }

  if (accion === 'borrar_categoria') {
    const { data: cat } = await supabase.from('regalos_categorias').select('*').eq('id', body.id).single()
    if (!cat) return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 })
    const { data: clis } = await supabase.from('regalos_clientes').select('cliente_nombre, lineas').eq('empresa', cat.empresa).eq('temporada', cat.temporada)
    const usan = (clis || []).filter(c => (c.lineas as RegaloLinea[] || []).some(l => l.categoria_id === cat.id && l.cantidad > 0))
    if (usan.length) return NextResponse.json({ error: `La tienen ${usan.length} cliente(s) (${usan.slice(0, 3).map(u => u.cliente_nombre).join(', ')}${usan.length > 3 ? '…' : ''}). Sacásela primero.` }, { status: 400 })
    const { error } = await supabase.from('regalos_categorias').delete().eq('id', cat.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (accion === 'guardar_cliente') {
    const c = body.cliente || {}
    if (!c.empresa || !c.temporada || !String(c.cliente_nombre || '').trim()) return NextResponse.json({ error: 'Falta el cliente' }, { status: 400 })
    const estado = ['borrador', 'confirmado', 'entregado'].includes(c.estado) ? c.estado : 'confirmado'
    const fila = {
      empresa: c.empresa, temporada: Number(c.temporada), cliente_id: c.cliente_id || null,
      cliente_nombre: String(c.cliente_nombre).trim(), lineas: limpiarLineas(c.lineas),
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
    const cats = await categoriasDe(fila.empresa, fila.temporada)
    const descontado = await reconciliarCliente(data as RegaloCliente, cats)
    return NextResponse.json({ ...data, descontado })
  }

  // Checklist de armado: { id, armado: { "<categoria_id>:<producto_id>": unidades puestas } }.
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

  if (accion === 'borrar_cliente') {
    const { data: cli } = await supabase.from('regalos_clientes').select('*').eq('id', body.id).single()
    if (!cli) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const cats = await categoriasDe(cli.empresa, cli.temporada)
    await reconciliarCliente(cli as RegaloCliente, cats, true)   // devuelve todo al depósito
    const { error } = await supabase.from('regalos_clientes').delete().eq('id', cli.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
}

export const POST = conSyncStockWeb(postHandler)
